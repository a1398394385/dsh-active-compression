import { describe, expect, it, vi } from 'vitest'
import { toolPairingBalancedAfter } from '@deepseek-ai/dsh-compaction'
import { createToolResultMessage, createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { z } from 'zod'
import {
  ARCHIVE_MIN_CHARS,
  extractArchiveBrief,
  formatArchiveIndexLine,
  formatArchiveStub,
  renderArchiveSection,
  type AccArchiveEntry,
} from '../src/archive.ts'
import { offloadPendingIngressResults } from '../src/ingress.ts'
import { liveConfigReader, paramsFor, plainConfig, resolveConfig, type Config, type ResolvedConfig } from '../src/config.ts'
import { AccCompactionError } from '../src/error.ts'
import { renderStatus, renderStatusHeader } from '../src/hint.ts'
import { pricing } from '../src/measure.ts'
import { ACC_MANIFEST_RENDER_BUDGET_MIN, computeRoundPlan, computeSummaryBudget } from '../src/plan.ts'
import { createPricingLookup, parseCloudPricing, type PricingLookup } from '../src/pricing.ts'
import { ACC_COMPRESS_RECORD_TYPE, accCompressDataSchema } from '../src/projection.ts'
import {
  compressContext,
  decideNotices,
  freshManifest,
  planNotices,
  recordCompletedStep,
  runtimeOf,
  statusFields,
  statusText,
  takeSnapshot,
  type AccRuntime,
  type AccSnapshot,
} from '../src/runtime.ts'
import { CHECKPOINT_PREAMBLE, STUB_RESULT_TEXT, blockId, planWrites } from '../src/surface-writes.ts'
import { ROUTE, bulk, createSession, foldOf, writeSystem, writeTurn } from './support.ts'

interface Fixture {
  session: Session
  fold: AccFoldState
  runtime: AccRuntime
  snapshot: AccSnapshot
  config: ResolvedConfig
}

/** 压缩工具返回的 JSON 结果；只列出断言用到的字段。 */
const compressResult = z.object({
  ok: z.boolean(),
  method: z.string(),
  forced: z.boolean().optional(),
  compressed: z.object({ blocks: z.number(), tokens: z.number() }),
  kept: z.object({ blocks: z.number(), tokens: z.number() }),
  tier: z.string(),
  countedAsSuccess: z.boolean(),
  projectedTokensAfter: z.number(),
  warning: z.string().optional(),
}).loose()

/** 四个 turn：前三个各带一条大输入与回复，第四个是受保护的当前 turn。 */
/** 用例按 token 写预算，配置层按千 token 存储。 */
function budget(config: Config): Config {
  const toK = (value: number | undefined): number | undefined => value === undefined ? undefined : value / 1000
  return {
    ...config,
    target: toK(config.target),
    minCompress: toK(config.minCompress),
    summaryBudgetMax: toK(config.summaryBudgetMax),
    tailTokens: toK(config.tailTokens),
  }
}

/** 测试按 token 写预算，因此每个 token 字段都显式用千 token 单位。 */
const FIXED_UNITS: Partial<Config> = {
  l1Unit: 'fixed',
  l2Unit: 'fixed',
  l3Unit: 'fixed',
  targetUnit: 'fixed',
  minCompressUnit: 'fixed',
  summaryBudgetMaxUnit: 'fixed',
  tailTokensUnit: 'fixed',
}

function fixture(config: Config = {}, forced = false): Fixture {
  const resolved = resolveConfig(budget(Object.assign({
    l1: 200,
    l2: 400,
    l3: 600,
    ...FIXED_UNITS,
    minCompress: 50,
    tailTurns: 1,
    tailTokens: 20,
    tailUserMessages: 0,
  }, config)))
  const session = createSession('runtime')
  writeSystem(session)
  writeTurn(session, 1, { prompt: bulk('a', 300), text: bulk('A', 300) })
  writeTurn(session, 2, { prompt: bulk('b', 300), text: bulk('B', 300) })
  writeTurn(session, 3, { prompt: bulk('c', 300), text: bulk('C', 300) })
  writeTurn(session, 4, { prompt: 'current turn' })
  const fold = foldOf(session)
  const runtime = runtimeOf(session)
  const snapshot = atTotal(takeSnapshot(session, fold, resolved, null, ROUTE, forced), 2_000)
  return { session, fold, runtime, snapshot, config: resolved }
}

/** 三十轮对话、上百个候选块：1024 的预算也放不全，用来看预算边界。 */
function crowded(budget = ACC_MANIFEST_RENDER_BUDGET_MIN, forced = false): { snapshot: AccSnapshot; runtime: AccRuntime } {
  const session = createSession('crowded')
  writeSystem(session)
  for (let turn = 1; turn <= 30; turn += 1) {
    writeTurn(session, turn, { prompt: bulk('p', 100), text: bulk('r', 100) })
  }
  return {
    snapshot: takeSnapshot(session, foldOf(session), resolveConfig({ manifestRenderBudget: budget }), null, ROUTE, forced),
    runtime: runtimeOf(session),
  }
}

/** 把快照的总量换成指定值，档位随之重算；保险线默认不存在。 */
function atTotal(base: AccSnapshot, total: number, incomingTokens = 0): AccSnapshot {
  const candidateTokens = base.view.candidates.reduce((sum, block) => sum + block.tokens, 0)
  return {
    ...base,
    total,
    usageTokens: total + Math.max(0, incomingTokens),
    plan: computeRoundPlan(total, base.params),
    projected: Math.max(0, total - candidateTokens + computeSummaryBudget(candidateTokens, 0, base.params)),
  }
}

function armed(snapshot: AccSnapshot, runtime: AccRuntime): void {
  runtime.manifest = freshManifest(snapshot)
}

function failure(code: string): Record<string, string> {
  return { name: 'AccCompactionError', code }
}

const p = paramsFor(resolveConfig({}), undefined)
/** 候选块短号，按清单顺序（token 相同时短号升序）。 */
const LISTED = ['b1', 'b4', 'b7', 'b3', 'b6']
/** 一条 1200 字符的输入约 308 token；回复里的 text 块不带角色框架，约 304 token。 */
const PROMPT_TOKENS = 308
const TEXT_TOKENS = 304
/** 保留 b1 时被压的四块合计。 */
const FOLDED_TOKENS = 2 * PROMPT_TOKENS + 2 * TEXT_TOKENS

describe('liveConfigReader', () => {
  it('unwraps volatile getters on every read without re-initializing', () => {
    let l1 = 10_000
    let mode: 'independent' | 'with-tools' = 'independent'
    const raw: Config = { l1Unit: 'fixed' }
    Reflect.set(raw, 'l1', { get: () => l1 })
    Reflect.set(raw, 'thinkingMode', { get: () => mode })

    expect(plainConfig(raw)).toEqual({ l1Unit: 'fixed', l1: 10_000, thinkingMode: 'independent' })
    const read = liveConfigReader(raw)
    expect(read().lines.l1).toBe(10_000)
    expect(read().thinkingMode).toBe('independent')

    l1 = 250
    mode = 'with-tools'
    expect(read().lines.l1).toBe(250)
    expect(read().thinkingMode).toBe('with-tools')
  })
})

describe('runtimeOf', () => {
  it('keeps one volatile runtime per session', () => {
    const first = createSession('one')
    const second = createSession('two')
    expect(runtimeOf(first)).toBe(runtimeOf(first))
    expect(runtimeOf(second)).not.toBe(runtimeOf(first))
    expect(runtimeOf(second)).toEqual({
      manifest: null,
      anchor: null,
      completedSteps: 0,
      countedAssistantSteps: new Set(),
      lastPreStepKey: null,
      initialized: false,
      lastReadingU: 0,
      lastBudget: null,
      lastProvider: undefined,
      lastModel: undefined,
      recentU: [],
      pendingPostCompressRefresh: null,
      pendingNativeReset: false,
      inL2Cycle: false,
      l2FirstAwakened: false,
      lastCorrectionStep: null,
      lastNoticeStep: null,
      lastSuccessStep: null,
      opportunityBaselineA: null,
      lastHighRiskStep: null,
      lastStatusQueryStep: null,
      ultimatumShown: false,
      forced: false,
      failures: 0,
      fallback: false,
      fallbackSteps: 0,
      overflowed: false,
      lastStatusTokens: null,
      hintCount: 0,
      compressedThisStep: false,
      reported: false,
    })
  })
})

describe('takeSnapshot', () => {
  it('summarises the view, the plan, the manifest, and the projected total', () => {
    const { snapshot } = fixture()
    const candidateTokens = snapshot.view.candidates.reduce((sum, block) => sum + block.tokens, 0)
    expect(candidateTokens).toBe(3 * PROMPT_TOKENS + 2 * TEXT_TOKENS)
    expect(snapshot.plan).toEqual({ tier: 'none', method: 'normal', pendingStrong: false })
    expect(snapshot.manifest.numbers.map(number => `b${number}`)).toEqual(LISTED)
    expect(snapshot.projected).toBe(snapshot.total - candidateTokens + computeSummaryBudget(candidateTokens, 0, snapshot.params))
    expect(statusFields(snapshot)).toEqual({
      tier: 'none',
      method: 'normal',
      pendingStrong: false,
      zoneTokens: 0,
      activeTokens: candidateTokens + snapshot.view.protectedBlocks.reduce((sum, block) => sum + block.tokens, 0),
      projectedTokens: snapshot.projected,
      activeBlocks: snapshot.view.blocks.length,
      exemptBlocks: snapshot.manifest.exempt,
      manifestText: snapshot.manifest.text,
      breakevenTurns: null,
    })
  })

  it('clamps a tiny configured render budget to the hard floor', () => {
    const tight = fixture({ manifestRenderBudget: 1 })
    expect(tight.config.manifestRenderBudget).toBe(ACC_MANIFEST_RENDER_BUDGET_MIN)
    expect(tight.snapshot.params.manifestRenderBudget).toBe(ACC_MANIFEST_RENDER_BUDGET_MIN)
    // 1024 足以放下头部与 fixture 的 5 行候选，不再出现“预算一低清单就全空”。
    expect(tight.snapshot.manifest.numbers.map(number => `b${number}`)).toEqual(LISTED)
    expect(tight.snapshot.manifest.exempt).toBe(0)
    const roomy = fixture({ manifestRenderBudget: 8_000 })
    expect(roomy.snapshot.manifest.numbers.map(number => `b${number}`)).toEqual(LISTED)
    expect(roomy.snapshot.manifest.exempt).toBe(0)
  })

  it('charges the status header to the manifest budget and shows the exempt count', () => {
    const { snapshot, runtime } = crowded()
    const fields = statusFields(snapshot)
    const headerTokens = pricing.text(renderStatusHeader({
      ...fields,
      manifestText: '',
      exemptBlocks: snapshot.view.candidates.length,
    }, snapshot.params))
    expect(snapshot.manifest.exempt).toBeGreaterThan(0)
    expect(snapshot.manifest.numbers.length).toBeGreaterThan(0)
    expect(statusText(snapshot, runtime, false)).toContain(`exemptBlocks=${snapshot.manifest.exempt}`)
    expect(pricing.text(statusText(snapshot, runtime, false))).toBeLessThanOrEqual(snapshot.params.manifestRenderBudget)
    // 清单文本只拿到预算扣掉头部后的那部分。
    expect(pricing.text(snapshot.manifest.text)).toBeLessThanOrEqual(snapshot.params.manifestRenderBudget - headerTokens)
  })

  it('prices the manifest against the actual forced-render header in a forced round', () => {
    const normal = crowded().snapshot
    const forced = crowded(ACC_MANIFEST_RENDER_BUDGET_MIN, true).snapshot
    // 同一预算下强制轮头部更贵：普通轮留下的清单不能原样复用到强制渲染。
    expect(forced.manifest.numbers.length).toBeLessThan(normal.manifest.numbers.length)
    expect(forced.manifest.numbers.length).toBeGreaterThan(0)
    expect(pricing.text(renderStatus(statusFields(normal), normal.params, false))).toBeLessThanOrEqual(normal.params.manifestRenderBudget)
    expect(pricing.text(renderStatus(statusFields(forced), forced.params, true))).toBeLessThanOrEqual(forced.params.manifestRenderBudget)
  })

  it('refuses a session whose compression writes are incomplete', () => {
    const session = createSession('broken')
    const stray: UserMessage = createUserMessage({
      content: [{ type: 'text', text: 'stray summary' }],
      source: { kind: 'acc-summary', depth: 1, method: 'normal' },
    })
    session.append('user/message', stray, { surfaceOp: 'append' })
    expect(() => takeSnapshot(session, foldOf(session), resolveConfig({}), null, ROUTE)).toThrow(/incomplete compression write group/)
    expect(() => takeSnapshot(session, foldOf(session), resolveConfig({}), null, ROUTE)).toThrow(expect.objectContaining(failure('ACC_DEGRADED')))
  })

  it('computes pricing-driven breakeven into snapshot and status header with no cold-cache or priceCliff (A15/A16)', () => {
    const table = parseCloudPricing({
      version: 1,
      updatedAt: 1,
      currency: 'RMB',
      models: [{
        modelId: 'acc-mock',
        inputCostPerMillion: 1,
        outputCostPerMillion: 4,
        cacheReadCostPerMillion: 0.02,
        cacheCreationCostPerMillion: 1,
        contextTiers: [
          { threshold: 128_000, inputCostPerMillion: 2, outputCostPerMillion: 8, cacheReadCostPerMillion: 0.04, cacheCreationCostPerMillion: 2 },
        ],
      }],
    })!
    const lookup: PricingLookup = createPricingLookup(table)
    const { session, fold, config, runtime } = fixture({ l1: 1, l2: 400, l3: 600 })
    const nowMs = Date.UTC(2026, 11, 17, 12, 0)

    const anchor = { ...ROUTE, seq: 1, promptTokens: 115_000, local: takeSnapshot(session, fold, config, null, ROUTE).total }
    const nearTier = takeSnapshot(session, fold, config, anchor, ROUTE, false, {
      pricingLookup: lookup,
      nowMs,
    })
    const laterTime = takeSnapshot(session, fold, config, anchor, ROUTE, false, {
      pricingLookup: lookup,
      nowMs: nowMs + 120 * 60_000,
    })
    expect(nearTier.economics.breakevenTurns).not.toBeNull()
    expect(laterTime.economics.breakevenTurns).toBe(nearTier.economics.breakevenTurns)
    const status = statusText(nearTier, runtime, false)
    expect(status).toContain(`breakeven=${nearTier.economics.breakevenTurns}t`)
    expect(status).not.toContain('priceCliff=')
    expect(status).not.toContain('(cold-cache)')
  })

  it('aligns breakeven with listed manifest blocks, exact suffix semantics, explicit zero cacheWrite, and tight budget convergence', () => {
    // 1. 显式 cacheWritePerMillion: 0 -> kRebuild = 0；验证工具调用方整条移除与保留转残桩的后缀精确计算。
    const zeroWriteTable = parseCloudPricing({
      version: 1,
      updatedAt: 1,
      currency: 'RMB',
      models: [{
        modelId: 'acc-mock',
        inputCostPerMillion: 10,
        outputCostPerMillion: 4,
        cacheReadCostPerMillion: 1,
        cacheCreationCostPerMillion: 0,
      }],
    })!
    const writeHighTable = parseCloudPricing({
      version: 1,
      updatedAt: 1,
      currency: 'RMB',
      models: [{
        modelId: 'acc-mock',
        inputCostPerMillion: 10,
        outputCostPerMillion: 4,
        cacheReadCostPerMillion: 1,
        cacheCreationCostPerMillion: 11,
      }],
    })!
    const zeroLookup = createPricingLookup(zeroWriteTable)
    const highLookup = createPricingLookup(writeHighTable)

    const session = createSession('suffix-exact')
    writeSystem(session)
    // turn 1: 工具调用方全套都在候选里（整条移除 -> 0 后缀残留）。
    writeTurn(session, 1, { prompt: bulk('u1 ', 200), tools: [['bash', bulk('r1 ', 200)]] })
    // turn 2: assistant 带 text（200 tok）+ tool-call；假设因预算紧，只有部分候选入围，验证计算仅看入围块。
    writeTurn(session, 2, { prompt: bulk('u2 ', 200), text: bulk('t2 ', 200) })
    // turn 3: 受保护尾部。
    writeTurn(session, 3, { prompt: 'tail user', text: 'tail reply' })

    const resolved = resolveConfig(budget({
      ...FIXED_UNITS,
      l1: 1,
      l2: 400,
      l3: 600,
      tailTurns: 1,
      tailTokens: 0,
      tailUserMessages: 1,
      summaryBudgetMax: 1_000,
    }))
    const fold = foldOf(session)
    const nowMs = Date.UTC(2026, 11, 17, 12, 0)
    const baseAnchor = { ...ROUTE, seq: 1, promptTokens: 5_000, local: takeSnapshot(session, fold, resolved, null, ROUTE).total }

    // 显式 cacheWrite=0 时，kRebuild = 0 -> fixedCost = total(5000) + kOut(4) * summaryOutput
    const zeroSnap = takeSnapshot(session, fold, resolved, baseAnchor, ROUTE, false, {
      pricingLookup: zeroLookup,
      nowMs,
    })
    // 与相同条件但 cacheWrite=11（kRebuild=10）对比：turn 3 尾部留在 suffixTokens，导致 highSnap 回本步数显著大于 zeroSnap。
    const highSnap = takeSnapshot(session, fold, resolved, baseAnchor, ROUTE, false, {
      pricingLookup: highLookup,
      nowMs,
    })
    const listedTokens = zeroSnap.manifest.numbers.reduce(
      (sum, num) => sum + (zeroSnap.view.candidates.find(b => b.number === num)?.tokens ?? 0),
      0,
    )
    const summaryOut = Math.min(
      computeSummaryBudget(listedTokens, 0, zeroSnap.params),
      Math.max(400, Math.round(listedTokens * 0.12)),
    )
    const wrapperTokens = pricing.message(createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="1" method="normal" blocks="${zeroSnap.manifest.numbers.length}" tokens="${listedTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 1, method: 'normal' },
    }))
    const reclaimedTokens = zeroSnap.view.entries
      .slice(1, 6)
      .reduce((sum, entry) => sum + entry.tokens, 0)
    const netSavings = reclaimedTokens - (summaryOut + wrapperTokens)
    const exactTailEntryTokens = zeroSnap.view.entries
      .filter((_, idx) => zeroSnap.view.protectedIndices.has(idx))
      .reduce((sum, entry) => sum + entry.tokens, 0)
    expect(exactTailEntryTokens).toBeGreaterThan(0)
    expect(zeroSnap.netSavingsTokens).toBe(netSavings)
    expect(zeroSnap.economics.breakevenTurns).toBe(Math.max(1, Math.ceil((5_000 + 4 * summaryOut) / netSavings)))
    expect(highSnap.economics.breakevenTurns).toBe(
      Math.max(1, Math.ceil((5_000 + 4 * summaryOut + 10 * exactTailEntryTokens) / netSavings)),
    )

    // 2. 临界紧预算下保守预留令清单不震荡，且最终头部 + 清单长度 <= manifestRenderBudget。
    const crowdedSession = createSession('tight-convergence')
    writeSystem(crowdedSession)
    for (let t = 1; t <= 30; t += 1) writeTurn(crowdedSession, t, { prompt: bulk('p', 60), text: bulk('r', 60) })
    const crowdedFold = foldOf(crowdedSession)
    const tightResolved = resolveConfig(budget({
      ...FIXED_UNITS,
      l1: 1,
      l2: 400,
      l3: 600,
      tailTurns: 1,
      tailTokens: 0,
      tailUserMessages: 0,
      manifestRenderBudget: ACC_MANIFEST_RENDER_BUDGET_MIN,
    }))
    const baseCrowded = takeSnapshot(crowdedSession, crowdedFold, tightResolved, null, ROUTE)
    const crowdedAnchor = { ...ROUTE, seq: 1, promptTokens: 10_000, local: baseCrowded.total }
    const tightEcon = takeSnapshot(crowdedSession, crowdedFold, tightResolved, crowdedAnchor, ROUTE, false, {
      pricingLookup: highLookup,
      nowMs,
    })
    expect(tightEcon.manifest.numbers).toEqual(baseCrowded.manifest.numbers)
    expect(pricing.text(renderStatus(statusFields(tightEcon), tightEcon.params, false))).toBeLessThanOrEqual(
      tightEcon.params.manifestRenderBudget,
    )

    // 3. 部分保留调用方（reasoning 入围被压、小 text 豁免留存）导致 tool 结果转残桩时，
    //    只释放 reasoning + (toolEntry - stubText)，绝不把保留的 tool-call 算作节省。
    const stubSession = createSession('stub-suffix')
    writeSystem(stubSession)
    writeTurn(stubSession, 1, {
      prompt: bulk('u1 ', 40),
      reasoning: bulk('mid_reason ', 300),
      text: bulk('keep_small ', 50),
      tools: [['read', bulk('big_tool ', 400)]],
    })
    for (let t = 2; t <= 20; t += 1) writeTurn(stubSession, t, { prompt: bulk('filler ', 90), text: bulk('reply ', 90) })
    writeTurn(stubSession, 21, { prompt: 'tail' })
    const stubResolved = resolveConfig(budget({
      ...FIXED_UNITS,
      l1: 1,
      l2: 400,
      l3: 600,
      tailTurns: 1,
      tailTokens: 0,
      tailUserMessages: 0,
      summaryBudgetMax: 1_000,
      manifestRenderBudget: ACC_MANIFEST_RENDER_BUDGET_MIN,
    }))
    const stubFold = foldOf(stubSession)
    const stubAnchor = { ...ROUTE, seq: 1, promptTokens: 8_000, local: takeSnapshot(stubSession, stubFold, stubResolved, null, ROUTE).total }
    const stubSnap = takeSnapshot(stubSession, stubFold, stubResolved, stubAnchor, ROUTE, false, {
      pricingLookup: highLookup,
      nowMs,
    })
    const stubListedSet = new Set(stubSnap.manifest.numbers)
    const turn1Assistant = stubSnap.view.entries[2]!
    const turn1Tool = stubSnap.view.entries[3]!
    const reasonBlock = turn1Assistant.blocks.find(b => b.ref.part === 'reasoning')!
    const textBlock = turn1Assistant.blocks.find(b => b.ref.part === 'text')!
    const toolBlock = turn1Tool.blocks[0]!
    expect(stubListedSet.has(reasonBlock.number)).toBe(true)
    expect(stubListedSet.has(toolBlock.number)).toBe(true)
    expect(stubListedSet.has(textBlock.number)).toBe(false)
    // toolBlock.tokens 包含调用方里的 tool-call，必须大于 turn1Tool.tokens，因此净节省绝不能用 toolBlock.tokens。
    expect(toolBlock.tokens).toBeGreaterThan(turn1Tool.tokens)

    const stubTextTokens = pricing.message(createToolResultMessage({
      callId: brandString<ToolCallId>('stub-check'),
      content: [{ type: 'text', text: STUB_RESULT_TEXT }],
      isError: false,
    }))
    let expectedStubSuffix = (turn1Assistant.tokens - reasonBlock.tokens) + stubTextTokens
    let expectedStubReclaimed = reasonBlock.tokens + Math.max(0, turn1Tool.tokens - stubTextTokens)
    for (let i = 4; i < stubSnap.view.entries.length; i += 1) {
      const entry = stubSnap.view.entries[i]!
      const dropped = entry.blocks.filter(b => stubListedSet.has(b.number)).reduce((s, b) => s + b.tokens, 0)
      expectedStubSuffix += Math.max(0, entry.tokens - dropped)
      if (dropped > 0) expectedStubReclaimed += entry.tokens
    }
    const stubListedTokens = stubSnap.view.candidates
      .filter(b => stubListedSet.has(b.number))
      .reduce((s, b) => s + b.tokens, 0)
    const stubSummaryOut = Math.min(
      computeSummaryBudget(stubListedTokens, 0, stubSnap.params),
      Math.max(400, Math.round(stubListedTokens * 0.12)),
    )
    const stubWrapperTokens = pricing.message(createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="1" method="normal" blocks="${stubSnap.manifest.numbers.length}" tokens="${stubListedTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 1, method: 'normal' },
    }))
    const expectedStubNet = Math.max(0, expectedStubReclaimed - (stubSummaryOut + stubWrapperTokens))
    expect(stubSnap.netSavingsTokens).toBe(expectedStubNet)
    expect(stubSnap.economics.breakevenTurns).toBe(
      Math.max(1, Math.ceil((8_000 + 4 * stubSummaryOut + 10 * expectedStubSuffix) / expectedStubNet)),
    )

    // 4. 纯强压重置（manifest.numbers 为空、仅合并旧摘要）计算净节省并放行预警通知。
    const strongSession = createSession('strong-zone-econ')
    writeSystem(strongSession)
    writeTurn(strongSession, 1, { prompt: bulk('old ', 2_000), text: bulk('rep ', 2_000) })
    writeTurn(strongSession, 2, { prompt: 'tail' })
    const strongFold = foldOf(strongSession)
    const strongConfig = resolveConfig(budget({
      ...FIXED_UNITS,
      l1: 1,
      l2: 400,
      l3: 600,
      tailTurns: 1,
      tailTokens: 0,
      tailUserMessages: 0,
      zoneLimitRatio: 1,
      zoneLimitUnit: 'fixed',
      summaryBudgetMax: 10_000,
    }))
    const strongRt = runtimeOf(strongSession)
    const preSnap = takeSnapshot(strongSession, strongFold, strongConfig, null, ROUTE)
    armed(preSnap, strongRt)
    compressContext(strongSession, strongFold, preSnap, strongRt, [], bulk('ZONE_BIG ', 1_200), false)
    const afterStrongFold = foldOf(strongSession)
    const strongAnchor = { ...ROUTE, seq: 1, promptTokens: 4_000, local: takeSnapshot(strongSession, afterStrongFold, strongConfig, null, ROUTE).total }
    const strongSnap = takeSnapshot(strongSession, afterStrongFold, strongConfig, strongAnchor, ROUTE, false, {
      pricingLookup: highLookup,
      nowMs,
    })
    expect(strongSnap.plan.method).toBe('strong')
    expect(strongSnap.manifest.numbers).toEqual([])
    const zoneTokens = strongSnap.view.zoneTokens
    const strongSummaryOut = Math.min(
      computeSummaryBudget(0, zoneTokens, strongSnap.params),
      Math.max(400, Math.round(zoneTokens * 0.12)),
    )
    const strongWrapperTokens = pricing.message(createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="2" method="strong" blocks="0" tokens="${zoneTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 2, method: 'strong' },
    }))
    const strongNetSavings = Math.max(0, zoneTokens - (strongSummaryOut + strongWrapperTokens))
    const tailOnlyTokens = strongSnap.view.entries
      .slice(strongSnap.view.zoneEdge + 1)
      .reduce((s, e) => s + e.tokens, 0)
    expect(strongSnap.netSavingsTokens).toBe(strongNetSavings)
    expect(strongSnap.economics.breakevenTurns).toBe(
      Math.max(1, Math.ceil((4_000 + 4 * strongSummaryOut + 10 * tailOnlyTokens) / strongNetSavings)),
    )
    expect(strongSnap.compressible).toBe(true)
    expect(strongSnap.opportunityTokens).toBe(zoneTokens)
  })

  it('includes archive tombstones and <acc-archives> overhead when losslessToolArchive is enabled', () => {
    const table = parseCloudPricing({
      version: 1,
      updatedAt: 1,
      currency: 'RMB',
      models: [{
        modelId: 'acc-mock',
        inputCostPerMillion: 10,
        outputCostPerMillion: 4,
        cacheReadCostPerMillion: 1,
        cacheCreationCostPerMillion: 11,
        contextTiers: [
          { threshold: 10_000, inputCostPerMillion: 20, outputCostPerMillion: 8, cacheReadCostPerMillion: 2, cacheCreationCostPerMillion: 22 },
        ],
      }],
    })!
    const lookup = createPricingLookup(table)
    const nowMs = Date.UTC(2026, 11, 17, 12, 0)

    // 构造两个大工具结果（>= 512 字符）：turn 1 的 bash 整条移除并进 <acc-archives>，
    // turn 2 的 grep 因小 text 块被豁免而转归档墓碑。
    const archSession = createSession('archive-econ')
    writeSystem(archSession)
    const bashOut = bulk('bash_err ', 260) // 1040 chars >= 512
    const grepOut = bulk('grep_hit ', 320) // 1280 chars >= 512
    writeTurn(archSession, 1, {
      prompt: bulk('u1 ', 200),
      tools: [['bash', bashOut, JSON.stringify({ command: 'pnpm test' })]],
    })
    writeTurn(archSession, 2, {
      prompt: bulk('u2 ', 200),
      text: bulk('keep_small ', 50),
      tools: [['grep', grepOut, JSON.stringify({ pattern: 'needle' })]],
    })
    for (let t = 3; t <= 22; t += 1) writeTurn(archSession, t, { prompt: bulk('fill ', 90), text: bulk('rep ', 90) })
    writeTurn(archSession, 23, { prompt: 'tail' })

    const baseCfg = budget({
      ...FIXED_UNITS,
      l1: 1,
      l2: 400,
      l3: 600,
      tailTurns: 1,
      tailTokens: 0,
      tailUserMessages: 0,
      summaryBudgetMax: 2_000,
      manifestRenderBudget: ACC_MANIFEST_RENDER_BUDGET_MIN,
    })
    const offResolved = resolveConfig({ ...baseCfg, losslessToolArchive: false })
    const onResolved = resolveConfig({ ...baseCfg, losslessToolArchive: true })
    const archFold = foldOf(archSession)
    const anchor = { ...ROUTE, seq: 1, promptTokens: 9_000, local: takeSnapshot(archSession, archFold, onResolved, null, ROUTE).total }

    const offSnap = takeSnapshot(archSession, archFold, offResolved, anchor, ROUTE, false, {
      pricingLookup: lookup,
      nowMs,
    })
    const onSnap = takeSnapshot(archSession, archFold, onResolved, anchor, ROUTE, false, {
      pricingLookup: lookup,
      nowMs,
    })

    // 确认 turn 1 bash 整条移除、turn 2 grep 转残桩（其 text 块未入清单）。
    const onListed = new Set(onSnap.manifest.numbers)
    const turn2Assistant = onSnap.view.entries[5]!
    const turn2Text = turn2Assistant.blocks.find(b => b.ref.part === 'text')!
    const turn2Tool = onSnap.view.entries[6]!
    const turn1Tool = onSnap.view.entries[3]!
    expect(onListed.has(turn2Text.number)).toBe(false)
    expect(onListed.has(turn2Tool.blocks[0]!.number)).toBe(true)
    expect(onListed.has(turn1Tool.blocks[0]!.number)).toBe(true)

    const bashArchive: AccArchiveEntry = {
      seq: turn1Tool.node.seq,
      toolName: 'bash',
      intent: 'pnpm test',
      rawBytes: Buffer.byteLength(bashOut, 'utf8'),
      brief: bashOut.slice(0, 79) + '…',
    }
    const grepArchive: AccArchiveEntry = {
      seq: turn2Tool.node.seq,
      toolName: 'grep',
      intent: 'needle',
      rawBytes: Buffer.byteLength(grepOut, 'utf8'),
      brief: grepOut.slice(0, 79) + '…',
    }
    const listedTokens = onSnap.manifest.numbers.reduce(
      (sum, num) => sum + (onSnap.view.candidates.find(b => b.number === num)?.tokens ?? 0),
      0,
    )
    const grepStubMsg = createToolResultMessage({
      callId: brandString<ToolCallId>('grep-stub'),
      content: [{ type: 'text', text: formatArchiveStub(grepArchive) }],
      isError: false,
    })
    const plainStubMsg = createToolResultMessage({
      callId: brandString<ToolCallId>('plain-stub'),
      content: [{ type: 'text', text: STUB_RESULT_TEXT }],
      isError: false,
    })
    const onWrapperMsg = createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="1" method="normal" blocks="${onSnap.manifest.numbers.length}" tokens="${listedTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
          renderArchiveSection([bashArchive]),
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 1, method: 'normal' },
    })
    const offWrapperMsg = createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="1" method="normal" blocks="${offSnap.manifest.numbers.length}" tokens="${listedTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 1, method: 'normal' },
    })
    const archiveDelta = (pricing.message(grepStubMsg) - pricing.message(plainStubMsg))
      + (pricing.message(onWrapperMsg) - pricing.message(offWrapperMsg))
    expect(archiveDelta).toBeGreaterThan(0)
    expect(onSnap.economics.breakevenTurns).not.toBeNull()
    expect(offSnap.economics.breakevenTurns).not.toBeNull()
  })

  it('subtracts negative reclaimed delta when a stubbed tool result is shorter than STUB_RESULT_TEXT', () => {
    const table = parseCloudPricing({
      version: 1,
      updatedAt: 1,
      currency: 'RMB',
      models: [{
        modelId: 'acc-mock',
        inputCostPerMillion: 10,
        outputCostPerMillion: 4,
        cacheReadCostPerMillion: 1,
        cacheCreationCostPerMillion: 11,
        contextTiers: [
          { threshold: 20_000, inputCostPerMillion: 20, outputCostPerMillion: 8, cacheReadCostPerMillion: 2, cacheCreationCostPerMillion: 22 },
        ],
      }],
    })!
    const lookup = createPricingLookup(table)
    const nowMs = Date.UTC(2026, 11, 17, 12, 0)

    const session = createSession('negative-stub-delta')
    writeSystem(session)
    // turn 1: 大用户输入 + 中等 text（将被预算豁免，令调用方保留）+ 超短工具结果 'ok'（转残桩反而变长）。
    writeTurn(session, 1, {
      prompt: bulk('big_prompt ', 400),
      text: bulk('keep_text ', 60),
      tools: [['ping', 'ok']],
    })
    for (let t = 2; t <= 16; t += 1) {
      writeTurn(session, t, { prompt: bulk('fill_u ', 120), text: bulk('fill_a ', 120) })
    }
    writeTurn(session, 17, { prompt: 'tail' })

    const baseCfg = budget({
      ...FIXED_UNITS,
      l1: 1,
      l2: 400,
      l3: 600,
      tailTurns: 1,
      tailTokens: 0,
      tailUserMessages: 1,
      summaryBudgetMax: 4_000,
      manifestRenderBudget: 2_000,
    })
    const fold = foldOf(session)
    const probeSnap = takeSnapshot(session, fold, resolveConfig(baseCfg), null, ROUTE)
    const reservedHeaderTokens = pricing.text(
      `${renderStatusHeader({
        ...statusFields(probeSnap),
        exemptBlocks: probeSnap.view.candidates.length,
        manifestText: '',
      }, probeSnap.params, false)} breakeven=99999t`,
    )
    const turn1User = probeSnap.view.entries[1]!
    const turn1Assistant = probeSnap.view.entries[2]!
    const turn1Tool = probeSnap.view.entries[3]!
    const pingBlock = turn1Tool.blocks[0]!
    const keepTextBlock = turn1Assistant.blocks[0]!
    const pingLineCost = pricing.text(`b${pingBlock.number} | ${pingBlock.tokens} | ${pingBlock.age}t | ${pingBlock.intent}`)
    const rankedLines = [...probeSnap.view.candidates]
      .sort((l, r) => r.tokens - l.tokens || l.number - r.number)
      .filter(b => b.number !== keepTextBlock.number && b.number !== pingBlock.number)
      .map(b => ({ block: b, cost: pricing.text(`b${b.number} | ${b.tokens} | ${b.age}t | ${b.intent}`) }))
    // 选定若干大块令总渲染预算 >= 1024，并只留恰好够放下 ping 行、不够放下 keep_text 或其他未选大块的空间。
    let used = 0
    const selectedFillers: typeof rankedLines = []
    for (const item of rankedLines) {
      if (reservedHeaderTokens + used < ACC_MANIFEST_RENDER_BUDGET_MIN) {
        selectedFillers.push(item)
        used += item.cost
      } else {
        break
      }
    }
    const exactBudget = reservedHeaderTokens + used + pingLineCost + 2
    const keepTextLineCost = pricing.text(`b${keepTextBlock.number} | ${keepTextBlock.tokens} | ${keepTextBlock.age}t | ${keepTextBlock.intent}`)
    expect(pingLineCost + 2).toBeLessThan(keepTextLineCost)
    for (const unselected of rankedLines.slice(selectedFillers.length)) {
      expect(pingLineCost + 2).toBeLessThan(unselected.cost)
    }
    expect(exactBudget).toBeGreaterThanOrEqual(ACC_MANIFEST_RENDER_BUDGET_MIN)

    const resolved = resolveConfig({ ...baseCfg, manifestRenderBudget: exactBudget })
    const localBase = takeSnapshot(session, fold, resolved, null, ROUTE).total
    const anchor = { ...ROUTE, seq: 1, promptTokens: 19_000, local: localBase }
    const snap = takeSnapshot(session, fold, resolved, anchor, ROUTE, false, {
      pricingLookup: lookup,
      nowMs,
    })

    const listedSet = new Set(snap.manifest.numbers)
    expect(listedSet.has(pingBlock.number)).toBe(true)
    expect(listedSet.has(keepTextBlock.number)).toBe(false)
    expect(listedSet.has(turn1User.blocks[0]!.number)).toBe(true)

    // 完全手工独立计算净节省：验证包含负数残桩差额 (turn1Tool.tokens - stubMsgTokens < 0)。
    const stubMsgTokens = pricing.message(createToolResultMessage({
      callId: brandString<ToolCallId>('ping-stub'),
      content: [{ type: 'text', text: STUB_RESULT_TEXT }],
      isError: false,
    }))
    const negativeStubDelta = turn1Tool.tokens - stubMsgTokens
    expect(negativeStubDelta).toBeLessThan(0)

    const manualRemovedEntries: typeof snap.view.entries[number][] = []
    const selectedNumbers = new Set(selectedFillers.map(item => item.block.number))
    for (const entry of snap.view.entries) {
      if (entry.blocks.some(b => selectedNumbers.has(b.number))) {
        manualRemovedEntries.push(entry)
      }
    }
    const manualReclaimed = manualRemovedEntries.reduce((sum, entry) => sum + entry.tokens, 0) + negativeStubDelta
    const manualListedTokens = selectedFillers.reduce((sum, item) => sum + item.block.tokens, 0) + pingBlock.tokens
    const manualSummaryOut = Math.min(
      computeSummaryBudget(manualListedTokens, 0, snap.params),
      Math.max(400, Math.round(manualListedTokens * 0.12)),
    )
    const manualWrapperTokens = pricing.message(createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="1" method="normal" blocks="${selectedFillers.length + 1}" tokens="${manualListedTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 1, method: 'normal' },
    }))
    const manualNetSavings = Math.max(0, manualReclaimed - (manualSummaryOut + manualWrapperTokens))
    expect(snap.netSavingsTokens).toBe(manualNetSavings)
    expect(snap.economics.breakevenTurns).not.toBeNull()
  })

  it('accounts for strong-compression prior archive keep-alive overhead consistently with planWrites', () => {
    const table = parseCloudPricing({
      version: 1,
      updatedAt: 1,
      currency: 'RMB',
      models: [{
        modelId: 'acc-mock',
        inputCostPerMillion: 10,
        outputCostPerMillion: 4,
        cacheReadCostPerMillion: 1,
        cacheCreationCostPerMillion: 11,
      }],
    })!
    const lookup = createPricingLookup(table)
    const nowMs = Date.UTC(2026, 11, 17, 12, 0)

    const session = createSession('strong-archive-econ')
    writeSystem(session)
    const oldPad = 'a'.repeat(ARCHIVE_MIN_CHARS + 64)
    writeTurn(session, 1, {
      prompt: bulk('u1 ', 200),
      tools: [
        ['bash', `old bash\n${oldPad}`, '{"command":"pnpm lint"}'],
        ['grep', `old grep\n${oldPad}`, '{"pattern":"needle"}'],
      ],
    })
    writeTurn(session, 2, { prompt: 'turn 2', text: 'reply 2' })

    const baseCfg = budget({
      ...FIXED_UNITS,
      l1: 1,
      l2: 400,
      l3: 600,
      tailTurns: 1,
      tailTokens: 0,
      tailUserMessages: 0,
      zoneLimitRatio: 0.1,
      zoneLimitUnit: 'fixed',
      summaryBudgetMax: 10_000,
      manifestRenderBudget: 4_000,
    })
    const onResolved = resolveConfig({ ...baseCfg, losslessToolArchive: true })
    const offResolved = resolveConfig({ ...baseCfg, losslessToolArchive: false })

    // 第 1 轮常规压缩归档 2 条历史工具结果。
    const rt = runtimeOf(session)
    const snap1 = takeSnapshot(session, foldOf(session), onResolved, null, ROUTE)
    armed(snap1, rt)
    compressContext(session, foldOf(session), snap1, rt, [], 'round 1 summary', false, true)
    expect(foldOf(session).archivedSeqs).toHaveLength(2)

    // 第 2 轮追加 1 条新的大 read 与 1 条新的大 bash，再追加受保护尾部。
    const readOut = `new read\n${oldPad}`
    const bashOut = `new bash\n${oldPad}`
    const t3 = writeTurn(session, 3, {
      prompt: bulk('u3 ', 150),
      tools: [
        ['read', readOut, '{"path":"src/x.ts"}'],
        ['bash', bashOut, '{"command":"pnpm test"}'],
      ],
    })
    writeTurn(session, 4, { prompt: 'tail' })

    const fold2 = foldOf(session)
    const anchor = { ...ROUTE, seq: 1, promptTokens: 8_000, local: takeSnapshot(session, fold2, onResolved, null, ROUTE).total }

    // 情况 1：关闭 losslessToolArchive，但强压缩仍须为历史 2 条归档保活并计入 wrapper 开销。
    const strongOff = takeSnapshot(session, fold2, offResolved, anchor, ROUTE, false, {
      pricingLookup: lookup,
      nowMs,
    })
    expect(strongOff.plan.method).toBe('strong')
    expect(strongOff.manifest.exempt).toBe(0)
    const offListedTokens = strongOff.manifest.numbers.reduce(
      (sum, num) => sum + (strongOff.view.candidates.find(b => b.number === num)?.tokens ?? 0),
      0,
    )
    const offZoneTokens = strongOff.view.zoneTokens
    const offSummaryOut = Math.min(
      computeSummaryBudget(offListedTokens, offZoneTokens, strongOff.params),
      Math.max(400, Math.round((offListedTokens + offZoneTokens) * 0.12)),
    )
    const offListedSet = new Set(strongOff.manifest.numbers)
    const offListedBlocks = strongOff.view.candidates.filter(b => offListedSet.has(b.number))
    const offPlan = planWrites(
      strongOff.view,
      fold2,
      offListedBlocks,
      new Set(offListedBlocks.map(b => blockId(b.ref.seq, b.ref.part))),
      'strong',
      false,
      '',
      { turn: fold2.turn, step: fold2.step },
      strongOff.total,
      pricing,
      strongOff.params.thinkingMode,
      false,
    )
    const offPlanUser = offPlan.inputs[0]?.[0] === 'user/message' ? offPlan.inputs[0][1] : undefined
    const offPlanText = offPlanUser?.content.map(b => b.type === 'text' ? b.text : '').join('') ?? ''
    const offKeepAlive = renderArchiveSection([], { priorCount: 2, totalCount: 2 })
    expect(offPlanText).toContain(offKeepAlive)
    const offWrapperMsg = createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="2" method="strong" blocks="${offListedBlocks.length}" tokens="${offListedTokens + offZoneTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
          offKeepAlive,
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 2, method: 'strong' },
    })
    const offReclaimed = offZoneTokens + strongOff.view.entries
      .filter((_, idx) => idx > strongOff.view.zoneEdge && !strongOff.view.protectedIndices.has(idx))
      .reduce((sum, e) => sum + e.tokens, 0)
    expect(strongOff.netSavingsTokens).toBe(Math.max(0, offReclaimed - (offSummaryOut + pricing.message(offWrapperMsg))))

    // 情况 2：开启 losslessToolArchive，强压缩同时合并 2 条历史归档与本轮新归档（1 read + 1 bash）。
    const strongOn = takeSnapshot(session, fold2, onResolved, anchor, ROUTE, false, {
      pricingLookup: lookup,
      nowMs,
    })
    expect(strongOn.plan.method).toBe('strong')
    expect(strongOn.manifest.exempt).toBe(0)
    const onListedSet = new Set(strongOn.manifest.numbers)
    const onListedBlocks = strongOn.view.candidates.filter(b => onListedSet.has(b.number))
    const onPlan = planWrites(
      strongOn.view,
      fold2,
      onListedBlocks,
      new Set(onListedBlocks.map(b => blockId(b.ref.seq, b.ref.part))),
      'strong',
      false,
      '',
      { turn: fold2.turn, step: fold2.step },
      strongOn.total,
      pricing,
      strongOn.params.thinkingMode,
      true,
    )
    const onPlanUser = onPlan.inputs[0]?.[0] === 'user/message' ? onPlan.inputs[0][1] : undefined
    const onPlanText = onPlanUser?.content.map(b => b.type === 'text' ? b.text : '').join('') ?? ''
    const bashEntry: AccArchiveEntry = {
      seq: t3.results[1]!,
      toolName: 'bash',
      intent: 'pnpm test',
      rawBytes: Buffer.byteLength(bashOut, 'utf8'),
      brief: extractArchiveBrief(bashOut),
    }
    const onArchiveSection = renderArchiveSection([bashEntry], { priorCount: 2, totalCount: 4 })
    expect(onPlanText).toContain(onArchiveSection)
    const onListedTokens = onListedBlocks.reduce((sum, b) => sum + b.tokens, 0)
    const onWrapperMsg = createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="2" method="strong" blocks="${onListedBlocks.length}" tokens="${onListedTokens + offZoneTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
          onArchiveSection,
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 2, method: 'strong' },
    })
    const onSummaryOut = Math.min(
      computeSummaryBudget(onListedTokens, offZoneTokens, strongOn.params),
      Math.max(400, Math.round((onListedTokens + offZoneTokens) * 0.12)),
    )
    expect(strongOn.netSavingsTokens).toBe(Math.max(0, offReclaimed - (onSummaryOut + pricing.message(onWrapperMsg))))
  })

  it('estimates ingress-preview stub and index downgrade consistently with planWrites', () => {
    const table = parseCloudPricing({
      version: 1,
      updatedAt: 1,
      currency: 'RMB',
      models: [{
        modelId: 'acc-mock',
        inputCostPerMillion: 10,
        outputCostPerMillion: 4,
        cacheReadCostPerMillion: 1,
        cacheCreationCostPerMillion: 11,
      }],
    })!
    const lookup = createPricingLookup(table)
    const nowMs = Date.UTC(2026, 11, 17, 12, 0)

    const session = createSession('ingress-preview-econ')
    writeSystem(session)
    const fullText = Array.from({ length: 160 }, (_, i) => `step ${i + 1}: ${'payload-'.repeat(8)}`).join('\n')

    // 1) 通过清单预算豁免 calling assistant 的最小 text 块、保留 calling assistant，仅折叠入站预览 tool 块 -> 原地降级为单行墓碑。
    // 先铺设足够多的前置大块，确保总清单渲染成本越过 ACC_MANIFEST_RENDER_BUDGET_MIN (1024)。
    for (let turn = 1; turn <= 30; turn += 1) {
      writeTurn(session, turn, { prompt: bulk(`pad-${turn}-` + 'z'.repeat(80) + ' ', 80) })
    }
    const t1 = writeTurn(session, 31, {
      prompt: bulk('run-' + 'y'.repeat(80) + ' ', 200),
      text: 'k',
      tools: [['bash', fullText, '{"command":"pnpm test:unit"}']],
    })
    const ingressSeq = t1.results[0]!
    expect(offloadPendingIngressResults({ session, getFold: () => foldOf(session), minTokens: 300 })).toBe(1)
    const ingressEntry: AccArchiveEntry = {
      seq: ingressSeq,
      toolName: 'bash',
      intent: 'pnpm test:unit',
      rawBytes: Buffer.byteLength(fullText, 'utf8'),
      brief: extractArchiveBrief(fullText),
    }
    writeTurn(session, 32, { prompt: 'tail' })
    const baseCfg = budget({
      ...FIXED_UNITS,
      l1: 1,
      l2: 400,
      l3: 600,
      tailTurns: 1,
      tailTokens: 0,
      tailUserMessages: 0,
      summaryBudgetMax: 10_000,
      manifestRenderBudget: 4_000,
      losslessToolArchive: true,
    })
    const fold1 = foldOf(session)
    const probeSnap = takeSnapshot(session, fold1, resolveConfig(baseCfg), null, ROUTE)
    const reservedHeaderTokens = pricing.text(
      `${renderStatusHeader({
        ...statusFields(probeSnap),
        exemptBlocks: probeSnap.view.candidates.length,
        manifestText: '',
      }, probeSnap.params, false)} breakeven=99999t`,
    )
    const keepTextBlock = probeSnap.view.entries.find(e => e.node.seq === t1.assistant)!.blocks[0]!
    let fillersCost = 0
    for (const block of probeSnap.view.candidates) {
      if (block.number === keepTextBlock.number) continue
      fillersCost += pricing.text(`b${block.number} | ${block.tokens} | ${block.age}t | ${block.intent}`)
    }
    const exactStubBudget = reservedHeaderTokens + fillersCost
    expect(exactStubBudget).toBeGreaterThanOrEqual(ACC_MANIFEST_RENDER_BUDGET_MIN)

    const cfgStub = resolveConfig({ ...baseCfg, manifestRenderBudget: exactStubBudget })
    const snapStub = takeSnapshot(session, fold1, cfgStub, null, ROUTE, false, {
      pricingLookup: lookup,
      nowMs,
    })
    const stubListedSet = new Set(snapStub.manifest.numbers)
    expect(stubListedSet.has(keepTextBlock.number)).toBe(false)
    const listedStubBlocks = snapStub.view.candidates.filter(b => stubListedSet.has(b.number))
    const previewStubNodeSeq = snapStub.view.entries.find(e => e.node.ingressArchiveSeq === ingressSeq)!.node.seq
    expect(listedStubBlocks.some(b => b.ref.seq === previewStubNodeSeq)).toBe(true)

    const stubPlan = planWrites(
      snapStub.view,
      fold1,
      listedStubBlocks,
      new Set(listedStubBlocks.map(b => blockId(b.ref.seq, b.ref.part))),
      'normal',
      false,
      '',
      { turn: fold1.turn, step: fold1.step },
      snapStub.total,
      pricing,
      snapStub.params.thinkingMode,
      true,
    )
    expect(stubPlan.data.stubbedResults).toEqual([previewStubNodeSeq])
    expect(stubPlan.data.archivedToolCount).toBeUndefined()

    const listedStubTokens = listedStubBlocks.reduce((sum, b) => sum + b.tokens, 0)
    const stubSummaryOut = Math.min(
      computeSummaryBudget(listedStubTokens, 0, snapStub.params),
      Math.max(400, Math.round(listedStubTokens * 0.12)),
    )
    const toolEntry = snapStub.view.entries.find(e => e.node.seq === previewStubNodeSeq)!
    const singleStubTokens = pricing.message(createToolResultMessage({
      callId: brandString<ToolCallId>('stub-check'),
      content: [{ type: 'text', text: formatArchiveStub(ingressEntry) }],
      isError: false,
    }))
    const expectedStubReclaimed = snapStub.view.entries
      .filter(e => e.node.seq !== previewStubNodeSeq && e.node.seq !== t1.assistant && e.blocks.some(b => stubListedSet.has(b.number)))
      .reduce((sum, e) => sum + e.tokens, 0) + (toolEntry.tokens - singleStubTokens)
    const stubWrapperTokens = pricing.message(createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="1" method="normal" blocks="${listedStubBlocks.length}" tokens="${listedStubTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 1, method: 'normal' },
    }))
    expect(snapStub.netSavingsTokens).toBe(Math.max(0, expectedStubReclaimed - (stubSummaryOut + stubWrapperTokens)))

    // 2) calling assistant 与入站预览均不保留（无 text/reasoning）-> 整条移除并记入 <acc-archives>（同 seq）。
    const cfg = resolveConfig(baseCfg)
    const sessionRemoved = createSession('ingress-preview-econ-removed')
    writeSystem(sessionRemoved)
    const removedTurn = writeTurn(sessionRemoved, 1, {
      prompt: 'run',
      tools: [['bash', fullText, '{"command":"pnpm test:unit"}']],
    })
    const removedOrigSeq = removedTurn.results[0]!
    expect(offloadPendingIngressResults({ session: sessionRemoved, getFold: () => foldOf(sessionRemoved), minTokens: 300 })).toBe(1)
    const entry2: AccArchiveEntry = { ...ingressEntry, seq: removedOrigSeq }
    writeTurn(sessionRemoved, 2, { prompt: 'tail' })
    const fold2 = foldOf(sessionRemoved)
    const snapRemoved = takeSnapshot(sessionRemoved, fold2, cfg, null, ROUTE, false, {
      pricingLookup: lookup,
      nowMs,
    })
    const removedBlocks = snapRemoved.view.candidates.filter(b => snapRemoved.manifest.numbers.includes(b.number))
    const removedTokens = removedBlocks.reduce((sum, b) => sum + b.tokens, 0)
    const removedSummaryOut = Math.min(
      computeSummaryBudget(removedTokens, 0, snapRemoved.params),
      Math.max(400, Math.round(removedTokens * 0.12)),
    )
    const removedArchiveSection = renderArchiveSection([entry2])
    expect(removedArchiveSection).toContain(formatArchiveIndexLine(entry2))
    const removedWrapperTokens = pricing.message(createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="1" method="normal" blocks="${removedBlocks.length}" tokens="${removedTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
          removedArchiveSection,
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 1, method: 'normal' },
    }))
    const removedReclaimed = snapRemoved.view.entries
      .filter((e, idx) => e.message.role !== 'system' && idx > snapRemoved.view.zoneEdge && !snapRemoved.view.protectedIndices.has(idx))
      .reduce((sum, e) => sum + e.tokens, 0)
    expect(snapRemoved.netSavingsTokens).toBe(Math.max(0, removedReclaimed - (removedSummaryOut + removedWrapperTokens)))
  })

  it('uses strong compression in forced takeSnapshot estimates even when total is between L1 and L3 with empty manifest', () => {
    const table = parseCloudPricing({
      version: 1,
      updatedAt: 1,
      currency: 'RMB',
      models: [{
        modelId: 'acc-mock',
        inputCostPerMillion: 10,
        outputCostPerMillion: 4,
        cacheReadCostPerMillion: 1,
        cacheCreationCostPerMillion: 11,
      }],
    })!
    const lookup = createPricingLookup(table)
    const session = createSession('forced-strong-estimate')
    writeSystem(session)
    const archivedOut = bulk('archived_tool ', 200)
    writeTurn(session, 1, {
      prompt: bulk('turn1 ', 500),
      tools: [['bash', archivedOut, '{"command":"pnpm test"}']],
    })
    writeTurn(session, 2, { prompt: 'tail turn', text: 'tail reply' })
    const cfg = resolveConfig(budget({
      ...FIXED_UNITS,
      l1: 1,
      l2: 20,
      l3: 40,
      tailTurns: 1,
      tailTokens: 0,
      tailUserMessages: 0,
      zoneLimitRatio: 1,
      zoneLimitUnit: 'fixed',
      summaryBudgetMax: 10_000,
      losslessToolArchive: true,
    }))
    const fold1 = foldOf(session)
    const rt = runtimeOf(session)
    const snap1 = takeSnapshot(session, fold1, cfg, null, ROUTE)
    armed(snap1, rt)
    compressContext(session, fold1, snap1, rt, [], bulk('OLD_ZONE_SUMMARY ', 200), false, true)

    const fold2 = foldOf(session)
    expect(fold2.archivedSeqs).toHaveLength(1)
    const baseTotal = takeSnapshot(session, fold2, cfg, null, ROUTE).total
    const anchor = { ...ROUTE, seq: 1, promptTokens: 5_000, local: baseTotal }

    const normalSnap = takeSnapshot(session, fold2, cfg, anchor, ROUTE, false, { pricingLookup: lookup })
    const forcedSnap = takeSnapshot(session, fold2, cfg, anchor, ROUTE, true, { pricingLookup: lookup })
    expect(normalSnap.plan).toEqual({ tier: 'L1', method: 'normal', pendingStrong: false })
    expect(forcedSnap.plan).toEqual({ tier: 'L1', method: 'strong', pendingStrong: false })
    expect(forcedSnap.manifest.numbers).toEqual([])
    expect(normalSnap.netSavingsTokens).toBe(0)

    const zoneTokens = forcedSnap.view.zoneTokens
    const summaryOut = Math.min(computeSummaryBudget(0, zoneTokens, forcedSnap.params), Math.max(400, Math.round(zoneTokens * 0.12)))
    const archiveKeepAlive = renderArchiveSection([], { priorCount: 1, totalCount: 1 })
    const wrapperMsg = createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="2" method="strong" blocks="0" tokens="${zoneTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
          archiveKeepAlive,
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 2, method: 'strong' },
    })
    expect(forcedSnap.netSavingsTokens).toBe(Math.max(0, zoneTokens - (summaryOut + pricing.message(wrapperMsg))))
  })

  it('estimates folding only round 2 when two live ingress-archived turns share the same toolCallId', () => {
    const table = parseCloudPricing({
      version: 1,
      updatedAt: 1,
      currency: 'RMB',
      models: [{
        modelId: 'acc-mock',
        inputCostPerMillion: 10,
        outputCostPerMillion: 4,
        cacheReadCostPerMillion: 1,
        cacheCreationCostPerMillion: 11,
      }],
    })!
    const lookup = createPricingLookup(table)
    const nowMs = Date.UTC(2026, 11, 17, 12, 0)

    const session = createSession('runtime-dup-callid')
    writeSystem(session)
    for (let turn = 1; turn <= 30; turn += 1) {
      writeTurn(session, turn, { prompt: bulk(`pad-${turn}-` + 'z'.repeat(80) + ' ', 1_200) })
    }
    const full1 = Array.from({ length: 300 }, (_, i) => `r1-${i + 1} aaaaaaaa`).join('\n')
    // 第 2 轮 head 含较长负载，使其入站预览 token 严格大于第 1 轮，且第 1 轮预览为最小候选块。
    const full2 = [
      ...Array.from({ length: 30 }, (_, i) => `r2-head-${i + 1} ${'b'.repeat(60)}`),
      ...Array.from({ length: 270 }, (_, i) => `r2-body-${i + 1} ${'c'.repeat(24)}`),
    ].join('\n')

    const t1 = writeTurn(session, 31, { tools: [['bash', full1, '{"command":"round1"}', 'dup-id']] })
    expect(offloadPendingIngressResults({ session, getFold: () => foldOf(session), minTokens: 200 })).toBe(1)
    const t2 = writeTurn(session, 32, { tools: [['bash', full2, '{"command":"round2"}', 'dup-id']] })
    expect(offloadPendingIngressResults({ session, getFold: () => foldOf(session), minTokens: 200 })).toBe(1)

    const orig1 = t1.results[0]!
    const orig2 = t2.results[0]!
    writeTurn(session, 33, { prompt: 'tail' })

    const baseCfg = budget({
      ...FIXED_UNITS,
      l1: 1,
      l2: 400,
      l3: 600,
      tailTurns: 1,
      tailTokens: 0,
      tailUserMessages: 0,
      summaryBudgetMax: 10_000,
      manifestRenderBudget: 4_000,
      losslessToolArchive: true,
    })
    const fold = foldOf(session)
    const probe = takeSnapshot(session, fold, resolveConfig(baseCfg), null, ROUTE)
    const r1Block = probe.view.entries.find(e => e.node.ingressArchiveSeq === orig1)!.blocks[0]!
    const r2Block = probe.view.entries.find(e => e.node.ingressArchiveSeq === orig2)!.blocks[0]!
    expect(r2Block.tokens).toBeGreaterThan(r1Block.tokens)

    // 预算精确卡掉较小的 r1Block，只把 r2Block 及其余非 r1 候选放进清单。
    const reservedHeaderTokens = pricing.text(
      `${renderStatusHeader({
        ...statusFields(probe),
        exemptBlocks: probe.view.candidates.length,
        manifestText: '',
      }, probe.params, false)} breakeven=99999t`,
    )
    let withoutR1Cost = 0
    for (const block of probe.view.candidates) {
      if (block.number === r1Block.number) continue
      withoutR1Cost += pricing.text(`b${block.number} | ${block.tokens} | ${block.age}t | ${block.intent}`)
    }
    expect(reservedHeaderTokens + withoutR1Cost).toBeGreaterThanOrEqual(ACC_MANIFEST_RENDER_BUDGET_MIN)

    const snap = takeSnapshot(session, fold, resolveConfig({ ...baseCfg, manifestRenderBudget: reservedHeaderTokens + withoutR1Cost }), null, ROUTE, false, {
      pricingLookup: lookup,
      nowMs,
    })
    const listedSet = new Set(snap.manifest.numbers)
    expect(listedSet.has(r2Block.number)).toBe(true)
    expect(listedSet.has(r1Block.number)).toBe(false)

    const listedBlocks = snap.view.candidates.filter(b => listedSet.has(b.number))
    const plan = planWrites(
      snap.view,
      fold,
      listedBlocks,
      new Set(listedBlocks.map(b => blockId(b.ref.seq, b.ref.part))),
      'normal',
      false,
      '',
      { turn: fold.turn, step: fold.step },
      snap.total,
      pricing,
      snap.params.thinkingMode,
      true,
    )
    // 第 1 轮入站预览及其 assistant 保留在表面且不重复归档；仅第 2 轮写入 <acc-archives> 且净节省估算与真实摘要载荷一致。
    const r1PreviewSeq = snap.view.entries.find(e => e.node.ingressArchiveSeq === orig1)!.node.seq
    const r2PreviewSeq = snap.view.entries.find(e => e.node.ingressArchiveSeq === orig2)!.node.seq
    const isRemovedWhole = (seq: number): boolean =>
      plan.data.hostSeq === seq || plan.data.voidedRanges.some(range => range.startSeq <= seq && seq <= range.endSeq)
    expect(isRemovedWhole(r1PreviewSeq)).toBe(false)
    expect(isRemovedWhole(r2PreviewSeq)).toBe(true)
    expect(plan.data.stubbedResults).toEqual([])
    const summaryInput = plan.inputs[0]
    const summaryText = summaryInput?.[0] === 'user/message'
      ? summaryInput[1].content.map(b => b.type === 'text' ? b.text : '').join('')
      : ''
    expect(summaryText).toContain(`seq=${orig2} bash`)
    expect(summaryText).not.toContain(`seq=${orig1} `)

    const r2Entry: AccArchiveEntry = {
      seq: orig2,
      toolName: 'bash',
      intent: 'round2',
      rawBytes: Buffer.byteLength(full2, 'utf8'),
      brief: extractArchiveBrief(full2),
    }
    const archiveSection = renderArchiveSection([r2Entry])
    expect(summaryText).toContain(archiveSection)

    const listedTokens = listedBlocks.reduce((sum, b) => sum + b.tokens, 0)
    const summaryOut = Math.min(
      computeSummaryBudget(listedTokens, 0, snap.params),
      Math.max(400, Math.round(listedTokens * 0.12)),
    )
    const reclaimed = snap.view.entries
      .filter((e, idx) =>
        e.message.role !== 'system'
        && idx > snap.view.zoneEdge
        && !snap.view.protectedIndices.has(idx)
        && e.node.seq !== t1.assistant
        && e.node.seq !== r1PreviewSeq)
      .reduce((sum, e) => sum + e.tokens, 0)
    const wrapperMsg = createUserMessage({
      content: [{
        type: 'text',
        text: [
          `<acc-summary depth="1" method="normal" blocks="${listedBlocks.length}" tokens="${listedTokens}">`,
          CHECKPOINT_PREAMBLE,
          '</acc-summary>',
          archiveSection,
        ].join('\n'),
      }],
      source: { kind: 'acc-summary', depth: 1, method: 'normal' },
    })
    expect(snap.netSavingsTokens).toBe(Math.max(0, reclaimed - (summaryOut + pricing.message(wrapperMsg))))

    const rt = runtimeOf(session)
    armed(snap, rt)
    compressContext(session, fold, snap, rt, [], 'folded round 2 only', false)
    const nodes = session.surface.nodes
    expect(nodes.includes(t1.assistant!)).toBe(true)
    expect(nodes.includes(r1PreviewSeq)).toBe(true)
    expect(nodes.includes(t2.assistant!)).toBe(false)
    expect(nodes.includes(r2PreviewSeq)).toBe(false)
    expect(toolPairingBalancedAfter(session, nodes.at(-1)!)).toBe(true)
  })
})

