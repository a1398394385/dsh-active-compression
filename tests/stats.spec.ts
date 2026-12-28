import { summarizeCache } from '../src/summary.ts'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionSeq, type SessionEvent, type SessionHeader, type SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it, vi } from 'vitest'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import { ACC_COMPRESS_RECORD_TYPE, type AccCompressData } from '../src/projection.ts'
import { createPricingLookup, parseCloudPricing } from '../src/pricing.ts'
import { collectAccStats, extractSessionAccStats, summarizeAccRows } from '../src/stats.ts'
import {
  BASELINE_SUMMARY_OUTPUT_TOKENS,
  FALLBACK_BASELINE_RETAIN_TARGET_TOKENS,
  FALLBACK_BASELINE_THRESHOLD_TOKENS,
  resolveBaselineSpec,
} from '../src/stats-baseline.ts'

function headerOf(id: string, agentPreset?: string): SessionHeader {
  return {
    id: brandString<SessionId>(id),
    version: 4,
    cwd: '/tmp',
    createdAt: 1_000,
    ...(agentPreset === undefined ? {} : { agentPreset }),
  } as SessionHeader
}

function compressEvent(seq: number, time: number, overrides: Partial<AccCompressData> = {}): SessionEvent {
  // 宿主将可忽略插件记录写入事件流，但刻意将其类型排除在 SessionEventMap 外。
  const record = {
    type: ACC_COMPRESS_RECORD_TYPE,
    seq: SessionSeq(seq),
    time,
    ignorable: true,
    data: {
      hostSeq: SessionSeq(1),
      voidedRanges: [],
      stubbedResults: [],
      rewrites: [],
      compressedBlockIds: ['1', '2'],
      keepSeqs: [SessionSeq(3)],
      method: 'normal',
      forced: false,
      degradedAppend: false,
      depth: 1,
      tokensBefore: 10_000,
      tokensAfter: 3_500,
      summaryTokens: 400,
      supersedes: [],
      ...overrides,
    },
  }
  return record as unknown as SessionEvent
}

interface AssistantOptions {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  model?: string
  tools?: ReadonlyArray<{ id: string; name: string; args?: Record<string, unknown> }>
}

function assistantEvent(seq: number, options: AssistantOptions = {}): SessionEvent {
  return {
    type: 'assistant/message',
    seq: SessionSeq(seq),
    time: 1_000 + seq,
    data: {
      turn: 1,
      step: 1,
      usage: {
        inputTokens: options.input ?? 0,
        outputTokens: options.output ?? 0,
        ...(options.cacheRead === undefined ? {} : { cacheReadTokens: options.cacheRead }),
        ...(options.cacheWrite === undefined ? {} : { cacheWriteTokens: options.cacheWrite }),
      },
      message: {
        role: 'assistant',
        content: (options.tools ?? []).map(tool => ({
          type: 'tool-call',
          id: tool.id,
          name: tool.name,
          arguments: JSON.stringify(tool.args ?? {}),
        })),
        source: { kind: 'assistant', provider: 'acc-test', model: options.model ?? 'acc-mock' },
      },
    },
  } as never
}

function callEvent(seq: number, callId: string, name: string): SessionEvent {
  return {
    type: 'tool/call',
    seq: SessionSeq(seq),
    time: 1_000 + seq,
    data: { turn: 1, step: 1, callId, name, arguments: '{}' },
  } as never
}

function ptcStartEvent(seq: number, rootCallId: string, subCallId: string, name: string): SessionEvent {
  return {
    type: 'tool/ptc-dispatch-start',
    seq: SessionSeq(seq),
    time: 1_000 + seq,
    data: { rootCallId, parentCallId: rootCallId, subCallId, name, arguments: {} },
  } as never
}

function resultEvent(seq: number, callId: string): SessionEvent {
  return {
    type: 'tool/result',
    seq: SessionSeq(seq),
    time: 1_000 + seq,
    data: {
      turn: 1,
      step: 1,
      message: {
        role: 'tool',
        source: { kind: 'tool', callId },
        toolCallId: callId,
        content: [],
      },
    },
  } as never
}

