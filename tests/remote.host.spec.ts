import { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it, vi } from 'vitest'
import { AccCompactionRemote } from '../src/remote.ts'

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
    const entry: { options: { id: string; name: string; config: Record<string, unknown> } } = {
      options: { id: 'preset-standard', name: '@deepseek-ai/dsh-agent-preset', config: structuredClone(inherited) },
    }
    ctx.provide('configEditor', {
      entries: () => [entry],
      configuration: () => [{ entry, inherited: structuredClone(inherited), override: {} }],
      edit: async (_e: unknown, change: (c: Record<string, unknown>, i: Record<string, unknown>) => Record<string, unknown>) => {
        entry.options.config = change(entry.options.config, structuredClone(inherited))
      },
    } as never)

    await ctx.plugin(AccCompactionRemote)
    const remote = ctx.activeCompression

    const initial = await remote.overview(new AbortController().signal)
    expect(initial.writable).toBe(true)
    expect(initial.allPresetsAccReady).toBe(false)
    expect(initial.summary.totalCompressions).toBe(0)

    const enabled = await remote.setPresetsAccEnabled(true, '', new AbortController().signal)
    expect(enabled.allPresetsAccReady).toBe(true)
    expect(enabled.presets[0]?.accReady).toBe(true)

    const restored = await remote.setPresetsAccEnabled(false, '', new AbortController().signal)
    expect(restored.allPresetsAccReady).toBe(false)

    const single = await remote.setPresetsAccEnabled(true, 'preset-standard', new AbortController().signal)
    expect(single.presets[0]?.accReady).toBe(true)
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