describe('manifest and status text', () => {
  it('pins the listed candidates as the round manifest and renders the status text', () => {
    const { snapshot, runtime } = fixture()
    expect(freshManifest(snapshot)).toEqual({ blocks: snapshot.view.candidates, consumed: false })
    const text = statusText(snapshot, runtime, false)
    expect(text).toContain(`b1 | ${PROMPT_TOKENS} | `)
    expect(text).toContain(`| a${'x'.repeat(98)}…`)
    expect(text).toContain('[context-status] tier=none')
    // 清单状态里的块保持 surface 顺序，面板上的清单才按大小降序显示。
    expect(runtime.manifest?.blocks.map(block => block.number)).toEqual([1, 3, 4, 6, 7])
    const forced = statusText(snapshot, runtime, true)
    expect(forced).toContain('compress=strong')
    expect(forced).toContain('Forced strong compression')
    expect(forced).toContain('Compress from this list now:')
  })
})

describe('decideNotices', () => {
  function makeL2Snapshot(
    base: AccSnapshot,
    overrides: {
      total?: number
      U?: number
      L2?: number
      B?: number
      A?: number
      compressible?: boolean
      model?: string
    } = {},
  ): AccSnapshot {
    const L2 = overrides.L2 ?? 100_000
    const B = overrides.B ?? 160_000
    const total = overrides.total ?? 102_000
    const U = overrides.U ?? total
    const params = { ...base.params, l1: 50_000, l2: L2, l3: B }
    return {
      ...base,
      params,
      total,
      usageTokens: U,
      opportunityTokens: overrides.A ?? 24_000,
      compressible: overrides.compressible ?? true,
      hasPriorHistory: false,
      model: overrides.model ?? 'acc-mock',
      plan: computeRoundPlan(total, params),
    }
  }

  it('replays spec section 8.1 continuous session example (n=0..20)', () => {
    const { snapshot, runtime } = fixture()
    const runStep = (n: number, U: number, A: number): string[] => {
      if (n > 0) recordCompletedStep(runtime, 1, n)
      return decideNotices(
        makeL2Snapshot(snapshot, { total: U, U, A, compressible: A > 0 }),
        runtime,
        { stepKey: `1:${n + 1}` },
      )
    }

    expect(runStep(0, 7_000, 0)).toEqual([])
    expect(runStep(1, 8_000, 0)).toEqual(['[context: 8K/160K]'])
    expect(runStep(2, 42_000, 0)).toEqual(['[context: 42K/160K]'])
    expect(runStep(3, 48_000, 0)).toEqual([])
    expect(runStep(4, 50_000, 0)).toEqual(['[context: 50K/160K]'])
    expect(runStep(5, 100_000, 0)).toEqual(['[context: 100K/160K]'])
    expect(runStep(6, 101_000, 0)).toEqual([])

    const firstCheck = runStep(7, 102_000, 24_000)
    expect(firstCheck).toHaveLength(1)
    expect(firstCheck[0]).toContain('[context: 102K/160K]\n[compression check]')
    expect(firstCheck[0]).toContain('At the next settled boundary')

    expect(runStep(8, 103_000, 24_000)).toEqual([])
    expect(runStep(9, 104_000, 24_000)).toEqual([])

    const oppCheck = runStep(10, 105_000, 40_000)
    expect(oppCheck).toHaveLength(1)
    expect(oppCheck[0]).toContain('[context: 105K/160K]\n[compression check]')
    expect(oppCheck[0]).toContain('Reassess completed work')

    for (let n = 11; n <= 17; n += 1) {
      expect(runStep(n, 105_000 + (n - 10) * 1_000, 40_000)).toEqual([])
    }

    const periodic = runStep(18, 113_000, 40_000)
    expect(periodic).toHaveLength(1)
    expect(periodic[0]).toContain('[context: 113K/160K]\n[compression check]')
    expect(periodic[0]).toContain('Reassess completed work')

    // n=19: 模型获取有效清单，不催促重复查询。
    runtime.manifest = freshManifest(snapshot)
    runtime.lastStatusQueryStep = 19
    expect(runStep(19, 114_000, 40_000)).toEqual([])

    // n=20: 达标压缩后刷新一次，结束 L2 周期。
    runtime.pendingPostCompressRefresh = 'success'
    expect(runStep(20, 76_000, 8_000)).toEqual(['[context: 76K/160K]'])
    expect(runtime.inL2Cycle).toBe(false)
    expect(runtime.l2FirstAwakened).toBe(false)
  })

  it('handles exact 5% delta rounding boundary (A01)', () => {
    const base = fixture()
    const run = (u: number): string[] => {
      const rt = runtimeOf(createSession(`a01-${u}`))
      rt.initialized = true
      rt.lastBudget = 160_000
      rt.lastProvider = ROUTE.provider
      rt.lastModel = 'acc-mock'
      rt.lastReadingU = 42_000
      return decideNotices(makeL2Snapshot(base.snapshot, { total: u, U: u, A: 0, compressible: false }), rt)
    }
    expect(run(49_999)).toEqual([])
    expect(run(50_000)).toEqual(['[context: 50K/160K]'])
    expect(run(34_000)).toEqual(['[context: 34K/160K]'])
  })

  it('uses U for readings while keeping T for tier and tool gating (A03)', () => {
    const { snapshot, runtime } = fixture()
    runtime.initialized = true
    runtime.lastBudget = 160_000
    runtime.lastModel = 'acc-mock'
    runtime.lastReadingU = 94_000
    const notices = decideNotices(makeL2Snapshot(snapshot, { total: 96_000, U: 102_000 }), runtime)
    expect(notices).toEqual(['[context: 102K/160K]'])
    expect(runtime.l2FirstAwakened).toBe(false)
  })

  it('handles T=B, T=B+1, L2=B, and B=0 safely without divide-by-zero (A04)', () => {
    const { snapshot } = fixture()

    const rtAtB = runtimeOf(createSession('a04-at-b'))
    const atB = decideNotices(makeL2Snapshot(snapshot, { total: 160_000, U: 160_000 }), rtAtB)
    expect(atB).toHaveLength(1)
    expect(atB[0]).toContain('[context pressure]')
    expect(rtAtB.ultimatumShown).toBe(false)

    const rtOverB = runtimeOf(createSession('a04-over-b'))
    const overB = decideNotices(makeL2Snapshot(snapshot, { total: 160_001, U: 160_001 }), rtOverB)
    expect(overB).toHaveLength(2)
    expect(overB[0]).toContain('[context: 160K/160K]')
    expect(overB[0]).toContain('Final notice (L3)')
    expect(overB[1]).toContain('[context-status]')
    expect(rtOverB.ultimatumShown).toBe(true)

    const rtEmptyBand = runtimeOf(createSession('a04-empty-band'))
    const emptyBand = decideNotices(makeL2Snapshot(snapshot, { total: 160_000, U: 160_000, L2: 160_000, B: 160_000 }), rtEmptyBand)
    expect(emptyBand).toEqual(['[context: 160K/160K]'])

    const rtZeroB = runtimeOf(createSession('a04-zero-b'))
    const zeroB = decideNotices(makeL2Snapshot(snapshot, { total: 0, U: 0, L2: 0, B: 0 }), rtZeroB)
    expect(zeroB).toEqual([])
  })

  it('uses 8/5/3 step intervals across L2 thirds (A06)', () => {
    for (const [u, expectedInterval] of [[119_999, 8], [120_000, 5], [140_000, 3]] as const) {
      const { snapshot, runtime } = fixture()
      const first = decideNotices(makeL2Snapshot(snapshot, { total: u, U: u }), runtime)
      expect(first[0]).toContain('[compression check]')
      for (let step = 1; step < expectedInterval; step += 1) {
        recordCompletedStep(runtime, 1, step)
        expect(decideNotices(makeL2Snapshot(snapshot, { total: u, U: u }), runtime)).toEqual([])
      }
      recordCompletedStep(runtime, 1, expectedInterval)
      const due = decideNotices(makeL2Snapshot(snapshot, { total: u, U: u }), runtime)
      expect(due).toHaveLength(1)
      expect(due[0]).toContain('Reassess completed work')
    }
  })

  it('triggers early opportunity check only at >=10% delta and >=3 steps (A07)', () => {
    const { snapshot, runtime } = fixture()
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 102_000, U: 102_000, A: 20_000 }), runtime)).toHaveLength(1)
    recordCompletedStep(runtime, 1, 1)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 102_000, U: 102_000, A: 36_000 }), runtime)).toEqual([])
    recordCompletedStep(runtime, 1, 2)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 102_000, U: 102_000, A: 36_000 }), runtime)).toEqual([])
    recordCompletedStep(runtime, 1, 3)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 102_000, U: 102_000, A: 35_999 }), runtime)).toEqual([])
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 102_000, U: 102_000, A: 36_000 }), runtime)).toHaveLength(1)
  })

  it('triggers trend high-risk only after 4 samples when R <= G (A08)', () => {
    const { snapshot, runtime } = fixture()
    const first = decideNotices(makeL2Snapshot(snapshot, { total: 110_000, U: 110_000 }), runtime)
    expect(first[0]).toContain('[compression check]')
    recordCompletedStep(runtime, 1, 1)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 120_000, U: 120_000 }), runtime)).toEqual(['[context: 120K/160K]'])
    recordCompletedStep(runtime, 1, 2)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 130_000, U: 130_000 }), runtime)).toEqual(['[context: 130K/160K]'])
    recordCompletedStep(runtime, 1, 3)
    const fourth = decideNotices(makeL2Snapshot(snapshot, { total: 140_000, U: 140_000 }), runtime)
    expect(fourth).toHaveLength(1)
    expect(fourth[0]).toContain('[context: 140K/160K]\n[context pressure]')
  })

  it('triggers absolute high-risk at <=5% headroom with 3-step cooldown that blocks fallback to normal checks (A09)', () => {
    const { snapshot, runtime } = fixture()
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 151_999, U: 151_999 }), runtime)[0]).toContain('[compression check]')
    recordCompletedStep(runtime, 1, 1)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 152_000, U: 152_000 }), runtime)[0]).toContain('[context pressure]')
    recordCompletedStep(runtime, 1, 2)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 152_000, U: 152_000 }), runtime)).toEqual([])
    recordCompletedStep(runtime, 1, 3)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 160_000, U: 160_000 }), runtime)).toEqual(['[context: 160K/160K]'])
    recordCompletedStep(runtime, 1, 4)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 152_000, U: 152_000 }), runtime)[0]).toContain('[context pressure]')
  })

  it('requires actionable candidates or strong zone with non-zero summary budget (A05)', () => {
    const base = fixture()
    const rtEmpty = runtimeOf(createSession('a05-empty'))
    expect(decideNotices(makeL2Snapshot(base.snapshot, { total: 102_000, U: 102_000, A: 0, compressible: false }), rtEmpty)).toEqual(['[context: 102K/160K]'])
    expect(rtEmpty.l2FirstAwakened).toBe(false)

    const rtStrong = runtimeOf(createSession('a05-strong'))
    const strongSnap = makeL2Snapshot(base.snapshot, { total: 102_000, U: 102_000, A: 12_000, compressible: true })
    expect(decideNotices({ ...strongSnap, plan: { ...strongSnap.plan, method: 'strong' } }, rtStrong)[0]).toContain('[compression check]')
  })

  it('debounces L2 reentry for 3 steps and skips initial check right after recent success', () => {
    const base = fixture()
    const rtReentry = runtimeOf(createSession('reentry'))
    expect(decideNotices(makeL2Snapshot(base.snapshot, { total: 102_000, U: 102_000 }), rtReentry)[0]).toContain('[compression check]')
    // 离开 L2 到 L1，再立即回到 L2：未满 3 步防抖延后并保留首次资格。
    recordCompletedStep(rtReentry, 1, 1)
    expect(decideNotices(makeL2Snapshot(base.snapshot, { total: 90_000, U: 90_000 }), rtReentry)).toEqual(['[context: 90K/160K]'])
    recordCompletedStep(rtReentry, 1, 2)
    expect(decideNotices(makeL2Snapshot(base.snapshot, { total: 102_000, U: 102_000 }), rtReentry)).toEqual(['[context: 102K/160K]'])
    expect(rtReentry.l2FirstAwakened).toBe(false)
    recordCompletedStep(rtReentry, 1, 3)
    expect(decideNotices(makeL2Snapshot(base.snapshot, { total: 102_000, U: 102_000 }), rtReentry)[0]).toContain('[compression check]')

    // 达标压缩后 0-2 步内进入 L2：跳过首次检查并以该次成功为计时起点。
    const rtRecent = runtimeOf(createSession('recent-success'))
    rtRecent.initialized = true
    rtRecent.lastBudget = 160_000
    rtRecent.lastProvider = ROUTE.provider
    rtRecent.lastModel = 'acc-mock'
    rtRecent.lastReadingU = 102_000
    rtRecent.lastSuccessStep = 1
    recordCompletedStep(rtRecent, 1, 1)
    recordCompletedStep(rtRecent, 1, 2)
    expect(decideNotices(makeL2Snapshot(base.snapshot, { total: 102_000, U: 102_000 }), rtRecent)).toEqual([])
    expect(rtRecent.l2FirstAwakened).toBe(true)
    expect(rtRecent.lastCorrectionStep).toBe(1)
  })

  it('buffers normal check right after status query, deduplicates completed steps across parallel tools, and spans turns (A10)', () => {
    const { snapshot, runtime } = fixture()
    expect(recordCompletedStep(runtime, 1, 1)).toBe(true)
    expect(recordCompletedStep(runtime, 1, 1)).toBe(false)
    expect(recordCompletedStep(runtime, 2, 1)).toBe(true)
    expect(runtime.completedSteps).toBe(2)

    runtime.manifest = freshManifest(snapshot)
    runtime.lastStatusQueryStep = 2
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 102_000, U: 102_000 }), runtime)).toEqual(['[context: 102K/160K]'])
    expect(runtime.l2FirstAwakened).toBe(false)

    recordCompletedStep(runtime, 2, 2)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 102_000, U: 102_000 }), runtime)[0]).toContain('[compression check]')
  })

  it('refreshes reading and resets trend on minor compression without resetting timers or forced failures (A11)', () => {
    const { snapshot, runtime } = fixture()
    decideNotices(makeL2Snapshot(snapshot, { total: 110_000, U: 110_000, A: 24_000 }), runtime)
    const savedCorrectionStep = runtime.lastCorrectionStep
    runtime.failures = 2
    runtime.pendingPostCompressRefresh = 'minor'
    recordCompletedStep(runtime, 1, 1)
    expect(decideNotices(makeL2Snapshot(snapshot, { total: 109_000, U: 109_000, A: 20_000 }), runtime)).toEqual(['[context: 109K/160K]'])
    expect(runtime.lastCorrectionStep).toBe(savedCorrectionStep)
    expect(runtime.failures).toBe(2)
    expect(runtime.opportunityBaselineA).toBe(20_000)
    expect(runtime.recentU).toEqual([109_000])
  })

  it('isolates runtime across sessions, resets on model/budget change, and refreshes once on restored history (A14)', () => {
    const base = fixture()
    const s1 = createSession('a14-1')
    const s2 = createSession('a14-2')
    const r1 = runtimeOf(s1)
    const r2 = runtimeOf(s2)
    expect(decideNotices(makeL2Snapshot(base.snapshot, { total: 102_000, model: 'm1', B: 160_000 }), r1)[0]).toContain('[compression check]')
    expect(r2.initialized).toBe(false)

    // Switch model -> resets cycle, clears notice/success history, refreshes reading (and re-evaluates L2 first check).
    recordCompletedStep(r1, 1, 1)
    expect(decideNotices(makeL2Snapshot(base.snapshot, { total: 102_000, model: 'm2', B: 160_000 }), r1)[0]).toContain('[compression check]')
    expect(r1.recentU).toEqual([102_000])
    expect(r1.lastSuccessStep).toBeNull()

    // Switch budget in L1 -> refreshes single reading line and clears prior trend samples.
    recordCompletedStep(r1, 1, 2)
    expect(decideNotices(makeL2Snapshot(base.snapshot, { total: 80_000, model: 'm2', B: 200_000 }), r1)).toEqual(['[context: 80K/200K]'])
    expect(r1.recentU).toEqual([80_000])
    expect(r1.lastNoticeStep).toBeNull()

    // Restored session with prior history refreshes reading once even below 5%.
    const restored = runtimeOf(createSession('a14-restored'))
    const restoredSnap: AccSnapshot = { ...makeL2Snapshot(base.snapshot, { total: 4_000, U: 4_000, A: 0, compressible: false }), hasPriorHistory: true }
    expect(decideNotices(restoredSnap, restored)).toEqual(['[context: 4K/160K]'])
    expect(decideNotices(restoredSnap, restored)).toEqual([])
  })

  it('detects provider change for the same model name and resets trend and cycle state (P2-3)', () => {
    const base = fixture()
    const rt = runtimeOf(createSession('p2-3-provider'))
    const makeSnap = (provider: string, total: number): AccSnapshot => ({
      ...makeL2Snapshot(base.snapshot, { total, U: total, model: 'same-model', B: 160_000 }),
      provider,
    })
    expect(decideNotices(makeSnap('provider-a', 102_000), rt)[0]).toContain('[compression check]')
    recordCompletedStep(rt, 1, 1)
    expect(decideNotices(makeSnap('provider-a', 110_000), rt)).toEqual(['[context: 110K/160K]'])
    expect(rt.recentU).toEqual([102_000, 110_000])

    recordCompletedStep(rt, 1, 2)
    const switched = decideNotices(makeSnap('provider-b', 110_000), rt)
    expect(switched[0]).toContain('[compression check]')
    expect(rt.lastProvider).toBe('provider-b')
    expect(rt.recentU).toEqual([110_000])
    expect(rt.lastNoticeStep).toBe(2)
  })

  it('keeps runtime unchanged until planNotices().commit() runs, and makes commit idempotent (P2-1)', () => {
    const base = fixture()
    const rt = runtimeOf(createSession('p2-1-commit'))
    rt.pendingPostCompressRefresh = 'success'
    const plan = planNotices(makeL2Snapshot(base.snapshot, { total: 102_000, U: 102_000 }), rt, { stepKey: '1:1' })
    expect(plan.texts).toEqual(['[context: 102K/160K]'])
    expect(rt.pendingPostCompressRefresh).toBe('success')
    expect(rt.lastReadingU).toBe(0)
    expect(rt.hintCount).toBe(0)
    expect(rt.lastPreStepKey).toBeNull()
    expect(rt.recentU).toEqual([])

    plan.commit()
    expect(rt.pendingPostCompressRefresh).toBeNull()
    expect(rt.lastReadingU).toBe(102_000)
    expect(rt.hintCount).toBe(1)
    expect(rt.lastPreStepKey).toBe('1:1')
    expect(rt.recentU).toEqual([102_000])

    plan.commit()
    expect(rt.hintCount).toBe(1)
  })

  it('defers forcedState transitions (forced, failures, ultimatumShown, compressedThisStep) until planNotices().commit() runs (P2-1)', () => {
    const base = fixture()
    const rt = runtimeOf(createSession('p2-1-forced-state'))
    Object.assign(rt, { forced: false, failures: 0, ultimatumShown: true, compressedThisStep: true })
    const snapshot = atTotal(base.snapshot, p.l3 + 1)
    const plan = planNotices(snapshot, rt, {
      stepKey: '2:1',
      forcedState: {
        forced: true,
        failures: 1,
        ultimatumShown: false,
        compressedThisStep: false,
      },
    })
    expect(plan.texts).toHaveLength(2)
    expect(plan.texts[0]).toContain('Forced strong compression')
    expect(rt).toMatchObject({
      forced: false,
      failures: 0,
      ultimatumShown: true,
      compressedThisStep: true,
      manifest: null,
      hintCount: 0,
      lastPreStepKey: null,
    })

    plan.commit()
    expect(rt).toMatchObject({
      forced: true,
      failures: 1,
      ultimatumShown: false,
      compressedThisStep: false,
      hintCount: 2,
      lastPreStepKey: '2:1',
    })
    expect(rt.manifest).not.toBeNull()

    plan.commit()
    expect(rt.hintCount).toBe(2)
  })

  it('injects a fresh forced notice on every request while forced', () => {
    const { snapshot, runtime } = fixture()
    runtime.forced = true
    const first = decideNotices(atTotal(snapshot, p.l1 + 1), runtime)
    expect(first).toHaveLength(2)
    expect(first[0]).toContain('compress=strong')
    expect(first[0]).toContain('Forced strong compression')
    expect(first[1]).toContain('b1 |')
    if (runtime.manifest === null) throw new Error('fixture: no manifest')
    runtime.manifest.consumed = true
    expect(decideNotices(atTotal(snapshot, p.l1 + 1), runtime)).toHaveLength(2)
    expect(runtime.manifest.consumed).toBe(false)
  })

  it('clears a forced round and its failure streak once the total is back at or below L1', () => {
    const { snapshot, runtime } = fixture()
    Object.assign(runtime, { forced: true, failures: 2, ultimatumShown: true })
    const out = decideNotices(atTotal(snapshot, p.l1), runtime)
    expect(out.every(text => !text.includes('Forced strong compression') && !text.includes('Final notice'))).toBe(true)
    expect(runtime).toMatchObject({ forced: false, failures: 0, ultimatumShown: false })
  })
})

