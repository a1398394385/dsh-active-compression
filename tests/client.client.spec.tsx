// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { useEffect, useState } from 'react'
import { Context, Service } from '@deepseek-ai/cordis'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { allowAllAccess, contextMenuHook } from './client-test-runtime-stub.ts'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
import { RemoteError, type RemoteResult, type TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  apply,
  AccSessionBadge,
  AccSessionSection,
  AccSettingsSection,
  NS,
  type AccSessionPanelInjected,
  type AccSettingsInjected,
  type AccSettingsSectionProps,
} from '../src/client/index.ts'
import type { AccOverviewSnapshot } from '../src/types.ts'


function assertInjected(value: Record<string, unknown>): asserts value is Record<string, unknown> & AccSettingsInjected {
  assert(typeof value.load === 'function')
  assert(typeof value.toggleAllPresets === 'function')
  assert(typeof value.togglePreset === 'function')
  assert(typeof value.hooks === 'object' && value.hooks !== null)
  const hooks = value.hooks as Record<string, unknown>
  assert(typeof hooks.accOverview === 'object' && hooks.accOverview !== null)
  assert(typeof hooks.accConfig === 'object' && hooks.accConfig !== null)
}

function unusedHook(): never {
  throw new Error('This section does not read global slot sources')
}

function makeSnapshot(overrides: Partial<AccOverviewSnapshot> = {}): AccOverviewSnapshot {
  const extra = { extraInput: 0, extraOutput: 0, extraCacheRead: 0, extraCacheWrite: 0 }
  const savings = [
    { ...extra, sessionId: 's1', timestamp: 1_700_000_000_000, promptDelta: 24_000, netSavedTokens: 960, netSavedCost: 3.5 },
    { ...extra, sessionId: 's2', timestamp: 1_700_000_100_000, promptDelta: 12_380_000, netSavedTokens: 12_389_040, netSavedCost: null },
  ]
  if (overrides.rows?.some(row => row.sessionId === 's-many')) {
    savings.push({ ...extra, sessionId: 's-many', timestamp: Date.now(), promptDelta: 12_000, netSavedTokens: 11_500, netSavedCost: -0.35 })
  }
  return {
    asOf: Date.now(),
    cache: overrides.rows?.length === 0 ? [] : [{
      sessionId: 's1', timestamp: 1_700_000_000_000, prompt: 2000, read: 1300,
      steadyPrompt: 1000, steadyRead: 950, firstPrompt: 1000, firstRead: 350, firstInput: 650, firstCount: 1,
    }],
    savings: overrides.rows?.length === 0 ? [] : savings,
    writable: true,
    presets: [
      {
        entryId: 'preset-standard',
        presetId: 'standard',
        name: 'Standard',
        autoCompactionDisabled: false,
        manualCompactHidden: false,
        accReady: false,
      },
      {
        entryId: 'preset-minimal',
        presetId: 'minimal',
        autoCompactionDisabled: true,
        manualCompactHidden: true,
        accReady: true,
      },
    ],
    allPresetsAccReady: false,
    summary: {
      totalCompressions: 2,
      strongCompressions: 1,
      forcedCompressions: 1,
      totalSavedTokens: 1_250_000,
      totalAvoidedTokens: 12_404_000,
      totalNetSavedTokens: 12_390_000,
      totalNetSavedCost: null,
      totalCompressedBlocks: 12,
      averageSummaryTokens: 12_500,
      totalExtraInput: 300,
      totalExtraOutput: 100,
      totalExtraCacheRead: 2_700,
      totalExtraCacheWrite: 0,
      totalPageFaults: 1,
      averageRequestsAfter: 6,
    },
    currency: 'CNY',
    usdExchangeRate: 7,
    pricingAvailable: true,
    rows: [
      {
        id: 's1:5',
        sessionId: 's1',
        sessionTitle: 'Investigate bug',
        agentPreset: 'standard',
        model: 'deepseek-chat',
        timestamp: 1_700_000_000_000,
        seq: 5,
        method: 'normal',
        forced: false,
        degradedAppend: false,
        depth: 1,
        compressedCount: 5,
        keptCount: 2,
        tokensBefore: 18_000,
        tokensAfter: 6_000,
        savedTokens: 12_000,
        requestsAfter: 2,
        promptDropTokens: 500,
        prefixRetention: 0.8,
        pageFaults: 1,
        statusTokens: 320,
        hints: 2,
        extraInput: 100,
        extraOutput: 40,
        extraCacheRead: 900,
        extraCacheWrite: 0,
        summaryTokens: 450,
        protectedTokens: 12_400,
        callCost: 0.1,
        supersedesCount: 0,
      },
      {
        id: 's2:9',
        sessionId: 's2',
        model: 'deepseek-reasoner',
        timestamp: 1_700_000_100_000,
        seq: 9,
        method: 'strong',
        forced: true,
        degradedAppend: true,
        depth: 2,
        compressedCount: 7,
        keptCount: 0,
        tokensBefore: 1_300_000,
        tokensAfter: 62_000,
        savedTokens: 1_238_000,
        requestsAfter: 10,
        promptDropTokens: null,
        prefixRetention: null,
        pageFaults: 0,
        statusTokens: null,
        hints: null,
        extraInput: 200,
        extraOutput: 60,
        extraCacheRead: 1_800,
        extraCacheWrite: 0,
        summaryTokens: 24_550,
        callCost: null,
        supersedesCount: 1,
      },
    ],
    ...overrides,
  }
}