describe('acc stats collection', () => {
  it('extracts and summarizes existing acc/compress event metrics', () => {
    const header = headerOf('s1')
    const events: SessionEvent[] = [
      {
        type: 'request/header',
        seq: SessionSeq(0),
        time: 100,
        data: { header: { config: { provider: 'deepseek', model: 'deepseek-chat' } }, reason: 'initial' } as never,
      },
      { type: 'session/title', seq: SessionSeq(1), time: 110, data: { title: 'Refactor ACC' } } as never,
      { type: 'session/title', seq: SessionSeq(1), time: 111, data: { title: '' } } as never,
      { type: 'agent-preset/selected', seq: SessionSeq(2), time: 120, data: { agentPreset: 'standard' } },
      { type: 'model/selection', seq: SessionSeq(3), time: 130, data: null } as never,
      { type: 'model/selection', seq: SessionSeq(3), time: 130, data: { model: 'deepseek-reasoner' } } as never,
      { type: 'model/selection', seq: SessionSeq(4), time: 135, data: { model: '' } } as never,
      compressEvent(5, 200),
      {
        type: 'request/header',
        seq: SessionSeq(6),
        time: 250,
        data: { header: { config: { provider: 'deepseek', model: '' } }, reason: 'initial' } as never,
      },
      compressEvent(7, 300, {
        method: 'strong',
        forced: true,
        degradedAppend: true,
        depth: 2,
        tokensBefore: 2_000,
        tokensAfter: 2_500,
        summaryTokens: 600,
        supersedes: [SessionSeq(5)],
      }),
    ]

    const { rows, savings } = extractSessionAccStats(header, events)
    expect(rows).toEqual([
      {
        id: 's1:5',
        sessionId: 's1',
        sessionTitle: 'Refactor ACC',
        agentPreset: 'standard',
        model: 'deepseek-reasoner',
        timestamp: 200,
        seq: 5,
        method: 'normal',
        forced: false,
        degradedAppend: false,
        depth: 1,
        compressedCount: 2,
        keptCount: 1,
        tokensBefore: 10_000,
        tokensAfter: 3_500,
        savedTokens: 6_500,
        requestsAfter: 0,
        promptDropTokens: null,
        prefixRetention: null,
        pageFaults: 0,
        statusTokens: null,
        hints: null,
        extraInput: 0,
        extraOutput: 0,
        extraCacheRead: 0,
        extraCacheWrite: 0,
        summaryTokens: 400,
        callCost: null,
        supersedesCount: 0,
      },
      {
        id: 's1:7',
        sessionId: 's1',
        sessionTitle: 'Refactor ACC',
        agentPreset: 'standard',
        model: 'deepseek-reasoner',
        timestamp: 300,
        seq: 7,
        method: 'strong',
        forced: true,
        degradedAppend: true,
        depth: 2,
        compressedCount: 2,
        keptCount: 1,
        tokensBefore: 2_000,
        tokensAfter: 2_500,
        savedTokens: 0,
        requestsAfter: 0,
        promptDropTokens: null,
        prefixRetention: null,
        pageFaults: 0,
        statusTokens: null,
        hints: null,
        extraInput: 0,
        extraOutput: 0,
        extraCacheRead: 0,
        extraCacheWrite: 0,
        summaryTokens: 600,
        callCost: null,
        supersedesCount: 1,
      },
    ])

    expect(summarizeAccRows(rows, savings)).toEqual({
      totalCompressions: 2,
      strongCompressions: 1,
      forcedCompressions: 1,
      totalSavedTokens: 6_500,
      totalAvoidedTokens: 0,
      totalNetSavedTokens: 0,
      totalNetSavedCost: null,
      totalCompressedBlocks: 4,
      averageSummaryTokens: 500,
      totalExtraInput: 0,
      totalExtraOutput: 0,
      totalExtraCacheRead: 0,
      totalExtraCacheWrite: 0,
      totalPageFaults: 0,
      averageRequestsAfter: 0,
    })
    expect(summarizeAccRows([], [])).toEqual({
      totalCompressions: 0,
      strongCompressions: 0,
      forcedCompressions: 0,
      totalSavedTokens: 0,
      totalAvoidedTokens: 0,
      totalNetSavedTokens: 0,
      totalNetSavedCost: null,
      totalCompressedBlocks: 0,
      averageSummaryTokens: 0,
      totalExtraInput: 0,
      totalExtraOutput: 0,
      totalExtraCacheRead: 0,
      totalExtraCacheWrite: 0,
      totalPageFaults: 0,
      averageRequestsAfter: 0,
    })
  })

  it('attributes compression calls, later requests, and prefix retention from usage samples', () => {
    const header = headerOf('attribution')
    const events: SessionEvent[] = [
      assistantEvent(1, { input: 100, output: 10 }),
      assistantEvent(2, { input: 200, output: 10, cacheRead: 800, tools: [{ id: 'status', name: 'context_status' }] }),
      resultEvent(3, 'status'),
      assistantEvent(4, { input: 300, output: 10, cacheRead: 1_200, tools: [{ id: 'compress', name: 'compress_context' }] }),
      compressEvent(5, 500, { statusTokens: 120, hints: 2 }),
      assistantEvent(6, { input: 400, output: 10, cacheRead: 600 }),
      assistantEvent(7, { input: 500, output: 10, cacheRead: 1_500 }),
      assistantEvent(8, { input: 600, output: 10, cacheRead: 2_400 }),
    ]

    const table = parseCloudPricing({
      version: 1,
      updatedAt: 0,
      currency: 'RMB',
      models: [
        {
          modelId: 'acc-mock',
          inputCostPerMillion: 2,
          outputCostPerMillion: 8,
          cacheReadCostPerMillion: 0.2,
          cacheCreationCostPerMillion: 0,
        },
      ],
    })!
    const { rows: [row], savings } = extractSessionAccStats(header, events, createPricingLookup(table))
    expect(row).toMatchObject({
      model: 'acc-mock',
      savedTokens: 6_500,
      requestsAfter: 3,
      promptDropTokens: 500,
      prefixRetention: 1,
      pageFaults: 0,
      statusTokens: 120,
      hints: 2,
      // 四列为区间内 status(seq 2) 与 compress(seq 4) 的整轮用量之和，不含压缩后普通回复(seq 6)
      extraInput: 500,
      extraOutput: 20,
      extraCacheRead: 2_000,
      extraCacheWrite: 0,
    })
    expect(row?.callCost).toBeCloseTo(0.00156, 8)
    expect(savings[0]?.netSavedTokens).toBe(-1_020)
    expect(savings[0]?.netSavedCost).toBeCloseTo(-0.00198, 8)
  })

  it('attributes PTC-dispatched compression calls to the request that launched them', () => {
    const header = headerOf('ptc')
    const events: SessionEvent[] = [
      assistantEvent(1, { input: 100, output: 10, tools: [{ id: 'root-1', name: 'run_code' }] }),
      callEvent(2, 'root-1', 'run_code'),
      ptcStartEvent(3, 'root-1', 'root-1:ptc:1', 'context_status'),
      assistantEvent(4, { input: 1_000, output: 10, tools: [{ id: 'root-2', name: 'run_code' }] }),
      callEvent(5, 'root-2', 'run_code'),
      ptcStartEvent(6, 'root-2', 'root-2:ptc:1', 'compress_context'),
      compressEvent(7, 700, { tokensBefore: 2_000, tokensAfter: 1_000, statusTokens: 90, hints: 1 }),
      assistantEvent(8, { input: 500, output: 10 }),
    ]

    const { rows: [row], savings } = extractSessionAccStats(header, events)
    expect(row).toMatchObject({
      requestsAfter: 1,
      promptDropTokens: 500,
      callCost: null,
      statusTokens: 90,
      hints: 1,
      // PTC 子调用挂在 root run_code 请求上，扣 root 请求的整轮用量而非后续正常回复(seq 8)
      extraInput: 1_100,
      extraOutput: 20,
      extraCacheRead: 0,
      extraCacheWrite: 0,
    })
    expect(savings[0]?.netSavedTokens).toBe(-620)
  })

  it('scopes context_status cost to the cycle since the previous compression without borrowing old calls', () => {
    const header = headerOf('cycle-status-scope')
    const events: SessionEvent[] = [
      assistantEvent(1, { input: 100, output: 10, cacheRead: 900, tools: [{ id: 's1', name: 'context_status' }] }),
      assistantEvent(2, { input: 200, output: 20, cacheRead: 1_800, tools: [{ id: 'c1', name: 'compress_context' }] }),
      compressEvent(3, 500, { tokensBefore: 10_000, tokensAfter: 3_500 }),
      assistantEvent(4, { input: 300, output: 40, cacheRead: 2_700 }),
      // forced 周期只调 compress_context，不调 context_status
      assistantEvent(5, { input: 400, output: 50, cacheRead: 3_600, tools: [{ id: 'c2', name: 'compress_context' }] }),
      compressEvent(6, 600, { tokensBefore: 5_000, tokensAfter: 2_000, forced: true, method: 'strong' }),
      assistantEvent(7, { input: 500, output: 60, cacheRead: 4_500 }),
    ]

    const { rows } = extractSessionAccStats(header, events)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      extraInput: 300,
      extraOutput: 30,
      extraCacheRead: 2_700,
      extraCacheWrite: 0,
    })
    // 第二次压缩不借第一次之前的 status(seq 1)，也不算正常对话(seq 4)或压缩后的回复(seq 7)
    expect(rows[1]).toMatchObject({
      extraInput: 400,
      extraOutput: 50,
      extraCacheRead: 3_600,
      extraCacheWrite: 0,
    })
  })

  it('sums all status calls and failed compress attempts in the cycle once, matching the deducted tokens', () => {
    const header = headerOf('cycle-all-calls')
    const events: SessionEvent[] = [
      assistantEvent(1, { input: 100, output: 10, cacheRead: 1_000, tools: [{ id: 's1', name: 'context_status' }] }),
      assistantEvent(3, { input: 999, output: 999, cacheRead: 999 }),
      assistantEvent(4, { input: 200, output: 20, cacheRead: 2_000, tools: [{ id: 's2', name: 'context_status' }] }),
      // 失败未落盘的 compress 尝试也计入
      assistantEvent(6, { input: 300, output: 30, cacheRead: 3_000, tools: [{ id: 'c-fail', name: 'compress_context' }] }),
      // 同一条消息同时调 status 和 compress 只算一轮
      assistantEvent(8, {
        input: 400,
        output: 40,
        cacheRead: 4_000,
        tools: [
          { id: 's3', name: 'context_status' },
          { id: 'c-ok', name: 'compress_context' },
        ],
      }),
      compressEvent(9, 500, { tokensBefore: 10_000, tokensAfter: 3_500 }),
      assistantEvent(10, { input: 888, output: 888, cacheRead: 888 }),
    ]

    const { rows: [row], savings } = extractSessionAccStats(header, events)
    expect(row).toMatchObject({
      extraInput: 1_000,
      extraOutput: 100,
      extraCacheRead: 10_000,
      extraCacheWrite: 0,
    })
    expect(savings[0]?.netSavedTokens).toBe(2_624 - 11_100)
  })

  it('状态查询缺价时不展示部分净收益', () => {
    const header = headerOf('unpriced-status-in-cycle')
    const events: SessionEvent[] = [
      assistantEvent(1, {
        input: 200,
        output: 10,
        cacheRead: 800,
        model: 'totally-unpriced-model-xyz',
        tools: [{ id: 's1', name: 'context_status' }],
      }),
      assistantEvent(2, { input: 300, output: 10, cacheRead: 1_200, tools: [{ id: 'c1', name: 'compress_context' }] }),
      compressEvent(3, 500, { tokensBefore: 10_000, tokensAfter: 3_500 }),
      assistantEvent(4, { input: 400, output: 10, cacheRead: 600 }),
    ]
    const table = parseCloudPricing({
      version: 1,
      updatedAt: 0,
      currency: 'RMB',
      models: [
        {
          modelId: 'acc-mock',
          inputCostPerMillion: 2,
          outputCostPerMillion: 8,
          cacheReadCostPerMillion: 0.2,
          cacheCreationCostPerMillion: 0,
        },
      ],
    })!

    const { rows: [row], savings } = extractSessionAccStats(header, events, createPricingLookup(table))
    expect(row?.callCost).toBeNull()
    expect(savings[0]?.netSavedCost).toBeNull()
    expect(row).toMatchObject({ extraInput: 500, extraOutput: 20, extraCacheRead: 2_000 })
  })

  it('counts a page fault only when a folded read is not edited before it is read again', () => {
    const header = headerOf('page-faults')
    const events: SessionEvent[] = [
      assistantEvent(1, {
        input: 10,
        tools: [
          { id: 'read-a', name: 'read', args: { file_path: '/a.ts' } },
          { id: 'read-b', name: 'read', args: { file_path: '/b.ts' } },
        ],
      }),
      resultEvent(2, 'read-a'),
      resultEvent(3, 'read-b'),
      assistantEvent(4, { input: 10, tools: [{ id: 'compress', name: 'compress_context' }] }),
      compressEvent(5, 500, {
        tokensBefore: 1_000,
        tokensAfter: 500,
        voidedRanges: [{ startSeq: SessionSeq(1), endSeq: SessionSeq(3) }],
      }),
      assistantEvent(6, { input: 10, tools: [{ id: 'read-a-2', name: 'read', args: { file_path: '/a.ts' } }] }),
      assistantEvent(7, { input: 10, tools: [{ id: 'read-b-2', name: 'read', args: { file_path: '/b.ts' } }] }),
      assistantEvent(8, { input: 10, tools: [{ id: 'write-a', name: 'write', args: { file_path: '/a.ts' } }] }),
      assistantEvent(9, { input: 10, tools: [{ id: 'read-a-3', name: 'read', args: { file_path: '/a.ts' } }] }),
    ]

    const { rows: [row] } = extractSessionAccStats(header, events)
    expect(row?.pageFaults).toBe(2)
  })

  it('merges live and persisted sessions, skips corrupt logs, and sorts newest first', async () => {
    const ctx = new Context()
    const warn = vi.fn()
    ctx.logger.warn = warn

    const liveHeader = headerOf('live-only', 'standard')
    const sharedHeader = headerOf('shared')
    const diskHeader = headerOf('disk-only')
    const tieHeader = headerOf('tie')
    const corruptStrHeader = headerOf('corrupt-str')
    const corruptErrHeader = headerOf('corrupt-err')

    ctx.provide('sessions', {
      list: () => [
        { id: liveHeader.id, header: liveHeader, snapshotEvents: () => [compressEvent(1, 500)] },
        { id: sharedHeader.id, header: sharedHeader, snapshotEvents: () => [compressEvent(2, 900)] },
        { id: tieHeader.id, header: tieHeader, snapshotEvents: () => [compressEvent(1, 600), compressEvent(3, 600)] },
      ],
    } as never)

    const abortState: { controller?: AbortController } = {}
    ctx.provide('sessionPersistence', {
      list: async () => [
        { header: sharedHeader, revision: 'r1' },
        { header: diskHeader, revision: 'r2' },
        { header: corruptStrHeader, revision: 'r3' },
        { header: corruptErrHeader, revision: 'r4' },
      ],
      open: async (id: SessionId) => {
        if (id === corruptStrHeader.id) {
          if (abortState.controller !== undefined) {
            abortState.controller.abort(new Error('aborted during open'))
          }
          throw 'non-error-failure'
        }
        if (id === corruptErrHeader.id) throw new Error('corrupt jsonl')
        return {
          header: diskHeader,
          read: async () => ({ events: [compressEvent(1, 700), { type: 'session/title', seq: SessionSeq(2), time: 710, data: null } as never] }),
          [Symbol.asyncDispose]: async () => {},
        }
      },
    } as never)

    const noSignal = await collectAccStats(ctx)
    expect(noSignal.rows).toHaveLength(5)
    const result = await collectAccStats(ctx, new AbortController().signal)
    expect(result.rows.map(row => row.id)).toEqual(['shared:2', 'disk-only:1', 'tie:3', 'tie:1', 'live-only:1'])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('non-error-failure'))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('corrupt jsonl'))

    // Re-throws when signal aborts during persistence.open().
    abortState.controller = new AbortController()
    await expect(collectAccStats(ctx, abortState.controller.signal)).rejects.toThrow('non-error-failure')
  })

  it('小窗口无法满足默认预留量时按比例估算，剩余尾部预算不为负', () => {
    for (const window of [16_384, 32_768]) {
      expect(resolveBaselineSpec(window, undefined).thresholdTokens).toBe(Math.floor(window * 0.9))
    }
    expect(resolveBaselineSpec(32_768, 40_000, { retainTail: true }).retainTailTokens).toBe(0)
  })

  it('按 DSH 0.4 的压力线、引用上限和可选保留尾估算原生水位', () => {
    expect(resolveBaselineSpec(1_000_000, 384_000)).toEqual({
      thresholdTokens: 900_000, retainTailTokens: 32_768, retainTargetTokens: 47_768,
    })
    expect(resolveBaselineSpec(100_000, 10_000, { retainTail: true })).toEqual({
      thresholdTokens: 67_232, retainTailTokens: 14_400, retainTargetTokens: 15_900,
    })
    expect(resolveBaselineSpec(100_000, undefined, { quoteRatio: 0.1, quoteTokens: 0 }).retainTailTokens).toBe(0)
  })

  it('原生线触顶后同时计入摘要、缓存重建和普通请求差额', () => {
    const header = headerOf('cf-sawtooth')
    const events: SessionEvent[] = [
      {
        type: 'request/context',
        seq: SessionSeq(1),
        time: 100,
        data: { provider: 'acc-test', model: 'acc-mock', contextWindow: 1_000_000 },
      } as never,
      // Round 1 reaches 450K, ACC #1 drops 350K (450K -> 100K).
      assistantEvent(10, { input: 2_000, output: 100, cacheRead: 448_000, tools: [{ id: 'c1', name: 'compress_context' }] }),
      compressEvent(11, 200, { tokensBefore: 450_000, tokensAfter: 100_000 }),
      assistantEvent(12, { input: 20_000, output: 10, cacheRead: 80_000 }), // p=100K -> cf=450K
      // Real reaches 500K (grows +400K), so ACC #2 drops 400K (500K -> 100K).
      assistantEvent(20, { input: 2_000, output: 100, cacheRead: 498_000, tools: [{ id: 'c2', name: 'compress_context' }] }),
      compressEvent(21, 300, { tokensBefore: 500_000, tokensAfter: 100_000 }),
      // Right after ACC #2: p=100K, cf=450K+400K=850K >= 800K threshold! Counterfactual resets 850K -> 175K.
      assistantEvent(22, { input: 20_000, output: 10, cacheRead: 80_000 }), // cf=175K, p=100K => delta=75K (+4K summary)
      // Later prompt climbs to 300K (+200K); cf rises to 375K (not 1,050K!).
      assistantEvent(23, { input: 5_000, output: 10, cacheRead: 295_000 }), // delta=75K
    ]

    const table = parseCloudPricing({
      version: 1,
      updatedAt: 0,
      currency: 'RMB',
      models: [
        {
          modelId: 'acc-mock',
          inputCostPerMillion: 2,
          outputCostPerMillion: 8,
          cacheReadCostPerMillion: 0.2,
          cacheCreationCostPerMillion: 0,
        },
      ],
    })!
    const { rows, savings } = extractSessionAccStats(header, events, createPricingLookup(table), {
      baselinePolicy: { thresholdRatio: 0.8, retainTail: true },
    })
    expect(rows).toHaveLength(2)

    const summary = summarizeAccRows(rows, savings)
    expect(summary.totalAvoidedTokens).toBe(350_000 + 75_000 + 75_000)
    expect(summary.totalNetSavedTokens).toBe(500_000 + 854_000 - 950_200)
    expect(summary.totalNetSavedCost).toBeCloseTo(0.49 + 0.10 - 0.072 - 0.1988, 8)
  })

  it('uses 850K/175K fallback when contextWindow is unknown and keeps real compaction/summary synced', () => {
    const fallbackSpec = resolveBaselineSpec(undefined, undefined)
    expect(fallbackSpec.thresholdTokens).toBe(FALLBACK_BASELINE_THRESHOLD_TOKENS)
    expect(fallbackSpec.retainTargetTokens).toBe(FALLBACK_BASELINE_RETAIN_TARGET_TOKENS)

    const header = headerOf('fallback-and-real-compact')
    const events: SessionEvent[] = [
      // Pre-ACC native compaction drops 700K -> 175K (must NOT diverge counterfactual!).
      assistantEvent(1, { input: 1_000, cacheRead: 699_000 }),
      {
        type: 'compaction/summary',
        seq: SessionSeq(2),
        time: 120,
        data: { compactionId: 'c1', shadowedTokenCount: 525_000 },
      } as never,
      assistantEvent(3, { input: 5_000, cacheRead: 170_000 }),
      // Now ACC #1 compresses 500K -> 100K (`drop = 400K`), pushing cf to 500K < 850K.
      assistantEvent(4, { input: 2_000, output: 50, cacheRead: 498_000, tools: [{ id: 'c1', name: 'compress_context' }] }),
      compressEvent(5, 200, { tokensBefore: 500_000, tokensAfter: 100_000 }),
      assistantEvent(6, { input: 10_000, cacheRead: 90_000 }), // p=100K, cf=500K -> delta=400K
      // Next turn adds 400K: p=500K, cf=900K >= 850K -> triggers fallback reset to 175K!
      assistantEvent(7, { input: 5_000, cacheRead: 495_000 }), // cf resets to 175K -> delta = 175K - 500K = -325K + 4K
    ]

    const { savings } = extractSessionAccStats(header, events)
    expect(savings[0]?.netSavedTokens).toBe(400_000 - 325_000 + 904_000 - 500_050)
  })

  it('分别按两条线的上下文阶梯计价，末次压缩立即扣费', () => {
    const header = headerOf('tiers-and-mixed')
    const events: SessionEvent[] = [
      {
        type: 'request/context',
        seq: SessionSeq(1),
        time: 100,
        data: { provider: 'acc-test', model: 'acc-mock', contextWindow: 1_000_000 },
      } as never,
      assistantEvent(2, { input: 1_000, output: 10, cacheRead: 249_000, tools: [{ id: 'c1', name: 'compress_context' }] }), // p=250K
      compressEvent(3, 200, { tokensBefore: 250_000, tokensAfter: 100_000 }),
      // Rebuild turn drops prompt to 100K (below 200K tier!), while cf stays 250K (above 200K tier!).
      assistantEvent(4, { input: 20_000, output: 100, cacheRead: 80_000 }),
      // Subsequent normal turn at lower 100K tier vs cf at 250K tier.
      assistantEvent(5, { input: 2_000, output: 500, cacheRead: 98_000 }),
      // 会话到此结束，仍然需要计入本轮压缩调用费。
      assistantEvent(6, { input: 1_000, output: 20, cacheRead: 99_000, tools: [{ id: 'c2', name: 'compress_context' }] }),
      compressEvent(7, 300, { tokensBefore: 100_000, tokensAfter: 50_000 }),
    ]

    const tieredTable = parseCloudPricing({
      version: 1,
      updatedAt: 0,
      currency: 'RMB',
      models: [
        {
          modelId: 'acc-mock',
          inputCostPerMillion: 2,
          outputCostPerMillion: 4,
          cacheReadCostPerMillion: 0.2,
          cacheCreationCostPerMillion: 0,
          contextTiers: [
            {
              threshold: 200_000,
              inputCostPerMillion: 4,
              outputCostPerMillion: 8,
              cacheReadCostPerMillion: 0.4,
              cacheCreationCostPerMillion: 0,
            },
          ],
        },
      ],
    })!

    const { rows, savings } = extractSessionAccStats(header, events, createPricingLookup(tieredTable))
    expect(rows).toHaveLength(2)
    expect(rows[0]?.callCost).toBeCloseTo((1_000 * 4 + 10 * 8 + 249_000 * 0.4) / 1e6, 8)
    expect(rows[1]?.callCost).toBeCloseTo(0.02188, 8)
    expect(savings[0]?.netSavedCost).toBeCloseTo(0.0804 + 0.0856 - 0.036 - 0.10368 - 0.02188, 8)
  })

  it('原生线重置后只累计两线差额，连续压缩不重复分摊', () => {
    const header = headerOf('multi-cycle')
    const events: SessionEvent[] = [
      {
        type: 'request/context',
        seq: SessionSeq(1),
        time: 100,
        data: { provider: 'acc-test', model: 'acc-mock', contextWindow: 1_000_000 },
      } as never,
      assistantEvent(10, { input: 600_000, output: 10, tools: [{ id: 'c1', name: 'compress_context' }] }),
      compressEvent(11, 200, { tokensBefore: 600_000, tokensAfter: 150_000 }),
      assistantEvent(12, { input: 150_000 }), // cf=600K, delta=450K
      assistantEvent(13, { input: 600_000, output: 10, tools: [{ id: 'c2', name: 'compress_context' }] }),
      compressEvent(14, 300, { tokensBefore: 600_000, tokensAfter: 150_000 }),
      assistantEvent(15, { input: 150_000 }), // 引用与摘要合计 47,768，低于实际水位。
      assistantEvent(16, { input: 550_000 }),
    ]
    const { rows, savings } = extractSessionAccStats(header, events)
    expect(rows).toHaveLength(2)
    expect(savings[0]?.netSavedTokens).toBe(450_000 + 2 * (47_768 - 150_000) + 1_054_000 - 2 * 600_010)
  })

  it('reads mounted BasicCompactionEngine policy in collectAccStats', async () => {
    const ctx = new Context()
    const engine = Object.assign(Object.create(BasicCompactionEngine.prototype), {
      config: { thresholdRatio: 0.5, retainTail: true, retainRatio: 0.2, retainTokens: undefined, headroomTokens: 0 },
    })
    ctx.provide('compaction', engine as never)

    const liveHeader = headerOf('live-policy')
    const events: SessionEvent[] = [
      {
        type: 'request/context',
        seq: SessionSeq(1),
        time: 100,
        data: { provider: 'acc-test', model: 'acc-mock', contextWindow: 100_000 },
      } as never,
      assistantEvent(2, { input: 40_000, output: 10, tools: [{ id: 'c1', name: 'compress_context' }] }),
      compressEvent(3, 200, { tokensBefore: 40_000, tokensAfter: 10_000 }),
      assistantEvent(4, { input: 10_000, output: 10 }), // cf=40K < 50K
      assistantEvent(5, { input: 25_000, output: 10 }), // growth +15K => cf=55K >= 50K threshold (0.5 * 100K)! resets to ~21.5K
    ]
    ctx.provide('sessions', {
      list: () => [{ id: liveHeader.id, header: liveHeader, snapshotEvents: () => events }],
    } as never)

    const { rows, summary } = await collectAccStats(ctx)
    expect(rows).toHaveLength(1)
    expect(summary.totalNetSavedTokens).toBe(55_000 + 30_000 - 3_500 + BASELINE_SUMMARY_OUTPUT_TOKENS - (40_000 + 10))
  })
})