describe('compressContext', () => {
  function run(fixture: Fixture, keep: string[], summary = 'folded', forced = false, snapshot = fixture.snapshot): string {
    return compressContext(fixture.session, fixture.fold, snapshot, fixture.runtime, keep, summary, forced)
  }

  it('rejects in the documented order without touching the log or the manifest', () => {
    const current = fixture()
    const { session, runtime, snapshot } = current
    const before = session.snapshotEvents().length
    const rejected = (keep: string[], summary: string, code: string, message: RegExp): void => {
      let thrown: unknown
      try {
        run(current, keep, summary)
      } catch (error) {
        thrown = error
      }
      expect(thrown).toMatchObject(failure(code))
      expect((thrown as AccCompactionError).message).toMatch(message)
      expect(session.snapshotEvents().length).toBe(before)
    }
    rejected([], 'x', 'ACC_NO_MANIFEST', /call context_status to get one/)
    armed(snapshot, runtime)
    if (runtime.manifest === null) throw new Error('fixture: no manifest')
    runtime.manifest.consumed = true
    rejected([], 'x', 'ACC_MANIFEST_CONSUMED', /already consumed/)
    expect(runtime.manifest.consumed).toBe(true)
    armed(snapshot, runtime)
    rejected(['b999', 'abc'], 'x', 'ACC_INVALID_KEEP', /Valid candidates: b1, b3, b4, b6, b7/)
    // b10 是受保护的当前 turn 输入：仍然活跃，但 keep 不得包含它。
    rejected(['b10'], 'x', 'ACC_INVALID_KEEP', /b10 \(protected tail\)/)
    armed(snapshot, runtime)
    rejected(LISTED, 'fine', 'ACC_SUMMARY_OVER_BUDGET', /keep covers the entire manifest/)
    rejected(['b1', 'b1'], '   ', 'ACC_EMPTY_SUMMARY', /summary must not be empty/)
    expect(runtime.manifest.consumed).toBe(false)
    expect(candidatesOf(snapshot)).toEqual(LISTED)
  })

  it('reports the zero summary budget when a later round has no candidate left', () => {
    const current = fixture()
    const { session, runtime } = current
    armed(current.snapshot, runtime)
    // 保留 b1 并压缩其余候选。
    run(current, ['b1'], 'first summary')
    const nextSnapshot = takeSnapshot(session, foldOf(session), current.config, null, ROUTE)
    armed(nextSnapshot, runtime)
    const before = session.snapshotEvents().length
    expect(() => compressContext(session, foldOf(session), nextSnapshot, runtime, ['b1'], 'next', false))
      .toThrow(expect.objectContaining(failure('ACC_SUMMARY_OVER_BUDGET')))
    expect(session.snapshotEvents().length).toBe(before)
  })

  it('lets a with-tools ACC tool group take its unlisted reasoning with it', () => {
    const resolved = resolveConfig(budget(Object.assign({
      ...FIXED_UNITS,
      thinkingMode: 'with-tools',
      l1: 0,
      l2: 100_000,
      l3: 200_000,
      target: 100_000,
      minCompress: 1,
      summaryBudgetMax: 8,
      tailTurns: 0,
      tailTokens: 0,
      tailUserMessages: 0,
    })))
    const session = createSession('with-tools-runtime')
    writeSystem(session)
    writeTurn(session, 1, { prompt: bulk('p', 100), reasoning: bulk('k', 50), text: bulk('t', 100), tools: [['context_status', 'dashboard']] })
    const fold = foldOf(session)
    const snapshot = takeSnapshot(session, fold, resolved, null, ROUTE)
    const runtime = runtimeOf(session)
    runtime.manifest = freshManifest(snapshot)
    expect(snapshot.view.candidates.map(block => block.ref.part)).not.toContain('reasoning')
    const result = compressResult.parse(JSON.parse(compressContext(session, fold, snapshot, runtime, [], 'folded', false)))
    expect(result.ok).toBe(true)
    const after = session.deriveMessages()
    expect(after.some(message => message.role === 'assistant'
      && message.content.some(block => block.type === 'reasoning' || block.type === 'tool-call'))).toBe(false)
    expect(after.some(message => message.role === 'tool')).toBe(false)
  })

  it('rejects a keep set over target', () => {
    const current = fixture({ target: 150 })
    armed(current.snapshot, current.runtime)
    const before = current.session.snapshotEvents().length
    expect(() => run(current, ['b1', 'b3'])).toThrow(/keep \(\d+ tokens\) > target 150/)
    expect(() => run(current, ['b1', 'b3'])).toThrow(expect.objectContaining(failure('ACC_OVER_TARGET')))
    expect(current.session.snapshotEvents().length).toBe(before)
  })

  it('allows an empty keep when the protected tail alone exceeds target', () => {
    const current = fixture({ target: 0 })
    armed(current.snapshot, current.runtime)
    expect(() => run(current, ['b1'])).toThrow(/keep \(\d+ tokens\) > target 0/)
    expect(compressResult.parse(JSON.parse(run(current, [])))).toMatchObject({ ok: true, kept: { blocks: 0 } })
  })

  it('does not count the protected tail toward target', () => {
    const probe = fixture()
    const keepTokens = probe.snapshot.view.candidates.find(block => block.number === 1)?.tokens ?? 0
    const protectedTokens = probe.snapshot.view.protectedBlocks.reduce((sum, block) => sum + block.tokens, 0)
    expect(protectedTokens).toBeGreaterThan(0)
    const tight = fixture({ target: keepTokens - 1 })
    armed(tight.snapshot, tight.runtime)
    expect(() => run(tight, ['b1'])).toThrow(/keep \(\d+ tokens\) > target/)
    const exact = fixture({ target: keepTokens })
    armed(exact.snapshot, exact.runtime)
    expect(compressResult.parse(JSON.parse(run(exact, ['b1'])))).toMatchObject({ ok: true, kept: { blocks: 1 } })
  })

  it('rejects a summary over the round budget, then a round with nothing to fold', () => {
    const current = fixture({ summaryBudgetMax: 30 })
    armed(current.snapshot, current.runtime)
    expect(() => run(current, ['b1'], 'x'.repeat(400))).toThrow(/summary is \d+ tokens, over the budget 30 = min\(\(compressed \d+ \+ merged old summaries 0\) \/ 3, 30\); shorten it\./)
    expect(() => run(current, ['b1'], 'x'.repeat(400))).toThrow(expect.objectContaining(failure('ACC_SUMMARY_OVER_BUDGET')))
    expect(current.runtime.manifest?.consumed).toBe(false)
  })

  it('rejects a stale manifest when a listed block becomes protected or leaves candidates (P1)', () => {
    const current = fixture({ tailTurns: 1 })
    const { session, runtime, snapshot } = current
    statusText(snapshot, runtime, false)
    const before = session.snapshotEvents().length

    // 扩大尾部保护范围（同时抬高 tailTokens，因为保护尾按 turn 与 token 任一先触发停止），令 turn 3 块进入保护区。
    const widerConfig = resolveConfig(budget(Object.assign({
      l1: 200,
      l2: 400,
      l3: 600,
      ...FIXED_UNITS,
      minCompress: 50,
      tailTurns: 2,
      tailTokens: 1_000,
      tailUserMessages: 0,
    })))
    const widerSnapshot = takeSnapshot(session, foldOf(session), widerConfig, null, ROUTE)
    expect(() => compressContext(session, foldOf(session), widerSnapshot, runtime, [], 'should fail', false))
      .toThrow(expect.objectContaining(failure('ACC_MANIFEST_STALE')))
    expect(session.snapshotEvents().length).toBe(before)

    // 刷新清单后可正常提交。
    statusText(widerSnapshot, runtime, false)
    const ok = compressResult.parse(JSON.parse(compressContext(session, foldOf(session), widerSnapshot, runtime, [], 'refreshed', false)))
    expect(ok.ok).toBe(true)

    // reasoning 块在 independent 下入清单，切到 with-tools 后不再是候选 -> 也拒绝 ACC_MANIFEST_STALE。
    const s2 = createSession('p1-with-tools')
    writeSystem(s2)
    writeTurn(s2, 1, { prompt: bulk('u', 100), reasoning: bulk('r', 120), text: bulk('t', 100), tools: [['read', bulk('o', 120)]] })
    writeTurn(s2, 2, { prompt: 'tail' })
    const indConfig = resolveConfig(budget(Object.assign({ l1: 1, l2: 400, l3: 600, ...FIXED_UNITS, tailTurns: 1, tailTokens: 0, tailUserMessages: 0, thinkingMode: 'independent' })))
    const wtConfig = resolveConfig(budget(Object.assign({ l1: 1, l2: 400, l3: 600, ...FIXED_UNITS, tailTurns: 1, tailTokens: 0, tailUserMessages: 0, thinkingMode: 'with-tools' })))
    const rt2 = runtimeOf(s2)
    statusText(takeSnapshot(s2, foldOf(s2), indConfig, null, ROUTE), rt2, false)
    const wtSnap = takeSnapshot(s2, foldOf(s2), wtConfig, null, ROUTE)
    expect(() => compressContext(s2, foldOf(s2), wtSnap, rt2, [], 'stale reasoning', false))
      .toThrow(expect.objectContaining(failure('ACC_MANIFEST_STALE')))
  })

  it('commits one batch, consumes the manifest, and clears the forced state', () => {
    const current = fixture()
    const { session, runtime, snapshot } = current
    armed(snapshot, runtime)
    statusText(snapshot, runtime, true)
    runtime.hintCount = 2
    runtime.anchor = { ...ROUTE, seq: 2, promptTokens: 2000, local: 2000 }
    const before = session.snapshotEvents().length
    Object.assign(runtime, { forced: true, failures: 2, fallbackSteps: 2, ultimatumShown: true, overflowed: true })
    const text = run(current, ['b1'], 'folded state', true)
    const result = compressResult.parse(JSON.parse(text))
    expect(result).toMatchObject({
      ok: true,
      method: 'strong',
      forced: true,
      compressed: { blocks: 4, tokens: FOLDED_TOKENS },
      kept: { blocks: 1, tokens: PROMPT_TOKENS },
      tier: 'none',
      countedAsSuccess: true,
    })
    expect(result.projectedTokensAfter).toBeLessThan(result.compressed.tokens + 2_000)
    expect(result).not.toHaveProperty('warning')
    // 声明、摘要、空节点在同一次提交里：日志只多出一组连续事件。
    expect(session.snapshotEvents().slice(before).map(event => event.type)).toEqual([
      ACC_COMPRESS_RECORD_TYPE, 'user/message', 'developer/message',
    ])
    // 压缩记录带上状态面板与提示次数的遥测，成功后计数清零。
    const declared = session.snapshotEvents().slice(before).find(event => event.type === ACC_COMPRESS_RECORD_TYPE)
    if (declared === undefined) throw new Error('fixture: compression record missing')
    const data = accCompressDataSchema.parse(pluginRecordOf(declared)?.data)
    expect(data).toMatchObject({ hints: 2, decision: { turn: current.fold.turn, step: current.fold.step, anchorSeq: 2 } })
    expect(data.statusTokens).toBeGreaterThan(0)
    expect(runtime).toMatchObject({
      lastStatusTokens: null,
      hintCount: 0,
      compressedThisStep: true,
      failures: 0,
      fallback: false,
      fallbackSteps: 0,
      overflowed: false,
      forced: false,
      ultimatumShown: false,
    })
    expect(runtime.manifest?.consumed).toBe(true)
    const derived = session.deriveMessages().map(message => message.content.map(block => block.type === 'text' ? block.text : block.type).join(''))
    expect(derived.some(text => text.includes('folded state'))).toBe(true)
    expect(derived.some(text => text.startsWith('a' + 'x'))).toBe(true)
    expect(derived.some(text => text.startsWith('B'))).toBe(false)
    expect(foldOf(session)).toMatchObject({ broken: false, expect: 0 })
    expect(() => run(current, ['b1'])).toThrow(expect.objectContaining(failure('ACC_MANIFEST_CONSUMED')))
  })

  it('allows an undersized fold with a warning at L2, but not as success at L3', () => {
    const low = fixture({ minCompress: 2_000 })
    const lowSnapshot = atTotal(low.snapshot, p.l2 + 1)
    armed(lowSnapshot, low.runtime)
    const warned = compressResult.parse(JSON.parse(compressContext(
      low.session,
      low.fold,
      lowSnapshot,
      low.runtime,
      LISTED.slice(0, 1),
      'folded',
      false,
    )))
    expect(warned).toMatchObject({ countedAsSuccess: false, warning: `compressed ${FOLDED_TOKENS} tokens is under minCompress 2000; allowed with warning at L2 tier.` })
    expect(low.runtime.compressedThisStep).toBe(false)

    const high = fixture({ minCompress: 2_000 })
    const highSnapshot = atTotal(high.snapshot, p.l3 + 1)
    armed(highSnapshot, high.runtime)
    high.runtime.forced = true
    const final = compressResult.parse(JSON.parse(compressContext(
      high.session,
      high.fold,
      highSnapshot,
      high.runtime,
      LISTED.slice(0, 1),
      'folded',
      false,
    )))
    expect(final).toMatchObject({ countedAsSuccess: false, method: 'strong' })
    expect(final).not.toHaveProperty('warning')
    expect(high.runtime.forced).toBe(true)
  })

  it('counts a full-manifest fold as success when the manifest itself is under minCompress', () => {
    const manifestTokens = freshManifest(fixture().snapshot).blocks.reduce((sum, block) => sum + block.tokens, 0)
    const current = fixture({ minCompress: manifestTokens * 2 })
    const snapshot = atTotal(current.snapshot, p.l3 + 1)
    armed(snapshot, current.runtime)
    current.runtime.forced = true
    const final = compressResult.parse(JSON.parse(compressContext(
      current.session,
      current.fold,
      snapshot,
      current.runtime,
      [],
      'folded',
      true,
    )))
    expect(final).toMatchObject({ countedAsSuccess: true, method: 'strong', tier: 'L2' })
    expect(current.runtime.forced).toBe(false)
  })

  it('counts a fold that drops the total to tier none as success even under minCompress', () => {
    const current = fixture({ l1: 1.5, l2: 4, l3: 5, minCompress: 1_500 })
    armed(current.snapshot, current.runtime)
    Object.assign(current.runtime, { forced: true, failures: 2, ultimatumShown: true })
    const final = compressResult.parse(JSON.parse(compressContext(
      current.session,
      current.fold,
      current.snapshot,
      current.runtime,
      LISTED.slice(0, 1),
      'folded',
      true,
    )))
    expect(final).toMatchObject({ countedAsSuccess: true, tier: 'none' })
    expect(current.runtime).toMatchObject({ forced: false, failures: 0, ultimatumShown: false })
  })

  it('allows a pure strong reset that folds the frozen prefix', () => {
    const current = fixture()
    const { session, runtime } = current
    armed(current.snapshot, runtime)
    // 第一次压缩保留最早的一条输入，它成为摘要之前的冻结区。
    run(current, ['b1'], 'first')
    const fold = foldOf(session)
    const snapshot = takeSnapshot(session, fold, current.config, null, ROUTE)
    const oldSummary = session.surface.nodes[2]
    if (oldSummary === undefined) throw new Error('fixture: no summary')
    armed(snapshot, runtime)
    const text = compressContext(session, fold, { ...snapshot, plan: { tier: 'L1', method: 'strong', pendingStrong: true } }, runtime, candidatesOf(snapshot), 'second', false)
    expect(JSON.parse(text)).toMatchObject({ ok: true, method: 'strong', compressed: { blocks: 1, tokens: PROMPT_TOKENS }, kept: { blocks: 0, tokens: 0 } })
    const declared = session.snapshotEvents().findLast(event => event.type === ACC_COMPRESS_RECORD_TYPE)
    const record = declared === undefined ? undefined : pluginRecordOf(declared)
    if (record === undefined) throw new Error('fixture: no declaration')
    expect(accCompressDataSchema.parse(record.data)).toMatchObject({ method: 'strong', supersedes: [oldSummary], depth: 2 })
    // 旧摘要与它后面的空节点被同一个空节点接替。
    expect(session.surface.nodes).toEqual([0, 28, 29, 16, 20])
    const derived = session.deriveMessages().map(message => message.content.map(block => block.type === 'text' ? block.text : block.type).join(''))
    expect(derived).toHaveLength(4)
    expect(derived[1]).toContain('second')
  })

  it('counts superseded summary tokens toward minCompress and tokensAfter on a pure strong reset', () => {
    const current = fixture({ minCompress: 200 })
    const { session, runtime } = current
    armed(current.snapshot, runtime)
    // 不保留任何块，产生一份大摘要（无非摘要冻结块）。
    run(current, [], bulk('SUMMARY_OLD ', 220))
    writeTurn(session, 5, { prompt: bulk('d', 300), text: bulk('D', 300) })
    const fold = foldOf(session)
    const snapshot = atTotal(takeSnapshot(session, fold, current.config, null, ROUTE), 3_000)
    const oldZoneTokens = snapshot.view.zoneTokens
    expect(oldZoneTokens).toBeGreaterThanOrEqual(200)
    armed(snapshot, runtime)
    runtime.forced = true
    // 全部当前候选进 keep，强压缩纯重置只折叠旧摘要。
    const text = compressContext(
      session,
      fold,
      { ...snapshot, plan: { tier: 'L3', method: 'strong', pendingStrong: true } },
      runtime,
      candidatesOf(snapshot),
      'short reset',
      true,
    )
    const result = compressResult.parse(JSON.parse(text))
    const declared = session.snapshotEvents().findLast(event => event.type === ACC_COMPRESS_RECORD_TYPE)
    const record = declared === undefined ? undefined : pluginRecordOf(declared)
    if (record === undefined) throw new Error('fixture: no declaration')
    expect(result).toMatchObject({
      ok: true,
      method: 'strong',
      forced: true,
      compressed: { blocks: 0, tokens: 0 },
      countedAsSuccess: true,
      projectedTokensAfter: 3_000 - oldZoneTokens + accCompressDataSchema.parse(record.data).summaryTokens,
    })
    expect(runtime.forced).toBe(false)
  })

  it('wraps a write the session rejects and leaves the manifest unconsumed', () => {
    const current = fixture()
    const { session, runtime } = current
    armed(current.snapshot, runtime)
    const spy = vi.spyOn(session, 'append').mockImplementationOnce(() => {
      throw new Error('surface rejected')
    })
    let thrown: unknown
    try {
      run(current, ['b1'])
    } catch (error) {
      thrown = error
    }
    spy.mockRestore()
    expect(thrown).toMatchObject({ ...failure('ACC_INVARIANT_VIOLATED'), message: "acc: the session rejected this compression's writes: surface rejected" })
    expect((thrown as AccCompactionError).cause).toMatchObject({ message: 'surface rejected' })
    expect(runtime.manifest?.consumed).toBe(false)
  })
})

function candidatesOf(snapshot: AccSnapshot): string[] {
  return snapshot.manifest.numbers.map(number => `b${number}`)
}