/** 设置服务的最小替身：固定一个 ready 的 namespace，记录提交的字段操作。 */
function makeConfigForms(value: Record<string, unknown>, mutate: (ops: unknown[], revision?: number) => Promise<boolean>) {
  const snapshot = { status: 'ready' as const, value, base: {}, user: value, writable: true, revision: 3 }
  const mirror = {
    getSnapshot: () => ({
      status: 'ready' as const,
      view: { namespaces: [{ ns: 'active-compression' }], writable: true, hasDocument: true },
      error: null,
    }),
    subscribe: () => () => {},
    ensure: async () => {},
  }
  return {
    describe: () => mirror,
    get: () => ({
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      mutate,
    }),
  }
}

async function setupClient(
  overviewFn: (signal: AbortSignal) => Promise<RemoteResult<AccOverviewSnapshot>>,
  toggleFn: (enabled: boolean, signal: AbortSignal) => Promise<RemoteResult<AccOverviewSnapshot>>,
  configForms?: unknown,
  toggleOneFn?: (entryId: string, enabled: boolean, signal: AbortSignal) => Promise<RemoteResult<AccOverviewSnapshot>>,
) {
  const ctx = new Context()
  const unmountRemote = vi.fn(async () => {})
  class TestRemote extends Service {
    constructor() { super(ctx, 'remote') }
    $on() { return () => {} }
    async $mount(value: TypertRemoteContribution) {
      expect([...value.descriptors].length).toBeGreaterThan(0)
      return unmountRemote
    }
  }
  new TestRemote()
  ctx.provide('remote.activeCompression', {
    overview: overviewFn,
    setPresetsAccEnabled: (enabled: boolean, entryId: string, signal: AbortSignal) =>
      entryId === ''
        ? toggleFn(enabled, signal)
        : (toggleOneFn ?? ((_entryId: string, next: boolean, nextSignal: AbortSignal) => toggleFn(next, nextSignal)))(entryId, enabled, signal),
  } as never)
  ctx.provide('locale', new LocaleRuntime(ctx))
  if (configForms !== undefined) ctx.provide('configForms', configForms as never)
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({
    name: 'root',
    children: {
      'settings.section': { kind: 'list', scope: 'root' },
      'conversation.session.panel.section': { kind: 'list', scope: 'session' },
      'conversation.session.panel.section.actions': { kind: 'keyed', scope: 'session' },
    },
  } as never, () => null)

  const fiber = ctx.plugin({
    inject: ['remote', 'slots', 'locale'],
    apply,
  }, {})
  await waitFor(() => {
    expect(ctx.slots.entries('settings.section')).toHaveLength(1)
  })
  const entry = ctx.slots.entries('settings.section')[0]!
  expect(resolveSlotLabel((entry.options as { label?: string | (() => string) }).label)).toBe('Active context compression')
  assert(typeof entry.inject === 'function')
  const rawInjected = (entry.inject as () => Record<string, unknown>)()
  assertInjected(rawInjected)
  const injected: AccSettingsInjected = rawInjected
  return { ctx, fiber, injected, unmountRemote }
}

function renderSection(ctx: Context, injected: AccSettingsInjected) {
  // cordis 4.2 在 dispose 后会撤下 provide 的服务，而本用例在 dispose 后仍渲染同一棵树。
  const t = ctx.locale.bind(NS)
  const ReactWrapper = () => {
    const [, setTick] = useState(0)
    useEffect(() => {
      const unsubOverview = injected.hooks.accOverview.subscribe(() => { setTick(n => n + 1) })
      const unsubConfig = injected.hooks.accConfig.subscribe(() => { setTick(n => n + 1) })
      return () => {
        unsubOverview()
        unsubConfig()
      }
    }, [])
    const props: AccSettingsSectionProps = {
      close: () => {},
      t,
      usePanelInfo: unusedHook,
      useSessions: unusedHook,
      useSessionStatus: unusedHook,
      useSessionRetainInfo: unusedHook,
      useWorkspaces: unusedHook,
      useResource: unusedHook,
      ...allowAllAccess,
      useContextMenu: contextMenuHook(),
      useAccOverview: selector => selector(injected.hooks.accOverview.getSnapshot()),
      useAccConfig: selector => selector(injected.hooks.accConfig.getSnapshot()),
      load: injected.load,
      toggleAllPresets: injected.toggleAllPresets,
      togglePreset: injected.togglePreset,
    }
    return <AccSettingsSection {...props} />
  }
  return render(<ReactWrapper />)
}

afterEach(() => {
  cleanup()
})