it('按请求累计跨阈值的正负差额，压缩专用请求只在实际线扣费', async () => {
  const ctx = new Context()
  const events = [
    assistantEvent(1, { input: 400_000, tools: [{ id: 'a', name: 'compress_context' }] }),
    compressEvent(2, 1002, { tokensBefore: 400_000, tokensAfter: 100_000 }),
    assistantEvent(3, { input: 100_000 }),
    assistantEvent(4, { input: 300_000, tools: [{ id: 'b', name: 'compress_context' }] }),
    compressEvent(5, 1005, { tokensBefore: 300_000, tokensAfter: 100_000 }),
    assistantEvent(6, { input: 100_000 }),
    assistantEvent(7, { input: 350_000 }),
    assistantEvent(8, { input: 360_000 }),
    assistantEvent(9, { input: 360_000, tools: [{ id: 's', name: 'context_status' }] }),
  ]
  ctx.provide('sessions', { list: () => [{ header: headerOf('two'), id: 'two', snapshotEvents: () => events }] } as never)
  const { summary } = await collectAccStats(ctx)
  // 原生线依次为 400K、600K、175K、185K，另付 850K 摘要输入和 4K 输出。
  expect(summary.totalNetSavedTokens).toBe(300_000 + 500_000 - 175_000 * 2 + 854_000 - 1_060_000)
})

