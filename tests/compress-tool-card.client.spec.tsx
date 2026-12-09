// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { useState } from 'react'
import { Context, Service } from '@deepseek-ai/cordis'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it } from 'vitest'
import { apply, NS } from '../src/client/index.ts'
import { CompressToolCard } from '../src/client/CompressToolCard.tsx'
import { StatusToolCard } from '../src/client/StatusToolCard.tsx'
import type { AccOverviewSnapshot } from '../src/types.ts'

const contribution: TypertRemoteContribution = { package: 'dsh-active-compression', descriptors: [] }

const emptyOverview: AccOverviewSnapshot = {
  writable: true,
  presets: [],
  allPresetsAccReady: false,
  summary: {
    totalCompressions: 0,
    strongCompressions: 0,
    forcedCompressions: 0,
    totalSavedTokens: 0,
    totalCompressedBlocks: 0,
    averageSummaryTokens: 0,
  },
  rows: [],
}

/** 插件客户端的最小运行环境：remote、locale、slots 与两个已声明插槽。 */
async function setup() {
  const ctx = new Context()
  class TestRemote extends Service {
    constructor() { super(ctx, 'remote') }
    $on() { return () => {} }
    async $mount() { return async () => {} }
  }
  new TestRemote()
  ctx.provide('remote.activeCompression', {
    overview: async () => ({ ok: true, value: emptyOverview }),
    setPresetsAccEnabled: async () => ({ ok: true, value: emptyOverview }),
  } as never)
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  locale.setLocale('zh')
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({
    name: 'root',
    children: {
      'settings.section': { kind: 'list', scope: 'root' },
      'tool.call.toolview': { kind: 'keyed', scope: 'session' },
    },
  } as never, () => null)
  const fiber = ctx.plugin({
    inject: ['remote', 'slots', 'locale'],
    apply: (child: Context) => apply(child, contribution),
  })
  await waitFor(() => {
    expect(ctx.slots.entries('tool.call.toolview')).toHaveLength(2)
  })
  return { ctx, fiber }
}

/** 卡片收到的展开状态 Hook。 */
function useDisclosureStub() {
  const [expanded, setExpanded] = useState(false)
  return { expanded, toggle: () => { setExpanded(value => !value) } }
}

/** 一次成功压缩的结果 JSON。 */
function outcomeText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    ok: true,
    method: 'normal',
    forced: false,
    compressed: { blocks: 12, tokens: 150815 },
    kept: { blocks: 3, tokens: 20000 },
    projectedTokensAfter: 63581,
    tier: 'L1',
    countedAsSuccess: true,
    ...overrides,
  })
}

const SUMMARY = '## 1. 已确立的发现\n路径是 src/runtime.ts'

/** 构造一张卡片：阶段数据与语言函数，其余 owner 字段本视图不读。 */
function cardProps(
  ctx: Context,
  phase: 'preparing' | 'start' | 'result',
  block: Record<string, unknown>,
): Record<string, unknown> {
  return {
    callId: 'call-1',
    toolName: 'compress_context',
    phase,
    block,
    useDisclosure: useDisclosureStub,
    t: ctx.locale.bind(NS),
  }
}

function renderCard(props: Record<string, unknown>) {
  const Card = CompressToolCard as unknown as (input: Record<string, unknown>) => React.JSX.Element
  return render(<Card {...props} />)
}

function renderStatus(props: Record<string, unknown>) {
  const Card = StatusToolCard as unknown as (input: Record<string, unknown>) => React.JSX.Element
  return render(<Card {...props} />)
}

afterEach(() => {
  cleanup()
})

describe('active-compression compress_context row', () => {
  it('registers keyed toolviews for both ACC tools', async () => {
    const { ctx } = await setup()
    const keys = ctx.slots.entries('tool.call.toolview').map(entry => entry.options.key).sort()
    expect(keys).toEqual(['compress_context', 'context_status'])
  })

  it('shows the pending phase line while the call runs', async () => {
    const { ctx } = await setup()
    renderCard(cardProps(ctx, 'start', { phase: 'start', argsRaw: '' }))
    expect(screen.getByText('上下文压缩')).toBeTruthy()
  })

  it('renders the folded account and expands the model summary', async () => {
    const { ctx } = await setup()
    renderCard(cardProps(ctx, 'result', {
      kind: 'result',
      callId: 'call-1',
      content: [{ type: 'text', text: outcomeText() }],
      isError: false,
      call: { callId: 'call-1', name: 'compress_context', argsRaw: JSON.stringify({ keep: ['b1'], summary: SUMMARY }) },
    }))
    expect(screen.getByText('上下文压缩完成 · 已压缩 12 活跃块 · 释放 150.8K 上下文')).toBeTruthy()
    expect(screen.queryByRole('region')).toBeNull()
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => {
      expect(screen.getByRole('region').textContent).toContain('路径是 src/runtime.ts')
    })
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('true')
  })

  it('names a strong compression differently', async () => {
    const { ctx } = await setup()
    renderCard(cardProps(ctx, 'result', {
      kind: 'result',
      callId: 'call-1',
      content: [{ type: 'text', text: outcomeText({ method: 'strong' }) }],
      isError: false,
      call: { callId: 'call-1', name: 'compress_context', argsRaw: JSON.stringify({ keep: [], summary: SUMMARY }) },
    }))
    expect(screen.getByText('上下文强力压缩完成 · 已压缩 12 活跃块 · 释放 150.8K 上下文')).toBeTruthy()
  })

  it('surfaces a rejected compression as an alert', async () => {
    const { ctx } = await setup()
    renderCard(cardProps(ctx, 'result', {
      kind: 'result',
      callId: 'call-1',
      content: [{ type: 'text', text: 'keep contains ids that are not in this round manifest' }],
      isError: true,
    }))
    expect(screen.getByRole('alert').textContent).toContain('压缩失败：keep contains ids')
  })

  it('summarises context_status as one plain row and expands the dashboard', async () => {
    const { ctx } = await setup()
    renderStatus(cardProps(ctx, 'result', {
      kind: 'result',
      callId: 'call-2',
      content: [{ type: 'text', text: '[context-status] tier=L1 compress=normal zone=12000 tokens active=34567 tokens projected=21000 tokens activeBlocks=7' }],
      isError: false,
    }))
    expect(screen.getByText('查询上下文')).toBeTruthy()
    expect(screen.getByText('活跃块 7 · 占用上下文 34.6K')).toBeTruthy()
    expect(document.querySelector('[data-open]')?.getAttribute('data-open')).toBe('false')
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => {
      expect(document.querySelector('pre')?.textContent).toContain('activeBlocks=7')
    })
  })

  it('shows usage only when an older record has no active-block count', async () => {
    const { ctx } = await setup()
    renderStatus(cardProps(ctx, 'result', {
      kind: 'result',
      callId: 'call-3',
      content: [{ type: 'text', text: '[context-status] tier=L2 compress=normal zone=12000 tokens active=34567 tokens projected=21000 tokens' }],
      isError: false,
    }))
    expect(screen.getByText('占用上下文 34.6K')).toBeTruthy()
  })
})
