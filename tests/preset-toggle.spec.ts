import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import {
  inspectPresetEntry,
  readPresetCompactionStatuses,
  setAllPresetsAccEnabled,
  setPresetAccEnabled,
  transformPresetConfig,
} from '../src/preset-toggle.ts'

function builtInConfig(id = 'standard', extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id === 'standard' ? 'Standard' : id,
    order: 1,
    ...extra,
    plugins: [
      { id: 'persona', name: '@deepseek-ai/dsh-persona' },
      {
        id: 'compaction',
        name: 'cordis:group',
        group: true,
        config: [
          { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
          { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
          { id: 'tool-result-pruner', name: '@deepseek-ai/dsh-compaction-tool-result-pruner' },
        ],
      },
      {
        id: 'disabled-group',
        name: 'cordis:group',
        group: true,
        disabled: true,
        config: [{ id: 'ignored', name: '@deepseek-ai/dsh-command-compact' }],
      },
      'non-object-entry',
    ],
  }
}

describe('preset-toggle', () => {
  it('inspects preset compaction & /compact status including nested groups', () => {
    expect(inspectPresetEntry('bad', null)).toBeUndefined()
    expect(inspectPresetEntry('bad', { id: 'x', plugins: 'invalid' })).toBeUndefined()

    const initial = inspectPresetEntry('preset-standard', builtInConfig())
    expect(initial).toEqual({
      entryId: 'preset-standard',
      presetId: 'standard',
      name: 'Standard',
      autoCompactionDisabled: false,
      manualCompactHidden: false,
      accReady: false,
    })

    const enabledConfig = transformPresetConfig(builtInConfig(), builtInConfig(), true)
    expect(inspectPresetEntry('preset-standard', enabledConfig)).toEqual({
      entryId: 'preset-standard',
      presetId: 'standard',
      name: 'Standard',
      autoCompactionDisabled: true,
      manualCompactHidden: true,
      accReady: true,
    })

    // Non-preset config passes through untouched.
    expect(transformPresetConfig({ id: 'x' }, {}, true)).toEqual({ id: 'x' })
  })

  it('restores built-in presets identically to inherited and restores custom presets cleanly', () => {
    const inherited = builtInConfig('standard')
    const enabled = transformPresetConfig(inherited, inherited, true)
    const restored = transformPresetConfig(enabled, inherited, false)
    expect(restored).toEqual(inherited)

    // Inherited compaction-basic had existing config with auto: true, and command-compact had disabled: false.
    const customInherited = {
      id: 'ptc',
      plugins: [
        { name: '@deepseek-ai/dsh-compaction-basic', config: { thresholdRatio: 0.7, auto: true } },
        { name: '@deepseek-ai/dsh-command-compact', disabled: false },
      ],
    }
    const customEnabled = transformPresetConfig(customInherited, customInherited, true)
    expect(transformPresetConfig(customEnabled, customInherited, false)).toEqual(customInherited)

    // Inherited compaction-basic had extra config without auto.
    const extraInherited = {
      id: 'extra',
      plugins: [{ id: 'cb', name: '@deepseek-ai/dsh-compaction-basic', config: { thresholdRatio: 0.8 } }],
    }
    const extraEnabled = transformPresetConfig(extraInherited, extraInherited, true)
    expect(transformPresetConfig(extraEnabled, extraInherited, false)).toEqual(extraInherited)

    // User custom preset absent from inherited removes auto and disabled cleanly.
    const orphanCustom = {
      id: 'user-custom',
      plugins: [
        {
          id: 'grp',
          group: true,
          config: [
            { id: 'cb-1', name: '@deepseek-ai/dsh-compaction-basic', config: { auto: false } },
            { id: 'cb-2', name: '@deepseek-ai/dsh-compaction-basic', config: { auto: false, retainRatio: 0.2 } },
            { name: '@deepseek-ai/dsh-command-compact', disabled: true },
          ],
        },
        { id: 'cb-plain', name: '@deepseek-ai/dsh-compaction-basic' },
      ],
    }
    expect(transformPresetConfig(orphanCustom, {}, false)).toEqual({
      id: 'user-custom',
      plugins: [
        {
          id: 'grp',
          group: true,
          config: [
            { id: 'cb-1', name: '@deepseek-ai/dsh-compaction-basic' },
            { id: 'cb-2', name: '@deepseek-ai/dsh-compaction-basic', config: { retainRatio: 0.2 } },
            { name: '@deepseek-ai/dsh-command-compact' },
          ],
        },
        { id: 'cb-plain', name: '@deepseek-ai/dsh-compaction-basic' },
      ],
    })

    // Positional fallback when inherited item has no id; and byName fallback when index shifted.
    const noIdInherited = {
      id: 'noid',
      plugins: [{ name: '@deepseek-ai/dsh-compaction-basic' }],
    }
    const noIdEnabled = transformPresetConfig(noIdInherited, noIdInherited, true)
    expect(transformPresetConfig(noIdEnabled, noIdInherited, false)).toEqual(noIdInherited)

    const shiftedInherited = {
      id: 'shifted',
      plugins: [
        { name: '@deepseek-ai/dsh-persona' },
        { id: 'other-id', name: '@deepseek-ai/dsh-compaction-basic', config: { auto: true } },
      ],
    }
    const shiftedCurrent = {
      id: 'shifted',
      plugins: [
        { name: '@deepseek-ai/dsh-compaction-basic', config: 'not-an-object' as unknown as Record<string, unknown> },
      ],
    }
    expect(transformPresetConfig(shiftedCurrent, shiftedInherited, false)).toEqual({
      id: 'shifted',
      plugins: [{ name: '@deepseek-ai/dsh-compaction-basic', config: { auto: true } }],
    })
    expect(transformPresetConfig({
      id: 'non-record-cfg',
      plugins: [{ name: '@deepseek-ai/dsh-compaction-basic', config: 'bad' }],
    }, {
      id: 'non-record-cfg',
      plugins: [{ name: '@deepseek-ai/dsh-compaction-basic' }],
    }, false)).toEqual({
      id: 'non-record-cfg',
      plugins: [{ name: '@deepseek-ai/dsh-compaction-basic', config: 'bad' }],
    })
  })

  it('reads and toggles presets via ctx.configEditor and fails cleanly when unavailable', async () => {
    const emptyCtx = new Context()
    expect(readPresetCompactionStatuses(emptyCtx)).toEqual({ writable: false, presets: [] })
    await expect(setAllPresetsAccEnabled(emptyCtx, true)).rejects.toThrow('configuration editor is unavailable')

    const noPresetCtx = new Context()
    noPresetCtx.provide('configEditor', {
      entries: () => [],
      configuration: () => [],
      edit: vi.fn(),
    } as never)
    expect(readPresetCompactionStatuses(noPresetCtx)).toEqual({ writable: true, presets: [] })
    await expect(setAllPresetsAccEnabled(noPresetCtx, true)).rejects.toThrow('no editable agent preset entries')

    const ctx = new Context()
    const inheritedStandard = builtInConfig('standard')
    const entryStandard = {
      options: { id: 'preset-standard', name: '@deepseek-ai/dsh-agent-preset', config: structuredClone(inheritedStandard) },
    }
    const entryDisabled = {
      options: { id: 'preset-off', name: '@deepseek-ai/dsh-agent-preset', disabled: true, config: builtInConfig('off') },
    }
    const entryBad = {
      options: { id: 'preset-bad', name: '@deepseek-ai/dsh-agent-preset', config: null },
    }
    const edit = vi.fn(async (
      entry: { options: { id?: string; config: Record<string, unknown> } },
      change: (c: Record<string, unknown>, i: Record<string, unknown>) => Record<string, unknown>,
    ) => {
      const base = entry.options.id === 'preset-standard' ? structuredClone(inheritedStandard) : {}
      entry.options.config = change(entry.options.config, base)
    })
    ctx.provide('configEditor', {
      entries: () => [entryStandard, entryDisabled, entryBad],
      configuration: () => [{ entry: entryStandard, inherited: structuredClone(inheritedStandard), override: {} }],
      edit,
    } as never)

    const before = readPresetCompactionStatuses(ctx)
    expect(before.presets.map(p => p.accReady)).toEqual([false])

    const afterEnable = await setAllPresetsAccEnabled(ctx, true)
    expect(afterEnable.map(p => p.accReady)).toEqual([true])
    expect(edit).toHaveBeenCalledTimes(1)

    // Calling enable again skips unchanged entries.
    await setAllPresetsAccEnabled(ctx, true)
    expect(edit).toHaveBeenCalledTimes(1)

    const afterRestore = await setAllPresetsAccEnabled(ctx, false)
    expect(afterRestore.map(p => p.accReady)).toEqual([false])
    expect(edit).toHaveBeenCalledTimes(2)

    // A single preset toggles independently; an unknown entry fails without touching the editor.
    await expect(setPresetAccEnabled(ctx, 'preset-missing', true)).rejects.toThrow('no editable agent preset entry')
    expect(edit).toHaveBeenCalledTimes(2)
    const afterSingleEnable = await setPresetAccEnabled(ctx, 'preset-standard', true)
    expect(afterSingleEnable.map(p => p.accReady)).toEqual([true])
    expect(edit).toHaveBeenCalledTimes(3)
    const afterSingleRestore = await setPresetAccEnabled(ctx, 'preset-standard', false)
    expect(afterSingleRestore.map(p => p.accReady)).toEqual([false])
    expect(edit).toHaveBeenCalledTimes(4)
  })

  it('marks PTC presets unsupported, skips them on enable-all, rejects single-enable, and allows restore-native', async () => {
    const ptcRegistryPreset = {
      id: 'ptc',
      name: 'PTC',
      plugins: [
        { id: 'ptc-root', name: '@deepseek-ai/dsh-tool-registry-ptc' },
        { id: 'cb', name: '@deepseek-ai/dsh-compaction-basic' },
        { id: 'cc', name: '@deepseek-ai/dsh-command-compact' },
      ],
    }
    const presentationPtcPreset = {
      id: 'pres-ptc',
      name: 'Presentation PTC',
      plugins: [
        { id: 'pres', name: '@deepseek-ai/dsh-agent-tool-presentation', config: { mode: 'ptc' } },
        { id: 'cb', name: '@deepseek-ai/dsh-compaction-basic', config: { auto: false } },
        { id: 'cc', name: '@deepseek-ai/dsh-command-compact', disabled: true },
      ],
    }
    const nativePresentationPreset = {
      id: 'pres-native',
      plugins: [
        { id: 'pres', name: '@deepseek-ai/dsh-agent-tool-presentation', config: { mode: 'native' } },
        { id: 'ptc-off', name: '@deepseek-ai/dsh-tool-registry-ptc', disabled: true },
        { id: 'cb', name: '@deepseek-ai/dsh-compaction-basic', config: { auto: false } },
        { id: 'cc', name: '@deepseek-ai/dsh-command-compact', disabled: true },
      ],
    }

    expect(inspectPresetEntry('preset-ptc', ptcRegistryPreset)).toEqual({
      entryId: 'preset-ptc',
      presetId: 'ptc',
      name: 'PTC',
      autoCompactionDisabled: false,
      manualCompactHidden: false,
      accReady: false,
      unsupportedReason: 'ptc',
    })
    // 即使 PTC 预设误关了原生压缩，accReady 仍必须为 false 并标为 ptc。
    expect(inspectPresetEntry('preset-pres-ptc', presentationPtcPreset)).toEqual({
      entryId: 'preset-pres-ptc',
      presetId: 'pres-ptc',
      name: 'Presentation PTC',
      autoCompactionDisabled: true,
      manualCompactHidden: true,
      accReady: false,
      unsupportedReason: 'ptc',
    })
    // mode: 'native' 与已禁用的 ptc 插件不触发 unsupportedReason。
    expect(inspectPresetEntry('preset-native', nativePresentationPreset)).toEqual({
      entryId: 'preset-native',
      presetId: 'pres-native',
      autoCompactionDisabled: true,
      manualCompactHidden: true,
      accReady: true,
    })

    // 1) 仅有 PTC preset 时，批量开启接管直接失败。
    const ptcOnlyCtx = new Context()
    const ptcOnlyEntry = {
      options: { id: 'preset-ptc', name: '@deepseek-ai/dsh-agent-preset', config: structuredClone(ptcRegistryPreset) },
    }
    const ptcOnlyEdit = vi.fn()
    ptcOnlyCtx.provide('configEditor', {
      entries: () => [ptcOnlyEntry],
      configuration: () => [{ entry: ptcOnlyEntry, inherited: structuredClone(ptcRegistryPreset), override: {} }],
      edit: ptcOnlyEdit,
    } as never)
    await expect(setAllPresetsAccEnabled(ptcOnlyCtx, true)).rejects.toThrow('no ACC-compatible agent preset entries')
    await expect(setPresetAccEnabled(ptcOnlyCtx, 'preset-ptc', true)).rejects.toThrow('uses a PTC tool registry')
    expect(ptcOnlyEdit).not.toHaveBeenCalled()

    // 2) 混合 standard + 已被误关原生压缩的 PTC preset：全部接管只改 standard，全部/单独恢复允许还原 PTC。
    const ctx = new Context()
    const inheritedStandard = builtInConfig('standard')
    const inheritedPtc = structuredClone(ptcRegistryPreset)
    const entryStandard = {
      options: { id: 'preset-standard', name: '@deepseek-ai/dsh-agent-preset', config: structuredClone(inheritedStandard) },
    }
    const entryPtcMisconfigured = {
      options: {
        id: 'preset-ptc',
        name: '@deepseek-ai/dsh-agent-preset',
        config: {
          ...structuredClone(inheritedPtc),
          plugins: [
            { id: 'ptc-root', name: '@deepseek-ai/dsh-tool-registry-ptc' },
            { id: 'cb', name: '@deepseek-ai/dsh-compaction-basic', config: { auto: false } },
            { id: 'cc', name: '@deepseek-ai/dsh-command-compact', disabled: true },
          ],
        },
      },
    }
    const edit = vi.fn(async (
      entry: { options: { id?: string; config: Record<string, unknown> } },
      change: (c: Record<string, unknown>, i: Record<string, unknown>) => Record<string, unknown>,
    ) => {
      const base = entry.options.id === 'preset-standard' ? structuredClone(inheritedStandard) : structuredClone(inheritedPtc)
      entry.options.config = change(entry.options.config, base)
    })
    ctx.provide('configEditor', {
      entries: () => [entryStandard, entryPtcMisconfigured],
      configuration: () => [
        { entry: entryStandard, inherited: structuredClone(inheritedStandard), override: {} },
        { entry: entryPtcMisconfigured, inherited: structuredClone(inheritedPtc), override: {} },
      ],
      edit,
    } as never)

    const afterEnableAll = await setAllPresetsAccEnabled(ctx, true)
    expect(edit).toHaveBeenCalledTimes(1)
    expect(afterEnableAll).toMatchObject([
      { entryId: 'preset-standard', accReady: true },
      { entryId: 'preset-ptc', autoCompactionDisabled: true, manualCompactHidden: true, accReady: false, unsupportedReason: 'ptc' },
    ])

    // 单个恢复 PTC 原生压缩。
    const afterRestorePtc = await setPresetAccEnabled(ctx, 'preset-ptc', false)
    expect(afterRestorePtc[1]).toMatchObject({
      entryId: 'preset-ptc',
      autoCompactionDisabled: false,
      manualCompactHidden: false,
      accReady: false,
      unsupportedReason: 'ptc',
    })
  })
})