it('第三次压缩跨过原生重置时，只记当轮差额，跨天筛选保留此前的水位', () => {
  const asOf = 86_400_000 + 1010
  const { rows, savings } = extractSessionAccStats(headerOf('third'), [
    assistantEvent(1, { input: 400_000, tools: [{ id: 'a', name: 'compress_context' }] }),
    compressEvent(2, 1002, { tokensBefore: 400_000, tokensAfter: 100_000 }),
    assistantEvent(3, { input: 100_000 }),
    assistantEvent(4, { input: 300_000, tools: [{ id: 'b', name: 'compress_context' }] }),
    compressEvent(5, 1005, { tokensBefore: 300_000, tokensAfter: 100_000 }),
    assistantEvent(6, { input: 100_000 }),
    assistantEvent(7, { input: 350_000 }),
    assistantEvent(8, { input: 400_000, tools: [{ id: 'c', name: 'compress_context' }] }),
    compressEvent(9, 1009, { tokensBefore: 400_000, tokensAfter: 100_000, method: 'strong' }),
    assistantEvent(10, { input: 120_000 }),
    assistantEvent(11, { input: 130_000 }),
  ], undefined, { asOf })
  // 原生线重置后比实际线少 175K，第三次释放 300K 后每轮只省 125K。
  expect(rows[2]?.savedTokens).toBe(300_000)
  const recent = summarizeAccRows([], savings.filter(row => row.timestamp >= 1010))
  expect(recent.totalNetSavedTokens).toBe(250_000)
  expect(recent.totalExtraInput).toBe(0)
  expect(summarizeAccRows(rows, savings).totalNetSavedTokens).toBe(300_000 + 500_000 - 175_000 + 250_000 + 854_000 - 1_100_000)
})