describe('active-compression client settings & stats section', () => {
  it('renders preset controls, toggles presets, filters models, and cleans up on dispose', async () => {
    let current = makeSnapshot()
    const overview = vi.fn(async () => ({ ok: true as const, value: current }))
    const toggle = vi.fn(async (enabled: boolean) => {
      current = makeSnapshot({
        allPresetsAccReady: enabled,
        presets: current.presets.map(p => ({
          ...p,
          autoCompactionDisabled: enabled,
          manualCompactHidden: enabled,
          accReady: enabled,
        })),
      })
      return { ok: true as const, value: current }
    })

    const { ctx, injected, unmountRemote } = await setupClient(overview, toggle)
    renderSection(ctx, injected)

    await waitFor(() => {
      expect(screen.getByText('Standard')).toBeTruthy()
    })
    expect(screen.getByText('Investigate bug')).toBeTruthy()
    expect(screen.getByText('Untitled session')).toBeTruthy()
    expect(screen.getByText('1.25M')).toBeTruthy()
    expect(screen.getByText('12.5K')).toBeTruthy()

    // Filter by model.
    const select = screen.getByLabelText('Filter by model') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'deepseek-chat' } })
    expect(screen.getByText('Investigate bug')).toBeTruthy()
    expect(screen.queryByText('Untitled session')).toBeNull()
    fireEvent.change(select, { target: { value: '' } })
    expect(screen.getByText('Untitled session')).toBeTruthy()

    // Aggregate cards recompute over the selected range; both fixtures are far in the past.
    expect(screen.getByText('12.40M')).toBeTruthy()
    expect(screen.getByText('12.39M')).toBeTruthy()
    expect(screen.queryByText('3.50￥')).toBeNull()
    expect(screen.getByText('0.10￥')).toBeTruthy()
    expect(screen.getByText('80%')).toBeTruthy()
    for (const metric of ['65%', '95%', '35%', '650']) expect(screen.getByText(metric)).toBeTruthy()
    const rangeSelect = screen.getByLabelText('Time range') as HTMLSelectElement
    fireEvent.change(rangeSelect, { target: { value: '24h' } })
    expect(screen.queryByText('95%')).toBeNull()
    expect(screen.queryByText('Investigate bug')).toBeNull()
    expect(screen.getByText('No active compression events recorded yet.')).toBeTruthy()
    fireEvent.change(rangeSelect, { target: { value: 'all' } })
    expect(screen.getByText('Investigate bug')).toBeTruthy()

    // Toggle all presets to ACC active.
    const enableBtn = screen.getByRole('button', { name: 'Take over all' })
    fireEvent.click(enableBtn)
    await waitFor(() => {
      expect(toggle).toHaveBeenCalledWith(true, expect.any(AbortSignal))
      expect(screen.getByText('All presets use active compression')).toBeTruthy()
    })

    // Restore presets back to native compaction.
    const restoreBtn = screen.getByRole('button', { name: 'Restore all' })
    fireEvent.click(restoreBtn)
    await waitFor(() => {
      expect(toggle).toHaveBeenCalledWith(false, expect.any(AbortSignal))
      expect(screen.getByText('Built-in compaction active on presets')).toBeTruthy()
    })

    // Refresh button and connection/reset reload.
    const beforeCalls = overview.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => { expect(overview.mock.calls.length).toBeGreaterThan(beforeCalls) })
    ctx.emit('connection/reset')
    await waitFor(() => { expect(overview.mock.calls.length).toBeGreaterThan(beforeCalls + 1) })

    await ctx.fiber.dispose()
    expect(unmountRemote).toHaveBeenCalledTimes(1)
  })

  it('toggles one preset without touching the others', async () => {
    let current = makeSnapshot({
      writable: true,
      allPresetsAccReady: false,
      presets: [
        { entryId: 'preset-standard', presetId: 'standard', name: 'Standard', autoCompactionDisabled: false, manualCompactHidden: false, accReady: false },
        { entryId: 'preset-ptc', presetId: 'ptc', name: 'PTC', autoCompactionDisabled: true, manualCompactHidden: true, accReady: true },
      ],
    })
    const overview = vi.fn(async () => ({ ok: true as const, value: current }))
    const toggleAll = vi.fn(async () => ({ ok: true as const, value: current }))
    const toggleOne = vi.fn(async (entryId: string, enabled: boolean) => {
      current = {
        ...current,
        presets: current.presets.map(preset => preset.entryId === entryId
          ? { ...preset, autoCompactionDisabled: enabled, manualCompactHidden: enabled, accReady: enabled }
          : preset),
        allPresetsAccReady: false,
      }
      return { ok: true as const, value: current }
    })
    const { ctx, injected } = await setupClient(overview, toggleAll, undefined, toggleOne)
    renderSection(ctx, injected)

    await waitFor(() => { expect(screen.getByText('Standard')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: 'Use active compression' }))
    await waitFor(() => {
      expect(toggleOne).toHaveBeenCalledWith('preset-standard', true, expect.any(AbortSignal))
      expect(screen.getByRole('button', { name: 'Restore native' })).toBeTruthy()
    })
    expect(toggleAll).not.toHaveBeenCalled()
  })

  it('renders PTC unsupported tag, disables taking over PTC presets, and allows restoring misconfigured ones', async () => {
    let current = makeSnapshot({
      writable: true,
      allPresetsAccReady: false,
      presets: [
        {
          entryId: 'preset-ptc-clean',
          presetId: 'ptc-clean',
          name: 'PTC clean',
          autoCompactionDisabled: false,
          manualCompactHidden: false,
          accReady: false,
          unsupportedReason: 'ptc',
        },
        {
          entryId: 'preset-ptc-broken',
          presetId: 'ptc-broken',
          name: 'PTC broken',
          autoCompactionDisabled: true,
          manualCompactHidden: true,
          accReady: false,
          unsupportedReason: 'ptc',
        },
      ],
    })
    const overview = vi.fn(async () => ({ ok: true as const, value: current }))
    const toggleAll = vi.fn(async () => ({ ok: true as const, value: current }))
    const toggleOne = vi.fn(async (entryId: string, enabled: boolean) => {
      current = {
        ...current,
        presets: current.presets.map(preset => preset.entryId === entryId
          ? { ...preset, autoCompactionDisabled: enabled, manualCompactHidden: enabled, accReady: false }
          : preset),
      }
      return { ok: true as const, value: current }
    })
    const { ctx, injected } = await setupClient(overview, toggleAll, undefined, toggleOne)
    renderSection(ctx, injected)

    await waitFor(() => { expect(screen.getByText('PTC clean')).toBeTruthy() })
    expect(screen.getAllByText('PTC unsupported')).toHaveLength(2)
    // 仅有 PTC preset 时，顶部全部接管按钮应禁用。
    expect((screen.getByRole('button', { name: 'Take over all' }) as HTMLButtonElement).disabled).toBe(true)

    const cleanRow = document.querySelector('[data-acc-preset-id="ptc-clean"]') as HTMLElement
    const cleanBtn = within(cleanRow).getByRole('button', { name: 'Use active compression' }) as HTMLButtonElement
    expect(cleanBtn.disabled).toBe(true)

    const brokenRow = document.querySelector('[data-acc-preset-id="ptc-broken"]') as HTMLElement
    const restoreBtn = within(brokenRow).getByRole('button', { name: 'Restore native' }) as HTMLButtonElement
    expect(restoreBtn.disabled).toBe(false)
    fireEvent.click(restoreBtn)
    await waitFor(() => {
      expect(toggleOne).toHaveBeenCalledWith('preset-ptc-broken', false, expect.any(AbortSignal))
    })
  })

  it('surfaces load and toggle failures, read-only state, and empty states', async () => {
    let mode: 'fail-ok' | 'fail-throw' | 'readonly' | 'empty' = 'fail-ok'
    let toggleMode: 'fail-ok' | 'fail-throw' = 'fail-ok'
    const overview = vi.fn(async (): Promise<RemoteResult<AccOverviewSnapshot>> => {
      if (mode === 'fail-ok') return { ok: false, error: new RemoteError('activeCompression/toggle-failed', 'boom', { message: 'boom' }) }
      if (mode === 'fail-throw') throw new Error('network down')
      if (mode === 'readonly') {
        return {
          ok: true,
          value: makeSnapshot({
            writable: false,
            presets: [],
            allPresetsAccReady: false,
            rows: [],
            summary: {
              totalCompressions: 0, strongCompressions: 0, forcedCompressions: 0,
              totalSavedTokens: 0, totalAvoidedTokens: 0,
              totalNetSavedTokens: 0, totalNetSavedCost: null,
              totalCompressedBlocks: 0, averageSummaryTokens: 0,
              totalExtraInput: 0, totalExtraOutput: 0, totalExtraCacheRead: 0, totalExtraCacheWrite: 0,
              totalPageFaults: 0, averageRequestsAfter: 0,
            },
          }),
        }
      }
      return {
        ok: true,
        value: makeSnapshot({
          writable: true,
          presets: [],
          allPresetsAccReady: false,
          rows: [],
          summary: {
            totalCompressions: 0, strongCompressions: 0, forcedCompressions: 0,
            totalSavedTokens: 0, totalNetSavedTokens: 0, totalNetSavedCost: null,
            totalCompressedBlocks: 0, averageSummaryTokens: 0,
          },
        }),
      }
    })
    const toggle = vi.fn(async (): Promise<RemoteResult<AccOverviewSnapshot>> => {
      if (toggleMode === 'fail-ok') return { ok: false, error: new RemoteError('activeCompression/toggle-failed', 'toggle boom', { message: 'toggle boom' }) }
      throw 'string-failure'
    })

    const { ctx, injected } = await setupClient(overview, toggle)
    renderSection(ctx, injected)

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('boom')
    })

    mode = 'fail-throw'
    await injected.load()
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('network down')
    })

    mode = 'readonly'
    await injected.load()
    await waitFor(() => {
      expect(screen.getByText('Preset editing is unavailable in this deployment.')).toBeTruthy()
      expect(screen.getByText('No active compression events recorded yet.')).toBeTruthy()
    })

    mode = 'empty'
    await injected.load()
    await waitFor(() => {
      expect(screen.getByText('No editable agent presets were found in this profile.')).toBeTruthy()
    })

    await injected.toggleAllPresets(true)
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('toggle boom')
    })

    toggleMode = 'fail-throw'
    await injected.toggleAllPresets(true)
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('string-failure')
    })

    // Calling load/toggle while already in-flight then disposing ignores late settlement and aborts.
    let resolvePending!: (value: RemoteResult<AccOverviewSnapshot>) => void
    overview.mockImplementationOnce(() => new Promise((resolve) => { resolvePending = resolve }))
    const pendingLoad = injected.load()
    const disposing = ctx.fiber.dispose()
    resolvePending({ ok: true, value: makeSnapshot() })
    await Promise.all([pendingLoad, disposing])
    await injected.load()

    // Setup failure inside ui.inject rolls back mounted Remote.
    const badCtx = new Context()
    const badUnmount = vi.fn(async () => {})
    class BadRemote extends Service {
      constructor() { super(badCtx, 'remote') }
      $on() { return () => {} }
      async $mount() { return badUnmount }
    }
    new BadRemote()
    badCtx.provide('remote.activeCompression', { overview, setPresetsAccEnabled: toggle } as never)
    badCtx.provide('locale', { register: () => { throw new Error('locale boom') } } as never)
    await badCtx.plugin(SlotRegistry)
    await expect(apply(badCtx)).rejects.toThrow('locale boom')
    expect(badUnmount).toHaveBeenCalledTimes(1)

    // Disposing during a rejected in-flight call also exits cleanly.
    const lateErrCtx = new Context()
    class LateErrRemote extends Service {
      constructor() { super(lateErrCtx, 'remote') }
      $on() { return () => {} }
      async $mount() { return async () => {} }
    }
    new LateErrRemote()
    let rejectPending!: (reason?: unknown) => void
    lateErrCtx.provide('remote.activeCompression', {
      overview: () => new Promise((_, reject) => { rejectPending = reject }),
      setPresetsAccEnabled: toggle,
    } as never)
    lateErrCtx.provide('locale', new LocaleRuntime(lateErrCtx))
    await lateErrCtx.plugin(SlotRegistry)
    lateErrCtx.slots.register({ name: 'root', children: { 'settings.section': { kind: 'list', scope: 'root' } } } as never, () => null)
    const lateFiber = lateErrCtx.plugin({
      inject: ['remote', 'slots', 'locale'],
      apply,
    })
    await waitFor(() => { expect(lateErrCtx.slots.entries('settings.section')).toHaveLength(1) })
    const lateEntry = lateErrCtx.slots.entries('settings.section')[0]!
    assert(typeof lateEntry.inject === 'function')
    const lateInjected = (lateEntry.inject as () => Record<string, unknown>)()
    assertInjected(lateInjected)
    const rejectedLoad = lateInjected.load()
    const disposingLate = lateFiber.dispose()
    rejectPending(new Error('late boom'))
    await Promise.all([rejectedLoad, disposingLate])
  })

  it('shows each field built-in default as its input placeholder', async () => {
    const overview = vi.fn(async () => ({ ok: true as const, value: makeSnapshot() }))
    const toggle = vi.fn(async () => ({ ok: true as const, value: makeSnapshot() }))
    const { ctx, injected } = await setupClient(overview, toggle, makeConfigForms({}, async () => true))
    renderSection(ctx, injected)

    await waitFor(() => { expect(screen.getByLabelText('Activation line (L1)')).toBeTruthy() })
    const placeholderOf = (label: string): string | null =>
      (screen.getByLabelText(label) as HTMLInputElement).getAttribute('placeholder')

    expect(placeholderOf('Activation line (L1)')).toBe('25')
    expect(placeholderOf('Pressure line (L2)')).toBe('50')
    expect(placeholderOf('Ultimatum line (L3)')).toBe('80')
    expect(placeholderOf('Verbatim keep ceiling')).toBe('10')
    expect(placeholderOf('Minimum fold size')).toBe('15')
    expect(placeholderOf('Summary budget cap')).toBe('1')
    expect(placeholderOf('Custom total context size')).toBe('0')
    expect(placeholderOf('Ingress offload threshold')).toBe('4000')
    expect(placeholderOf('Manifest render budget')).toBe('12000')
    expect(placeholderOf('Protected tail turns')).toBe('4')
    expect(placeholderOf('Protected tail tokens')).toBe('1')
    expect(placeholderOf('Protected user messages')).toBe('20')
    expect(placeholderOf('Compression zone limit')).toBe('35')
    expect(placeholderOf('Max long edge')).toBe('1568')
    expect(placeholderOf('Target size')).toBe('200')
    expect(placeholderOf('Hard size cap')).toBe('350')

    // 切到 K 后，L1/L2/L3 三者提示值同步换成固定值内置默认。
    const tierUnitRow = document.querySelector('[data-acc-field="tierUnit"]') as HTMLElement
    fireEvent.click(within(tierUnitRow).getByRole('tab', { name: 'Fixed (K)' }))
    await waitFor(() => {
      expect(placeholderOf('Activation line (L1)')).toBe('200')
      expect(placeholderOf('Pressure line (L2)')).toBe('400')
      expect(placeholderOf('Ultimatum line (L3)')).toBe('600')
    })
  })

  it('renders every compaction parameter and saves staged edits as one mutation', async () => {
    const overview = vi.fn(async () => ({ ok: true as const, value: makeSnapshot() }))
    const toggle = vi.fn(async () => ({ ok: true as const, value: makeSnapshot() }))
    const mutate = vi.fn(async () => true)
    const configForms = makeConfigForms({ l1: 150, l1Unit: 'fixed', milestoneSteps: 0, idleColdCacheMinutes: 30 } as Record<string, unknown>, mutate)

    const { ctx, injected } = await setupClient(overview, toggle, configForms)
    renderSection(ctx, injected)

    await waitFor(() => { expect(screen.getByLabelText('Activation line (L1)')).toBeTruthy() })
    const fields = Array.from(document.querySelectorAll('[data-acc-field]'))
    expect(fields).toHaveLength(22)

    const displayGroup = screen.getByRole('heading', { name: 'Display & billing' }).closest('section') as HTMLElement
    const displayFields = Array.from(displayGroup.querySelectorAll('[data-acc-field]')).map(el => el.getAttribute('data-acc-field'))
    expect(displayFields).toEqual(['sessionPanelSection', 'pricingRegion'])

    const contextGroup = screen.getByRole('heading', { name: 'Context baseline' }).closest('section') as HTMLElement
    const contextFields = Array.from(contextGroup.querySelectorAll('[data-acc-field]')) as HTMLElement[]
    expect(contextFields.map(el => el.getAttribute('data-acc-field'))).toEqual(['referenceWindowCap'])
    expect(within(contextFields[0]!).getByText('K tokens')).toBeTruthy()
    expect(within(contextFields[0]!).getByText(/Applies to all % parameters/)).toBeTruthy()

    const tiersGroup = screen.getByRole('heading', { name: 'Trigger tiers (L1 / L2 / L3)' }).closest('section') as HTMLElement
    const tiersFields = Array.from(tiersGroup.querySelectorAll('[data-acc-field]')) as HTMLElement[]
    expect(tiersFields.map(el => el.getAttribute('data-acc-field'))).toEqual(['tierUnit', 'l1', 'l2', 'l3'])
    expect(document.querySelector('[data-acc-field="l3"] button[aria-label="L3 cap"]')).toBeTruthy()

    const budgetGroup = screen.getByRole('heading', { name: 'Budget & strategy' }).closest('section') as HTMLElement
    expect(budgetGroup.querySelector('[data-acc-field="zoneLimitRatio"]')).toBeTruthy()
    expect(budgetGroup.querySelector('[data-acc-field="thinkingMode"]')).toBeTruthy()

    const archiveGroup = screen.getByRole('heading', { name: 'Tool archive & offload' }).closest('section') as HTMLElement
    const archiveFields = Array.from(archiveGroup.querySelectorAll('[data-acc-field]')) as HTMLElement[]
    expect(archiveFields.map(el => el.getAttribute('data-acc-field'))).toEqual(['losslessToolArchive', 'ingressOffloadTokens'])
    expect(within(archiveFields[1]!).getByText('tokens')).toBeTruthy()

    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()

    fireEvent.change(screen.getByLabelText('Activation line (L1)'), { target: { value: '200' } })
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith([{ op: 'set', path: ['l1'], value: 200 }], 3)
    }, { timeout: 1_500 })

    // 切换档位计算方式时，一次原子提交同步写入 l1Unit/l2Unit/l3Unit。
    const tierUnitRow = document.querySelector('[data-acc-field="tierUnit"]') as HTMLElement
    fireEvent.click(within(tierUnitRow).getByRole('tab', { name: 'Percent (%)' }))
    await waitFor(() => {
      expect(mutate).toHaveBeenLastCalledWith([
        { op: 'set', path: ['l1Unit'], value: 'percent' },
        { op: 'set', path: ['l2Unit'], value: 'percent' },
        { op: 'set', path: ['l3Unit'], value: 'percent' },
      ], 3)
    })

    const imageField = document.querySelector('[data-acc-field="imageCompression"]') as HTMLElement
    fireEvent.click(within(imageField).getByRole('tab', { name: 'Off' }))
    await waitFor(() => {
      expect(mutate).toHaveBeenLastCalledWith([{ op: 'set', path: ['imageCompression'], value: false }], 3)
    })
  })

  it('saves sessionPanelSection toggle above thinking mode and renders the session panel section', async () => {
    const extraRows = Array.from({ length: 5 }, (_, index) => ({
      ...makeSnapshot().rows[0]!,
      id: `s-many:${index + 1}`,
      sessionId: 's-many',
      seq: index + 1,
      method: index === 0 ? ('strong' as const) : ('normal' as const),
      forced: index === 0,
      promptDropTokens: index === 0 ? null : 2_000,
      ...(index === 0 ? { archivedToolCount: 2, archivedRawBytes: 8_192, archivedTombBytes: 512 } : {}),
    }))
    let currentSnapshot = makeSnapshot({ rows: [...makeSnapshot().rows, ...extraRows] })
    const overview = vi.fn(async () => ({ ok: true as const, value: currentSnapshot }))
    const toggle = vi.fn(async () => ({ ok: true as const, value: currentSnapshot }))
    const mutate = vi.fn(async () => true)
    let configSnapshot = { status: 'ready' as const, value: {}, base: {}, user: {}, writable: true, revision: 3 }
    const configListeners = new Set<() => void>()
    const mirror = {
      getSnapshot: () => ({
        status: 'ready' as const,
        view: { namespaces: [{ ns: 'active-compression' }], writable: true, hasDocument: true },
        error: null,
      }),
      subscribe: () => () => {},
      ensure: async () => {},
    }
    const configForms = {
      describe: () => mirror,
      get: () => ({
        getSnapshot: () => configSnapshot,
        subscribe: (listener: () => void) => {
          configListeners.add(listener)
          return () => { configListeners.delete(listener) }
        },
        mutate,
      }),
    }

    const { ctx, injected } = await setupClient(overview, toggle, configForms)
    renderSection(ctx, injected)

    await waitFor(() => { expect(screen.getByLabelText('Show stats in Session panel')).toBeTruthy() })
    const toggleField = document.querySelector('[data-acc-field="sessionPanelSection"]') as HTMLElement
    fireEvent.click(within(toggleField).getByRole('tab', { name: 'Off' }))
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith([{ op: 'set', path: ['sessionPanelSection'], value: false }], 3)
    })

    // 校验右侧会话面板插槽与标题角标注册，并测试渲染契约。
    await waitFor(() => {
      expect(ctx.slots.entries('conversation.session.panel.section')).toHaveLength(1)
      expect(ctx.slots.entries('conversation.session.panel.section.actions')).toHaveLength(1)
    })
    const sectionEntry = ctx.slots.entries('conversation.session.panel.section')[0]!
    const badgeEntry = ctx.slots.entries('conversation.session.panel.section.actions')[0]!
    expect((sectionEntry.options as { id?: string; order?: number }).id).toBe('active-compression')
    expect((sectionEntry.options as { id?: string; order?: number }).order).toBe(50)
    expect(resolveSlotLabel((sectionEntry.options as { label?: string | (() => string) }).label)).toBe('Active context compression')

    const panelInjected = (sectionEntry.inject as () => AccSessionPanelInjected)()
    const badgeInjected = (badgeEntry.inject as () => AccSessionPanelInjected)()
    const t = ctx.locale.bind(NS)
    const noopUseProjection = ((key: string) =>
      key === 'contextPressure' ? { projectedTokens: 64_000, contextWindow: 100_000 } : undefined) as never

    // 1) 无记录会话应返回 null 以便宿主面板自动隐藏标题与空白分栏。
    const emptyRender = render(
      <>
        <AccSessionBadge
          sessionId={brandString<SessionId>('empty-session')}
          t={t}
          useSessions={unusedHook}
          useSessionRetainInfo={unusedHook}
          useSessionAccess={unusedHook}
          useSession={unusedHook}
          useProjection={noopUseProjection}
          useAccess={unusedHook}
          {...badgeInjected}
        />
        <AccSessionSection
          sessionId={brandString<SessionId>('empty-session')}
          presentation="docked"
          dismissOverlay={() => {}}
          t={t}
          useSessions={unusedHook}
          useSessionRetainInfo={unusedHook}
          useSessionAccess={unusedHook}
          useSession={unusedHook}
          useProjection={noopUseProjection}
          useAccess={unusedHook}
          {...panelInjected}
        />
      </>,
    )
    expect(emptyRender.container.textContent).toBe('')
    emptyRender.unmount()

    // 2) s1 具备实测 promptDropTokens：优先显示实测降幅、隐藏估算释放、不显示墓碑条。
    const s1Render = render(
      <>
        <AccSessionBadge
          sessionId={brandString<SessionId>('s1')}
          t={t}
          useSessions={unusedHook}
          useSessionRetainInfo={unusedHook}
          useSessionAccess={unusedHook}
          useSession={unusedHook}
          useProjection={noopUseProjection}
          useAccess={unusedHook}
          {...badgeInjected}
        />
        <AccSessionSection
          sessionId={brandString<SessionId>('s1')}
          presentation="docked"
          dismissOverlay={() => {}}
          t={t}
          useSessions={unusedHook}
          useSessionRetainInfo={unusedHook}
          useSessionAccess={unusedHook}
          useSession={unusedHook}
          useProjection={noopUseProjection}
          useAccess={unusedHook}
          {...panelInjected}
        />
      </>,
    )
    await waitFor(() => {
      expect(s1Render.container.querySelector('[data-acc-session-panel]')).toBeTruthy()
    })
    expect(s1Render.container.querySelector('[data-acc-panel-badge]')?.textContent).toContain('1')
    expect(s1Render.container.textContent).not.toContain('64.0k / 100k · 64%')
    expect(s1Render.container.textContent).toContain('Tokens saved')
    expect(s1Render.container.textContent).toContain('Est. cost saved')
    for (const metric of ['65%', '95%', '35%', '650']) expect(s1Render.container.textContent).toContain(metric)
    expect(s1Render.container.textContent).toContain('960')
    expect(s1Render.container.textContent).toContain('3.50￥')
    expect(s1Render.container.textContent).not.toContain('Compressions')
    expect(s1Render.container.textContent).toContain('18.0k → 17.5k')
    expect(s1Render.container.textContent).toContain('↓500')
    expect(s1Render.container.textContent).not.toContain('≈−12.0k')
    expect(s1Render.container.textContent).toContain('Protected 12.4k tok')
    expect(s1Render.container.textContent).not.toContain('Tombstones')
    s1Render.unmount()

    // 3) s-many 含 5 条记录、forced、负净省与可选墓碑字段：校验折叠展开、! 强制提示、负费用与美元切换即时同步。
    const manyRender = render(
      <AccSessionSection
        sessionId={brandString<SessionId>('s-many')}
        presentation="docked"
        dismissOverlay={() => {}}
        t={t}
        useSessions={unusedHook}
        useSessionRetainInfo={unusedHook}
        useSessionAccess={unusedHook}
        useSession={unusedHook}
        useProjection={noopUseProjection}
        useAccess={unusedHook}
        {...panelInjected}
      />,
    )
    await waitFor(() => {
      expect(manyRender.container.querySelectorAll('[data-acc-panel-entry]')).toHaveLength(4)
    })
    expect(manyRender.container.textContent).toContain('1 triggered by forced round')
    expect(manyRender.container.textContent).toContain('−0.35￥')
    expect(manyRender.container.textContent).toContain('Tombstones: 2')
    expect(manyRender.container.textContent).toContain('Show 1 more')
    fireEvent.click(manyRender.getByRole('button', { name: 'Show 1 more' }))
    expect(manyRender.container.querySelectorAll('[data-acc-panel-entry]')).toHaveLength(5)
    expect(manyRender.container.textContent).toContain('Show less')

    // 3.5) 切换定价区域到 overseas 后保存配置：立刻触发重新拉取并切换展示为 USD ($)。
    currentSnapshot = makeSnapshot({
      currency: 'USD',
      usdExchangeRate: 7,
      rows: [...makeSnapshot().rows, ...extraRows],
    })
    configSnapshot = {
      status: 'ready' as const,
      value: { pricingRegion: 'overseas' },
      base: {},
      user: { pricingRegion: 'overseas' },
      writable: true,
      revision: 4,
    }
    for (const listener of configListeners) listener()
    await waitFor(() => {
      expect(manyRender.container.textContent).toContain('−0.05$')
    })

    // 4) 热关闭 sessionPanelSection 开关后分栏实时退隐。
    configSnapshot = {
      status: 'ready' as const,
      value: { sessionPanelSection: false },
      base: {},
      user: { sessionPanelSection: false },
      writable: true,
      revision: 4,
    }
    for (const listener of configListeners) listener()
    await waitFor(() => {
      expect(manyRender.container.querySelector('[data-acc-session-panel]')).toBeNull()
    })
  })

  it('keeps L1/L2/L3 units synchronized while allowing other token fields to switch independently', async () => {
    const overview = vi.fn(async () => ({ ok: true as const, value: makeSnapshot() }))
    const toggle = vi.fn(async () => ({ ok: true as const, value: makeSnapshot() }))
    const configForms = makeConfigForms({ l1: 15, l1Unit: 'fixed' }, async () => true)

    const { ctx, injected } = await setupClient(overview, toggle, configForms)
    renderSection(ctx, injected)

    const unitButton = (field: string): HTMLButtonElement | null =>
      document.querySelector(`[data-acc-field="${field}"] button[aria-label="Unit"]`)

    // L1/L2/L3 不再渲染独立单位按钮，三者统一展示当前档位单位。
    await waitFor(() => {
      for (const field of ['l1', 'l2', 'l3']) {
        expect(unitButton(field)).toBeNull()
        const row = document.querySelector(`[data-acc-field="${field}"]`) as HTMLElement
        expect(within(row).getByText('K tokens')).toBeTruthy()
      }
    })
    for (const field of ['target', 'minCompress', 'summaryBudgetMax', 'tailTokens', 'zoneLimitRatio']) {
      expect(unitButton(field)?.textContent).toBe('%')
    }

    const tierUnitRow = document.querySelector('[data-acc-field="tierUnit"]') as HTMLElement
    fireEvent.click(within(tierUnitRow).getByRole('tab', { name: 'Percent (%)' }))
    await waitFor(() => {
      for (const field of ['l1', 'l2', 'l3']) {
        const row = document.querySelector(`[data-acc-field="${field}"]`) as HTMLElement
        expect(within(row).getByText('%')).toBeTruthy()
      }
      expect(unitButton('target')?.textContent).toBe('%')
    })

    fireEvent.click(unitButton('zoneLimitRatio') as HTMLButtonElement)
    await waitFor(() => {
      expect(unitButton('zoneLimitRatio')?.textContent).toBe('K')
    })
    expect(document.querySelector('[role="tooltip"]')).toBeTruthy()
  })

  it('keeps preset controls working when the settings service is absent', async () => {
    const overview = vi.fn(async () => ({ ok: true as const, value: makeSnapshot() }))
    const toggle = vi.fn(async () => ({ ok: true as const, value: makeSnapshot() }))
    const { ctx, injected } = await setupClient(overview, toggle)
    renderSection(ctx, injected)

    expect(screen.getByText('The settings service is not available in this deployment.')).toBeTruthy()
    await waitFor(() => { expect(screen.getByText('Standard')).toBeTruthy() })
  })
})
