import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveConfig } from '../src/config.ts'
import { AccPricingStore, PRICING_CACHE_FILENAME } from '../src/pricing-store.ts'
import { AccCompactionRemote } from '../src/remote.ts'
import { TYPERT as HOST_TYPERT } from '../generated/typert.host.js'
import TYPERT_REMOTE from '../generated/typert.remote-client.js'

const remoteTempDirs: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of remoteTempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('AccCompactionRemote', () => {
  it('serves overview and toggles presets via Remote methods', async () => {
    const ctx = new Context()
    ctx.provide('sessions', { list: () => [] } as never)
    ctx.provide('typert', { registerService: () => () => {} } as never)

    const inherited = {
      id: 'standard',
      plugins: [
        { id: 'cb', name: '@deepseek-ai/dsh-compaction-basic' },
        { id: 'cc', name: '@deepseek-ai/dsh-command-compact' },
      ],
    }
    const inheritedPtc = {
      id: 'ptc',
      plugins: [
        { id: 'ptc-root', name: '@deepseek-ai/dsh-tool-registry-ptc' },
        { id: 'cb', name: '@deepseek-ai/dsh-compaction-basic' },
        { id: 'cc', name: '@deepseek-ai/dsh-command-compact' },
      ],
    }
    const entry: { options: { id: string; name: string; config: Record<string, unknown> } } = {
      options: { id: 'preset-standard', name: '@deepseek-ai/dsh-agent-preset', config: structuredClone(inherited) },
    }
    const ptcEntry: { options: { id: string; name: string; config: Record<string, unknown> } } = {
      options: { id: 'preset-ptc', name: '@deepseek-ai/dsh-agent-preset', config: structuredClone(inheritedPtc) },
    }
    ctx.provide('configEditor', {
      entries: () => [entry, ptcEntry],
      configuration: () => [
        { entry, inherited: structuredClone(inherited), override: {} },
        { entry: ptcEntry, inherited: structuredClone(inheritedPtc), override: {} },
      ],
      edit: async (target: { options: { id: string; config: Record<string, unknown> } }, change: (c: Record<string, unknown>, i: Record<string, unknown>) => Record<string, unknown>) => {
        const base = target.options.id === 'preset-standard' ? inherited : inheritedPtc
        target.options.config = change(target.options.config, structuredClone(base))
      },
    } as never)

    await ctx.plugin(AccCompactionRemote)
    const remote = ctx.activeCompression

    const initial = await remote.overview(new AbortController().signal)
    expect(initial.writable).toBe(true)
    expect(initial.allPresetsAccReady).toBe(false)
    expect(initial.summary.totalCompressions).toBe(0)
    expect(initial.currency).toBe('CNY')
    expect(initial.usdExchangeRate).toBe(7)

    // With explicit pricingStore and overseas pricingRegion, snapshot reports USD & feed version.
    const home = mkdtempSync(join(tmpdir(), 'acc-remote-pricing-'))
    remoteTempDirs.push(home)
    mkdirSync(join(home, 'cache', 'active-compression'), { recursive: true })
    writeFileSync(join(home, 'cache', 'active-compression', PRICING_CACHE_FILENAME), JSON.stringify({
      version: 99,
      updatedAt: 0,
      currency: 'RMB',
      usdExchangeRate: 7.1,
      models: [{ modelId: 'deepseek-flash', inputCostPerMillion: 1, outputCostPerMillion: 4 }],
    }))
    const overseasCfg = resolveConfig({ pricingRegion: 'overseas' })
    const overseasStore = new AccPricingStore({
      dshHome: home,
      getSource: () => overseasCfg,
      disableNetworkSync: true,
    })
    const usCtx = new Context()
    usCtx.provide('sessions', { list: () => [] } as never)
    usCtx.provide('typert', { registerService: () => () => {} } as never)
    await usCtx.plugin(AccCompactionRemote, { readConfig: () => overseasCfg, pricingStore: overseasStore })
    const usOverview = await usCtx.activeCompression.overview(new AbortController().signal)
    expect(usOverview.currency).toBe('USD')
    expect(usOverview.usdExchangeRate).toBe(7.1)
    expect(usOverview.pricingAvailable).toBe(true)
    expect(usOverview.pricingVersion).toBe(99)

    // Verify both generated Typert Zod codecs accept and preserve every snapshot field including unsupportedReason without stripping.
    const sampleWithRow = {
      ...usOverview,
      presets: [
        {
          entryId: 'preset-ptc',
          presetId: 'ptc',
          autoCompactionDisabled: false,
          manualCompactHidden: false,
          accReady: false,
          unsupportedReason: 'ptc' as const,
        },
      ],
      cache: [{
        sessionId: 's1', timestamp: 1_700_000_000_000, prompt: 2000, read: 1300,
        steadyPrompt: 1000, steadyRead: 950, firstPrompt: 1000, firstRead: 350, firstInput: 650, firstCount: 1,
      }],
      savings: [{ sessionId: 's1', timestamp: 1000, promptDelta: 14000, netSavedTokens: 12980,
        netSavedCost: 0.019, extraInput: 100, extraOutput: 20, extraCacheRead: 900, extraCacheWrite: 0 }],
      rows: [
        {
          id: 's1:5',
          sessionId: 's1',
          model: 'deepseek-flash',
          timestamp: 1_000,
          seq: 5,
          method: 'normal' as const,
          forced: false,
          degradedAppend: false,
          depth: 1,
          compressedCount: 2,
          keptCount: 0,
          tokensBefore: 10_000,
          tokensAfter: 3_000,
          savedTokens: 7_000,
          requestsAfter: 2,
          promptDropTokens: 6_500,
          prefixRetention: 0.99,
          pageFaults: 0,
          statusTokens: 500,
          hints: 0,
          extraInput: 100,
          extraOutput: 20,
          extraCacheRead: 900,
          extraCacheWrite: 0,
          summaryTokens: 300,
          callCost: 0.001,
          archivedToolCount: 1,
          archivedRawBytes: 2_048,
          archivedTombBytes: 256,
          supersedesCount: 0,
        },
      ],
    }
    const host = HOST_TYPERT as { invocations: readonly { method: string; result: unknown }[] }
    for (const codecs of [host.invocations, TYPERT_REMOTE.descriptors]) {
      const overviewDesc = [...codecs].find(d => d.method === 'overview')
      expect(overviewDesc).toBeDefined()
      const codec = (overviewDesc as { result: { spec: { create(): { safeParse(v: unknown): { success: boolean; data?: unknown } } } } }).result.spec.create()
      const parsed = codec.safeParse(sampleWithRow)
      expect(parsed.success).toBe(true)
      expect(parsed.data).toMatchObject({
        presets: [{ entryId: 'preset-ptc', unsupportedReason: 'ptc' }],
        cache: sampleWithRow.cache,
        savings: sampleWithRow.savings,
        currency: 'USD',
        usdExchangeRate: 7.1,
        pricingAvailable: true,
        pricingVersion: 99,
      })
      const parsedRow = (parsed.data as { rows: Record<string, unknown>[] }).rows[0]!
      expect(parsedRow).toMatchObject({
        callCost: 0.001,
        archivedToolCount: 1,
      })
    }
    overseasStore.dispose()

    const enabled = await remote.setPresetsAccEnabled(true, '', new AbortController().signal)
    expect(enabled.allPresetsAccReady).toBe(true)
    expect(enabled.presets[0]?.accReady).toBe(true)
    expect(enabled.presets[1]?.accReady).toBe(true)

    const restored = await remote.setPresetsAccEnabled(false, '', new AbortController().signal)
    expect(restored.allPresetsAccReady).toBe(false)

    const single = await remote.setPresetsAccEnabled(true, 'preset-standard', new AbortController().signal)
    expect(single.presets[0]?.accReady).toBe(true)
    const ptc = await remote.setPresetsAccEnabled(true, 'preset-ptc', new AbortController().signal)
    expect(ptc.presets[1]?.accReady).toBe(true)
    await expect(remote.setPresetsAccEnabled(true, 'preset-missing', new AbortController().signal))
      .rejects.toBeInstanceOf(RemoteError)

    // Failing edit surfaces RemoteError('activeCompression/toggle-failed') for both Error and non-Error throws.
    const failingCtx = new Context()
    failingCtx.provide('sessions', { list: () => [] } as never)
    failingCtx.provide('typert', { registerService: () => () => {} } as never)
    const failingEntry = {
      options: { id: 'preset-standard', name: '@deepseek-ai/dsh-agent-preset', config: structuredClone(inherited) },
    }
    const edit = vi.fn(async () => { throw new Error('disk read-only') })
    failingCtx.provide('configEditor', {
      entries: () => [failingEntry],
      configuration: () => [],
      edit,
    } as never)
    await failingCtx.plugin(AccCompactionRemote)
    await expect(failingCtx.activeCompression.setPresetsAccEnabled(true, '', new AbortController().signal))
      .rejects.toBeInstanceOf(RemoteError)
    edit.mockRejectedValueOnce('disk string failure')
    await expect(failingCtx.activeCompression.setPresetsAccEnabled(true, '', new AbortController().signal))
      .rejects.toBeInstanceOf(RemoteError)
  })
})