it('仅调用状态工具且没有成功压缩时也计入整轮开销', () => {
  const { rows, savings } = extractSessionAccStats(headerOf('status'), [
    assistantEvent(1, { input: 800, output: 20, cacheRead: 100, tools: [{ id: 's', name: 'context_status' }] }),
  ])
  expect(rows).toHaveLength(0)
  expect(summarizeAccRows(rows, savings).totalNetSavedTokens).toBe(-920)
})

it('实际线紧接着做原生压缩时，不能把原生降幅再次算给 ACC', () => {
  const { savings } = extractSessionAccStats(headerOf('both'), [
    assistantEvent(1, { input: 400_000, tools: [{ id: 'c', name: 'compress_context' }] }),
    compressEvent(2, 1002, { tokensBefore: 400_000, tokensAfter: 300_000 }),
    {
      type: 'compaction/summary', seq: SessionSeq(3), time: 1003,
      data: { model: 'acc-mock', usage: { inputTokens: 300_000, outputTokens: 4_000 } },
    } as never,
    assistantEvent(4, { input: 175_000 }),
  ])
  expect(savings[0]?.promptDelta).toBe(400_000 - 175_000)
  expect(savings[0]?.netSavedTokens).toBe(225_000 - 400_000 - 304_000)
})

it('优先使用明确锚点，空锚点不借用旧请求，两者均扣除所有压缩尝试', () => {
  for (const anchorSeq of [SessionSeq(1), null]) {
    const { rows, savings } = extractSessionAccStats(headerOf('anchor'), [
      assistantEvent(1, { input: 900, tools: [{ id: 'a', name: 'compress_context' }] }),
      assistantEvent(2, { input: 800, tools: [{ id: 'b', name: 'compress_context' }] }),
      compressEvent(3, 1003, { decision: { turn: 1, step: 1, anchorSeq } }),
      assistantEvent(4, { input: 500 }),
    ])
    expect(rows[0]?.promptDropTokens).toBe(anchorSeq === null ? null : 400)
    expect(rows[0]?.extraInput).toBe(1700)
    expect(savings[0]?.extraInput).toBe(1700)
  }
})

