import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionSeq, type SessionEvent, type SessionHeader, type SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it, vi } from 'vitest'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import { ACC_COMPRESS_RECORD_TYPE, type AccCompressData } from '../src/projection.ts'
import { createPricingLookup, parseCloudPricing } from '../src/pricing.ts'
import { collectAccStats, extractSessionAccRows, extractSessionCacheStats, summarizeAccRows } from '../src/stats.ts'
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
  return {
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
  } as SessionEvent
}

interface AssistantOptions {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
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
        source: { kind: 'assistant', provider: 'acc-test', model: 'acc-mock' },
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

    const rows = extractSessionAccRows(header, events)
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
        avoidedTokens: 0,
        requestsAfter: 0,
        decisionAnchorSeq: null,
        decisionTurn: null,
        decisionStep: null,
        firstAfterSeq: null,
        firstAfterCacheHit: null,
        intervalWeightedCacheHit: null,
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
        netSavedTokens: 0,
        savedCost: null,
        capexCost: null,
        netSavedCost: null,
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
        avoidedTokens: 0,
        requestsAfter: 0,
        decisionAnchorSeq: null,
        decisionTurn: null,
        decisionStep: null,
        firstAfterSeq: null,
        firstAfterCacheHit: null,
        intervalWeightedCacheHit: null,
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
        netSavedTokens: 0,
        savedCost: null,
        capexCost: null,
        netSavedCost: null,
        supersedesCount: 1,
      },
    ])

    expect(summarizeAccRows(rows)).toEqual({
      totalCompressions: 2,
      strongCompressions: 1,
      forcedCompressions: 1,
      totalSavedTokens: 6_500,
      totalAvoidedTokens: 0,
      totalNetSavedTokens: 0,
      totalNetSavedCost: null,
      pricedCompressions: 0,
      totalCompressedBlocks: 4,
      averageSummaryTokens: 500,
      totalExtraInput: 0,
      totalExtraOutput: 0,
      totalExtraCacheRead: 0,
      totalExtraCacheWrite: 0,
      totalPageFaults: 0,
      averageRequestsAfter: 0,
    })
    expect(summarizeAccRows([])).toEqual({
      totalCompressions: 0,
      strongCompressions: 0,
      forcedCompressions: 0,
      totalSavedTokens: 0,
      totalAvoidedTokens: 0,
      totalNetSavedTokens: 0,
      totalNetSavedCost: null,
      pricedCompressions: 0,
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
    const [row] = extractSessionAccRows(header, events, createPricingLookup(table))
    expect(row).toMatchObject({
      model: 'acc-mock',
      savedTokens: 6_500,
      avoidedTokens: 19_500,
      requestsAfter: 3,
      promptDropTokens: 500,
      netSavedTokens: 480,
      prefixRetention: 1,
      pageFaults: 0,
      statusTokens: 120,
      hints: 2,
      extraInput: 900,
      extraOutput: 30,
      extraCacheRead: 2_600,
      extraCacheWrite: 0,
    })
    // savedCost = 500 * 3 * 0.2 / 1e6 = 0.0003
    // capex = 400 * (2 - 0.2)/1e6 + 10 * 8/1e6 + (200*2 + 10*8 + 800*0.2)/1e6 = 0.00072 + 0.00008 + 0.00064 = 0.00144
    expect(row?.savedCost).toBeCloseTo(0.0003, 8)
    expect(row?.capexCost).toBeCloseTo(0.00144, 8)
    expect(row?.netSavedCost).toBeCloseTo(-0.00114, 8)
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

    const [row] = extractSessionAccRows(header, events)
    expect(row).toMatchObject({
      avoidedTokens: 1_000,
      requestsAfter: 1,
      promptDropTokens: 500,
      netSavedTokens: 380,
      savedCost: null,
      capexCost: null,
      netSavedCost: null,
      statusTokens: 90,
      hints: 1,
      extraInput: 1_600,
      extraOutput: 30,
      extraCacheRead: 0,
      extraCacheWrite: 0,
    })
  })

  it('binds attribution to the same decision, cuts the interval at the next rewrite, and reports overall cache separately', () => {
    const header = headerOf('audit')
    const events: SessionEvent[] = [
      assistantEvent(1, { input: 1_000, output: 10, tools: [{ id: 'compress-old', name: 'compress_context' }] }),
      compressEvent(2, 2_000, { tokensBefore: 10_000, tokensAfter: 3_500 }),
      assistantEvent(3, { input: 1_000, output: 10, cacheRead: 1_000 }),
      compressEvent(4, 4_000, {
        tokensBefore: 2_000, tokensAfter: 1_000, summaryTokens: 100,
        decision: { turn: 2, step: 1, anchorSeq: SessionSeq(3) },
      }),
      assistantEvent(5, { input: 500, output: 10, cacheRead: 1_000 }),
    ]
    const rows = extractSessionAccRows(header, events)
    // 第一次记录不跨到第二次改写之后。
    expect(rows[0]).toMatchObject({ requestsAfter: 1 })
    // 显式锚点 assistant(3) 没有发出 compress_context，不得借用旧调用 assistant(1)。
    expect(rows[1]).toMatchObject({
      decisionAnchorSeq: 3,
      decisionTurn: 2,
      decisionStep: 1,
      firstAfterSeq: 5,
      firstAfterCacheHit: 0.5,
      intervalWeightedCacheHit: 1_000 / 1_500,
      promptDropTokens: null,
      extraInput: 0,
      extraOutput: 0,
      extraCacheRead: 0,
      requestsAfter: 1,
    })
    expect(extractSessionCacheStats(events)).toEqual({
      requests: 3,
      promptTokens: 4_500,
      inputTokens: 2_500,
      cacheReadTokens: 2_000,
      cacheWriteTokens: 0,
      outputTokens: 30,
      weightedHitRate: 2_000 / 4_500,
      meanRequestHitRate: (0 + 0.5 + 1_000 / 1_500) / 3,
      adjacentReuseRate: (1 + 0.5) / 2,
      adjacentPairs: 2,
      accBoundaryRequests: 2,
      accBoundaryUncachedInput: 1_500,
    })
  })

  it('treats an explicit decision.anchorSeq:null as unavailable instead of borrowing an older compress call', () => {
    const header = headerOf('explicit-null-anchor')
    const events: SessionEvent[] = [
      assistantEvent(1, {
        input: 3_000, output: 10,
        tools: [{ id: 'old-compress', name: 'compress_context' }],
      }),
      compressEvent(2, 2_000, { tokensBefore: 10_000, tokensAfter: 3_500 }),
      compressEvent(3, 3_000, {
        tokensBefore: 5_000, tokensAfter: 2_000, summaryTokens: 100,
        decision: { turn: 2, step: 1, anchorSeq: null },
      }),
      assistantEvent(4, { input: 1_000, output: 10, cacheRead: 500 }),
    ]
    const rows = extractSessionAccRows(header, events)
    expect(rows[1]).toMatchObject({
      seq: 3,
      decisionAnchorSeq: null,
      decisionTurn: 2,
      decisionStep: 1,
      firstAfterSeq: 4,
      firstAfterCacheHit: 500 / 3_000,
      intervalWeightedCacheHit: 500 / 1_500,
      promptDropTokens: null,
      extraInput: 0,
      extraOutput: 0,
      extraCacheRead: 0,
      extraCacheWrite: 0,
      requestsAfter: 1,
    })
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

    const [row] = extractSessionAccRows(header, events)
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

  it('caps counterfactual prompt at model contextWindow baseline and reconciles row totals', () => {
    const header = headerOf('cf-sawtooth')
    const events: SessionEvent[] = [
      {
        type: 'request/context',
        seq: SessionSeq(1),
        time: 100,
        data: { provider: 'acc-test', model: 'acc-mock', contextWindow: 100_000 },
      } as never,
      // 100K window: default headroom 65,536 leaves 34,464 < 80K; explicit policy in test or ratio=0.8:
    ]
    // Use 1_000_000 window -> 80% = 800K threshold, 16% + 15K = 175K retain target.
    events[0] = {
      type: 'request/context',
      seq: SessionSeq(1),
      time: 100,
      data: { provider: 'acc-test', model: 'acc-mock', contextWindow: 1_000_000 },
    } as never
    events.push(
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
    )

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
    const rows = extractSessionAccRows(header, events, createPricingLookup(table))
    expect(rows).toHaveLength(2)

    const summary = summarizeAccRows(rows)
    // Turn 12: cf=450K, p=100K (delta=350K)
    // Turn 20: cf=850K? Wait: turn 20 had p=500K before ACC #2 -> cf=450K + 400K = 850K >= 800K,
    // which ALREADY triggered counterfactual base reset at turn 20!
    // Check that exact sawtooth bound prevents unbounded 350K+400K=750K explosion:
    // After reset at turn 20 (cf: 850K -> 175K): turn 20 delta = 175K - 500K = -325K!
    // Turn 22 (after ACC #2 +400K): cf = 175K + (100K - 500K) + 400K = 175K, p = 100K => delta = +75K
    // Turn 23 (growth +200K): cf = 375K, p = 300K => delta = +75K
    // Total counterfactual prompt delta = 350K - 325K + 4K(base summary) + 75K + 75K = 179K tokens
    // Compare vs naive unbounded: 350K * 4 + 400K * 2 = 2,200K tokens!
    const rowSumNet = rows.reduce((sum, row) => sum + row.netSavedTokens, 0)
    expect(summary.totalNetSavedTokens).toBe(rowSumNet)
    expect(summary.totalNetSavedTokens).toBe(179_000 - 200) // minus two compress_context outputs (100 each)
    // Base compaction saved cost was credited and attributed cleanly across rows:
    expect(summary.totalNetSavedCost).toBeCloseTo(rows.reduce((sum, row) => sum + (row.netSavedCost ?? 0), 0), 10)
    // Counterfactual savedCost includes avoided base compaction (850K*0.2 + 4K*8 + 160K*(2-0.2))/1e6 = 0.49
    expect(rows[0]!.savedCost).toBeGreaterThan(0.4)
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

    const [row] = extractSessionAccRows(header, events)
    expect(row?.netSavedTokens).toBe(400_000 - 325_000 + BASELINE_SUMMARY_OUTPUT_TOKENS - 50)
  })

  it('prices cross-tier context savings without double-counting the rebuild turn and isolates unmeasured rows', () => {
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
      // Unmeasured row right at the end (no prompt after it): must remain cost null without polluting row 0.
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

    const rows = extractSessionAccRows(header, events, createPricingLookup(tieredTable))
    expect(rows).toHaveLength(2)
    // Turn 4 (rebuild): cf=250K * 0.4 - 100K * 0.2 = 0.08 + output diff 100*(8-4)/1e6 = 0.0004 (no double-counted input diff)
    // Turn 5: cf=250K * 0.4 - 100K * 0.2 = 0.08 + input diff 2K*(4-2)/1e6=0.004 + output diff 500*(8-4)/1e6=0.002 = 0.086
    // Turn 6 (before c2): same cf=250K vs 100K => 0.08 + input 1K*2/1e6=0.002 + output 20*4/1e6=0.00008 = 0.08208
    expect(rows[0]!.savedCost).toBeCloseTo(0.0804 + 0.086 + 0.08208, 8)
    expect(rows[1]!.savedCost).toBeNull()
    expect(rows[1]!.capexCost).toBeNull()
    expect(rows[1]!.netSavedCost).toBeNull()
  })

  it('decays earlier cycle weights across counterfactual resets so later compressions carry later cycles', () => {
    const header = headerOf('multi-cycle')
    const events: SessionEvent[] = [
      {
        type: 'request/context',
        seq: SessionSeq(1),
        time: 100,
        data: { provider: 'acc-test', model: 'acc-mock', contextWindow: 1_000_000 },
      } as never,
      // Cycle 0: ACC #1 drops 600K -> 150K (drop=450K), then grows +450K to 600K -> cf=1,050K >= 800K -> Reset #1 to 175K.
      assistantEvent(10, { input: 600_000, output: 10, tools: [{ id: 'c1', name: 'compress_context' }] }),
      compressEvent(11, 200, { tokensBefore: 600_000, tokensAfter: 150_000 }),
      assistantEvent(12, { input: 150_000 }), // cf=600K, delta=450K
      assistantEvent(13, { input: 600_000, output: 10, tools: [{ id: 'c2', name: 'compress_context' }] }), // cf=1,050K >= 800K -> Reset #1! cf -> 175K, ACC #1 weight decays by 175/1050 = 1/6
      // Cycle 1: ACC #2 drops 600K -> 150K (drop=450K) -> cf = 175K + (-450K) + 450K = 175K, then grows +700K to 850K
      compressEvent(14, 300, { tokensBefore: 600_000, tokensAfter: 150_000 }),
      assistantEvent(15, { input: 150_000 }), // cf=175K, delta=25K; ACC #2 enters with weight 450K vs decayed ACC #1 (75K) -> 6:1 share!
      assistantEvent(16, { input: 550_000 }), // cf=575K, delta=25K
    ]
    const rows = extractSessionAccRows(header, events)
    expect(rows).toHaveLength(2)
    // Post-reset turns (25K + 25K = 50K) allocate 6/7 (~42,857) to ACC #2 and only 1/7 (~7,143) to ACC #1.
    expect(rows[1]!.netSavedTokens).toBeGreaterThan(40_000)
    expect(rows[0]!.netSavedTokens + rows[1]!.netSavedTokens).toBe(
      450_000 + (175_000 - 600_000 + BASELINE_SUMMARY_OUTPUT_TOKENS) + 25_000 + 25_000 - 20,
    )
  })

  it('reads mounted BasicCompactionEngine policy in collectAccStats', async () => {
    const ctx = new Context()
    const engine = Object.assign(Object.create(BasicCompactionEngine.prototype), {
      config: { thresholdRatio: 0.5, retainRatio: 0.2, retainTokens: undefined, headroomTokens: 0 },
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

    const { rows } = await collectAccStats(ctx)
    expect(rows).toHaveLength(1)
    // Turn 4: 40K - 10K = 30K; Turn 5: cf=55K >= 50K resets to 21.5K -> delta = 21.5K - 25K = -3.5K (+4K base summary = +0.5K)
    expect(rows[0]!.netSavedTokens).toBe(30_000 - 3_500 + BASELINE_SUMMARY_OUTPUT_TOKENS - 10)
  })
})