it('缓存按输入量加权，连续压缩只计算一次首轮并保留跨天边界', () => {
  const { cache } = extractSessionAccStats(headerOf('cache'), [
    assistantEvent(1, { input: 100 }),
    assistantEvent(2, { input: 100, cacheRead: 900 }),
    compressEvent(3, 1003),
    compressEvent(4, 1004),
    assistantEvent(5, { input: 0 }),
    assistantEvent(6, { input: 100, cacheRead: 50, cacheWrite: 50 }),
    assistantEvent(7, { input: 100, cacheRead: 100 }),
    compressEvent(8, 1008),
    assistantEvent(9, { input: 300, cacheRead: 700 }),
  ], undefined, { asOf: 86_400_000 + 1006 })
  expect(summarizeCache(cache)).toEqual({
    overall: 1750 / 2500, steady: 1000 / 1200, first: 750 / 1200, averageInput: 200,
  })
  expect(summarizeCache(cache.filter(item => item.timestamp >= 1006))).toEqual({
    overall: 850 / 1400, steady: 0.5, first: 750 / 1200, averageInput: 200,
  })
  expect(summarizeCache([])).toEqual({ overall: null, steady: null, first: null, averageInput: null })
})

it('跨会话按输入量合并命中率，切换模型和原生重置后的首轮不参与稳态', () => {
  const a = extractSessionAccStats(headerOf('a'), [
    assistantEvent(1, { input: 10, cacheRead: 90, tools: [{ id: 's', name: 'context_status' }] }),
  ])
  const b = extractSessionAccStats(headerOf('b'), [
    assistantEvent(1, { input: 100, tools: [{ id: 's', name: 'context_status' }] }),
    assistantEvent(2, { input: 100, cacheRead: 100, model: 'other' }),
    { type: 'compaction/summary', seq: SessionSeq(3), time: 1003, data: {} } as never,
    assistantEvent(4, { input: 250, cacheRead: 50, model: 'other' }),
    assistantEvent(5, { input: 0, cacheRead: 300, model: 'other' }),
  ])
  expect(summarizeCache([...a.cache, ...b.cache])).toEqual({
    overall: 0.54, steady: 1, first: null, averageInput: null,
  })
})
