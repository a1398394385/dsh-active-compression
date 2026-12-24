/**
 * ACC 的会话运行态：当轮清单、锚点、强制轮与后备的易失状态，以及两个工具的执行体。
 *
 * 运行态只在内存里。可恢复的事实（surface 副本、短号、存活摘要）由日志折叠重建；
 * 失败计数与强制轮是重试策略，不跨重启保存。
 *
 * @module
 */

import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import {
  ARCHIVE_MIN_CHARS,
  extractArchiveBrief,
  extractArchiveIntent,
  formatArchiveStub,
  renderArchiveSection,
  toolResultPlainText,
  type AccArchiveEntry,
  type PriorArchiveSummary,
} from './archive.ts'
import { ACC_COMPRESS_RECORD_TYPE, type AccCompressData } from './projection.ts'
import {
  ACC_TOOL_NAMES,
  buildView,
  pairToolEntries,
  renderManifest,
  type AccBlock,
  type AccManifest,
  type AccPricing,
  type AccView,
} from './blocks.ts'
import { createUserMessage, type ToolCallBlock } from '@deepseek-ai/dsh-llm'
import { paramsFor, type AccRuntimeParams, type ResolvedConfig } from './config.ts'
import { computeEconomics, type AccEconomics } from './economics.ts'
import { AccCompactionError } from './error.ts'
import {
  renderContextReading,
  renderEphemeral,
  renderFirstCheckNotice,
  renderPeriodicCheckNotice,
  renderPressureNotice,
  renderStatus,
  renderStatusHeader,
  type AccStatusFields,
} from './hint.ts'
import { contextWindowOf, createPricing, totalTokens, type AccAnchor, type ModelRoute } from './measure.ts'
import { resolveIngressArchiveEntry } from './ingress.ts'
import type { PricingLookup } from './pricing.ts'
import {
  computeRoundPlan,
  computeSummaryBudget,
  computeTier,
  zoneLimitTokens,
  type AccRoundPlan,
} from './plan.ts'
import type { AccFoldState } from './rebuild.ts'
import { CHECKPOINT_PREAMBLE, STUB_RESULT_TEXT, blockId, planWrites } from './surface-writes.ts'

/** 连续多少个强制 step 失败后放弃强制、交给原生兜底。 */
export const ACC_MAX_FORCED_FAILURES = 3

/** 未发生真实溢出时，原生后备连续未触发压缩多少步后自动退出冷却、恢复 ACC 判定。 */
export const ACC_FALLBACK_COOLDOWN_STEPS = 3

const READING_DELTA_DENOMINATOR = 20
const OPPORTUNITY_DELTA_DENOMINATOR = 10
const OPPORTUNITY_MIN_STEPS = 3
const HIGH_RISK_HEADROOM_DENOMINATOR = 20
const HIGH_RISK_COOLDOWN_STEPS = 3
const REENTRY_DEBOUNCE_STEPS = 3
const RECENT_SUCCESS_SKIP_MAX_STEPS = 2
const L2_INTERVAL_EARLY = 8
const L2_INTERVAL_MID = 5
const L2_INTERVAL_LATE = 3
const TREND_SAMPLE_WINDOW = 4

/** 当轮清单：`context_status` 最近一次返回的候选块。 */
export interface AccManifestState {
  /** 清单里的块。 */
  blocks: readonly AccBlock[]
  /** 是否已被一次 `compress_context` 提交消费。 */
  consumed: boolean
}

/** 一个会话的易失运行态。 */
export interface AccRuntime {
  /** 当轮清单；尚未生成时为 `null`。 */
  manifest: AccManifestState | null
  /** 最近一次用量采样；尚无采样时为 `null`。 */
  anchor: AccAnchor | null
  /** 会话内已实际完成的 assistant 工作步数（跨 turn 累计，按 turn:step 去重）。 */
  completedSteps: number
  /** 已计入 `completedSteps` 的 `turn:step` 身份集合。 */
  countedAssistantSteps: Set<string>
  /** 最近一次已提交提醒决策的 `turn:step` 键，防止同一步重复注入。 */
  lastPreStepKey: string | null
  /** 是否已完成首次推理前基线初始化。 */
  initialized: boolean
  /** 最近一次实际送达给模型的读数 U；新会话初始为 0。 */
  lastReadingU: number
  /** 最近一次判定使用的有效 L3 预算 B。 */
  lastBudget: number | null
  /** 最近一次判定使用的模型 provider。 */
  lastProvider: string | undefined
  /** 最近一次判定使用的模型标识。 */
  lastModel: string | undefined
  /** 最近 4 个连续、同口径的推理前 U 样本。 */
  recentU: number[]
  /** 压缩已落盘但尚未在下一次推理前刷新的标记。 */
  pendingPostCompressRefresh: 'success' | 'minor' | null
  /** 原生压缩刚完成、等待下一次推理前重置基线的标记。 */
  pendingNativeReset: boolean
  /** 当前是否处于一个 L2 周期内。 */
  inL2Cycle: boolean
  /** 当前 L2 周期是否已完成首次唤醒（含近期成功跳过）。 */
  l2FirstAwakened: boolean
  /** 最近一次常规纠偏或达标压缩对应的已完成步数（周期/新增机会计时起点）。 */
  lastCorrectionStep: number | null
  /** 最近一次实际发送普通纠偏或高风险提醒对应的已完成步数（用于重入区防抖）。 */
  lastNoticeStep: number | null
  /** 最近一次达标压缩对应的已完成步数。 */
  lastSuccessStep: number | null
  /** 最近一次纠偏或压缩后的可压缩机会基线 A0。 */
  opportunityBaselineA: number | null
  /** 最近一次发送高风险预警对应的已完成步数。 */
  lastHighRiskStep: number | null
  /** 最近一次 `context_status` 查询发生时的已完成步数。 */
  lastStatusQueryStep: number | null
  /** 是否已送达 L3 通牒；下一步进入强制。 */
  ultimatumShown: boolean
  /** 下一个请求是否处于强制轮。 */
  forced: boolean
  /** 强制 step 的连续失败次数。 */
  failures: number
  /** 是否已把压缩交给后备。 */
  fallback: boolean
  /** 非溢出状态下进入后备后已连续经过的冷却步数，用于到期恢复 ACC。 */
  fallbackSteps: number
  /** 自进入后备以来是否发生过真实的上下文溢出。 */
  overflowed: boolean
  /** 最近一次 `context_status` 返回文本的估算 token；尚无调用时为 `null`。 */
  lastStatusTokens: number | null
  /** 自上次成功压缩以来注入的提示条数。 */
  hintCount: number
  /** 当前 step 是否已有一次成功压缩。 */
  compressedThisStep: boolean
  /** 写坏是否已报过错，避免每次请求重复报错。 */
  reported: boolean
}

/** 一次判定用的完整快照。 */
export interface AccSnapshot {
  /** 块视图。 */
  view: AccView
  /** 本轮的档位参数。 */
  params: AccRuntimeParams
  /** 完整请求总量的判定值 T。 */
  total: number
  /** 本次推理前估计占用 U = T + incomingTokens。 */
  usageTokens: number
  /** 当轮实际可处理机会量 A（已列候选块 + strong 时旧摘要区）。 */
  opportunityTokens: number
  /** 当前是否满足普通纠偏的可压缩条件且摘要预算允许非空摘要。 */
  compressible: boolean
  /** 会话表面是否已有历史 assistant 或摘要（用于重载/恢复首次刷新识别）。 */
  hasPriorHistory: boolean
  /** 档位与本次压缩方式。 */
  plan: AccRoundPlan
  /** 当轮清单的渲染结果。 */
  manifest: AccManifest
  /** 把全部候选压掉并写入一份摘要后的总量估计。 */
  projected: number
  /** 本次快照绑定的模型计价器。 */
  pricing: AccPricing
  /** 本次快照对应的模型 provider。 */
  provider: string | undefined
  /** 本次快照对应的模型标识。 */
  model: string | undefined
  /** 按实际入围清单与写入语义估算的净节省 token。 */
  netSavingsTokens: number
  /** 本次快照的压缩经济性评估（仅常规回本轮数）。 */
  economics: AccEconomics
}

/** `takeSnapshot` 的可选判定上下文；省略时经济性退回中性默认值。 */
export interface TakeSnapshotOptions {
  readonly pricingLookup?: PricingLookup | undefined
  readonly nowMs?: number | undefined
  readonly incomingTokens?: number | undefined
}

const runtimes = new WeakMap<Session, AccRuntime>()

/**
 * 取会话的运行态，没有时按初始值建立。
 * @param session - 目标会话。
 * @returns 该会话的运行态。
 */
export function runtimeOf(session: Session): AccRuntime {
  let runtime = runtimes.get(session)
  if (runtime === undefined) {
    runtime = {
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
    }
    runtimes.set(session, runtime)
  }
  return runtime
}

/**
 * 记录一个已实际完成的 assistant 工作步，按会话内 `turn:step` 身份去重。
 * @param runtime - 会话运行态。
 * @param turn - turn 号。
 * @param step - step 号。
 * @returns 首次计入返回 `true`，重复返回 `false`。
 */
export function recordCompletedStep(runtime: AccRuntime, turn: number, step: number): boolean {
  const key = `${turn}:${step}`
  if (runtime.countedAssistantSteps.has(key)) return false
  runtime.countedAssistantSteps.add(key)
  runtime.completedSteps += 1
  return true
}

/**
 * 为一次判定取快照：折叠状态、块视图、总量、档位与清单。
 * @param session - 被测量的会话。
 * @param fold - 该会话的折叠状态。
 * @param config - 已解析配置。
 * @param anchor - 最近一次用量采样。
 * @param selection - 本次判定对应的模型路由。
 * @param forced - 本轮按强制轮的渲染头部计价（普通轮传 `false`）。
 * @returns 快照。
 * @throws {@link AccCompactionError} `ACC_DEGRADED`：会话的压缩写入组不完整。
 */
/** 为非 L3 非强制状态行在清单预算分配阶段预留的保守最大长度，避免迭代震荡。 */
const MAX_ECONOMICS_ROW_RESERVE = ' breakeven=99999t'

interface CompressionEffectEstimate {
  readonly summaryOutputTokens: number
  readonly netSavingsTokens: number
  readonly suffixTokens: number
}

/**
 * 依据固定清单与真实压缩写入语义，单遍估算本次压缩的净节省、摘要开销与失效后缀 S：
 * - 区分 assistant 调用方整条移除 vs 部分保留（保留块与 tool-call 不算节省，且留存后缀）；
 * - 工具结果转残桩时扣除 `STUB_RESULT_TEXT` 占位开销；
 * - 摘要总占用包含 `<acc-summary ...>` 与 `CHECKPOINT_PREAMBLE` 固定包装 token。
 */
function estimateCompressionEffect(
  view: AccView,
  fold: AccFoldState,
  listedBlocks: readonly AccBlock[],
  method: 'normal' | 'strong',
  params: AccRuntimeParams,
  activePricing: AccPricing,
  archiveEnabled: boolean,
): CompressionEffectEstimate {
  const strong = method === 'strong'
  const targets = new Set(listedBlocks.map(block => blockId(block.ref.seq, block.ref.part)))
  if (strong) {
    for (const entry of view.entries.slice(0, view.zoneEdge + 1)) {
      for (const block of entry.blocks) targets.add(blockId(block.ref.seq, block.ref.part))
    }
  }
  const pairing = pairToolEntries(view.entries)
  const accCallIds = new Set(fold.accCallIds)
  const inAccCleanupScope = (index: number): boolean => index > view.zoneEdge || strong
  const accCallsToDrop = new Set<ToolCallBlock>()
  for (const [index, entry] of view.entries.entries()) {
    if (!inAccCleanupScope(index) || entry.message.role !== 'assistant') continue
    for (const block of entry.message.content) {
      if (block.type === 'tool-call' && ACC_TOOL_NAMES.has(block.name) && pairing.resultForCall.has(block)) {
        accCallsToDrop.add(block)
      }
    }
  }
  const callersToRemove = new Set<SessionSeq>()
  const removedToolSeqs = new Set<SessionSeq>()
  for (const [index, entry] of view.entries.entries()) {
    if (entry.message.role !== 'assistant') continue
    const reasoningFollowsTools = params.thinkingMode === 'with-tools'
      && !view.protectedIndices.has(index)
      && entry.message.content.some(block => block.type === 'tool-call')
    const dropReasoning = reasoningFollowsTools
      || entry.blocks.some(block => block.ref.part === 'reasoning' && targets.has(blockId(block.ref.seq, 'reasoning')))
    const dropText = entry.blocks.some(block => block.ref.part === 'text' && targets.has(blockId(block.ref.seq, 'text')))
    const rest = entry.message.content.filter((block) => {
      if (block.type === 'reasoning') return !dropReasoning
      if (block.type === 'text') return !dropText
      if (block.type === 'tool-call' && accCallsToDrop.has(block)) return false
      return true
    })
    const resultsLeave = rest.every((block) => {
      if (block.type !== 'tool-call') return true
      const result = pairing.resultForCall.get(block)
      if (result === undefined) return false
      return result.blocks.every(item => targets.has(blockId(item.ref.seq, item.ref.part)))
    })
    if (rest.every(block => block.type === 'tool-call') && resultsLeave) {
      callersToRemove.add(entry.node.seq)
      for (const block of entry.message.content) {
        if (block.type === 'tool-call') {
          const result = pairing.resultForCall.get(block)
          if (result !== undefined) removedToolSeqs.add(result.node.seq)
        }
      }
    }
  }
  const accResultSeqsToRemove = new Set<SessionSeq>()
  for (const [index, entry] of view.entries.entries()) {
    if (entry.message.role !== 'tool' || !inAccCleanupScope(index)) continue
    if (!pairing.callForResultSeq.has(entry.node.seq) && accCallIds.has(entry.message.toolCallId)) {
      accResultSeqsToRemove.add(entry.node.seq)
    }
  }

  const removedArchives: AccArchiveEntry[] = []
  const removedArchiveSeqs = new Set<SessionSeq>()
  const archivedSeqs: SessionSeq[] = []
  let firstChangedIdx = -1
  let suffixTokens = 0
  let reclaimedTokens = 0
  for (const [index, entry] of view.entries.entries()) {
    const dropped = entry.blocks.filter(block => targets.has(blockId(block.ref.seq, block.ref.part)))
    const inFrozen = strong && index <= view.zoneEdge
    let changed = false
    let surviving = entry.tokens
    let reclaimed = 0
    if (entry.message.role === 'system') {
      changed = false
      surviving = entry.tokens
    } else if (entry.message.role === 'assistant') {
      if (callersToRemove.has(entry.node.seq)) {
        changed = true
        surviving = 0
        reclaimed = entry.tokens
      } else if (dropped.length > 0) {
        changed = true
        const droppedTokens = dropped.reduce((sum, block) => sum + block.tokens, 0)
        surviving = Math.max(0, entry.tokens - droppedTokens)
        reclaimed = droppedTokens
      }
    } else if (entry.message.role === 'tool') {
      const paired = pairing.callForResultSeq.get(entry.node.seq)
      const isAcc = paired !== undefined ? ACC_TOOL_NAMES.has(paired.block.name) : accCallIds.has(entry.message.toolCallId)
      const isRemovedTool = accResultSeqsToRemove.has(entry.node.seq)
        || removedToolSeqs.has(entry.node.seq)
        || (dropped.length > 0 && paired === undefined)
      const isStubbedTool = !isRemovedTool && dropped.length > 0
      let archiveEntry: AccArchiveEntry | undefined
      if (
        (isRemovedTool || isStubbedTool)
        && !entry.node.stub
        && !isAcc
      ) {
        const plain = toolResultPlainText(entry.message)
        const fallbackCall = paired === undefined
          ? undefined
          : { name: paired.block.name, intent: extractArchiveIntent(paired.block.arguments) }
        const ingressArchive = resolveIngressArchiveEntry(
          fold,
          entry.node,
          plain,
          fallbackCall,
        )
        if (ingressArchive !== null) {
          archiveEntry = ingressArchive
        } else if (archiveEnabled && plain.length >= ARCHIVE_MIN_CHARS) {
          archiveEntry = {
            seq: entry.node.seq,
            toolName: fallbackCall?.name ?? 'tool',
            intent: fallbackCall?.intent ?? '',
            rawBytes: Buffer.byteLength(plain, 'utf8'),
            brief: extractArchiveBrief(plain),
          }
          archivedSeqs.push(archiveEntry.seq)
        }
      }
      if (isRemovedTool) {
        changed = true
        surviving = 0
        reclaimed = entry.tokens
        if (archiveEntry !== undefined && archiveEntry.toolName !== 'read' && !removedArchiveSeqs.has(archiveEntry.seq)) {
          removedArchives.push(archiveEntry)
          removedArchiveSeqs.add(archiveEntry.seq)
        }
      } else if (isStubbedTool) {
        changed = true
        const stubText = archiveEntry !== undefined ? formatArchiveStub(archiveEntry) : STUB_RESULT_TEXT
        surviving = activePricing.message({ ...entry.message, content: [{ type: 'text', text: stubText }] })
        reclaimed = entry.tokens - surviving
      }
    } else if (dropped.length > 0 || (inFrozen && entry.blocks.length === 0)) {
      changed = true
      surviving = 0
      reclaimed = entry.tokens
    }
    if (changed && firstChangedIdx === -1) firstChangedIdx = index
    if (firstChangedIdx !== -1) suffixTokens += surviving
    reclaimedTokens += reclaimed
  }

  const listedTokens = listedBlocks.reduce((sum, block) => sum + block.tokens, 0)
  const mergedZoneTokens = strong ? view.zoneTokens : 0
  const foldBaseTokens = listedTokens + mergedZoneTokens
  if (foldBaseTokens === 0) {
    return { summaryOutputTokens: 0, netSavingsTokens: 0, suffixTokens }
  }
  const summaryOutputTokens = Math.min(
    computeSummaryBudget(listedTokens, mergedZoneTokens, params),
    Math.max(400, Math.round(foldBaseTokens * 0.12)),
  )
  let depth = 1
  const previous = view.lastSummary?.message
  if (previous !== undefined && previous.role === 'user' && previous.source.kind === 'acc-summary') {
    depth = previous.source.depth + 1
  }
  const frozenBlockCount = strong
    ? view.entries.slice(0, view.zoneEdge + 1).reduce((sum, entry) => sum + entry.blocks.length, 0)
    : 0
  const unlistedPriorCount = strong
    ? fold.archivedSeqs.filter(seq => !removedArchiveSeqs.has(seq)).length
    : 0
  const priorArchive: PriorArchiveSummary | undefined = unlistedPriorCount > 0
    ? { priorCount: unlistedPriorCount, totalCount: new Set([...fold.archivedSeqs, ...archivedSeqs]).size }
    : undefined
  const archiveSection = renderArchiveSection(removedArchives, priorArchive)
  const wrapperText = [
    `<acc-summary depth="${depth}" method="${method}" blocks="${listedBlocks.length + frozenBlockCount}" tokens="${foldBaseTokens}">`,
    CHECKPOINT_PREAMBLE,
    '</acc-summary>',
    ...(archiveSection === '' ? [] : [archiveSection]),
  ].join('\n')
  const wrapperMessage = createUserMessage({
    content: [{ type: 'text', text: wrapperText }],
    source: { kind: 'acc-summary', depth, method },
  })
  const summaryTotalTokens = summaryOutputTokens + activePricing.message(wrapperMessage)
  const netSavingsTokens = Math.max(0, reclaimedTokens - summaryTotalTokens)
  return { summaryOutputTokens, netSavingsTokens, suffixTokens }
}

/**
 * 为一次判定取快照：折叠状态、块视图、总量、档位与清单。
 * @param session - 被测量的会话。
 * @param fold - 该会话的折叠状态。
 * @param config - 已解析配置。
 * @param anchor - 最近一次用量采样。
 * @param selection - 本次判定对应的模型路由。
 * @param forced - 本轮按强制轮的渲染头部计价（普通轮传 `false`）。
 * @param options - 可选定价查询器、当前时间戳与待发消息 token。
 * @returns 快照。
 * @throws {@link AccCompactionError} `ACC_DEGRADED`：会话的压缩写入组不完整。
 */
export function takeSnapshot(
  session: Session,
  fold: AccFoldState,
  config: ResolvedConfig,
  anchor: AccAnchor | null,
  selection: ModelRoute,
  forced = false,
  options?: TakeSnapshotOptions,
): AccSnapshot {
  if (fold.broken) {
    throw new AccCompactionError(
      `acc: session ${session.header.id} has an incomplete compression write group; ACC is disabled for this session`,
      'ACC_DEGRADED',
    )
  }
  const window = contextWindowOf(session, selection)
  const params = paramsFor(config, window)
  const activePricing = createPricing(selection?.model)
  const view = buildView(fold, session.deriveMessages(), activePricing, params)
  const total = totalTokens(session, anchor, selection, activePricing)
  const candidateTokens = view.candidates.reduce((sum, block) => sum + block.tokens, 0)
  const rawPlan = computeRoundPlan(total, params, { tokens: view.zoneTokens, limitTokens: zoneLimitTokens(window, params) })
  // 强制轮始终按 strong 执行，估算净节省与强压保活段必须使用同一有效方法。
  const plan: AccRoundPlan = forced ? { ...rawPlan, method: 'strong' } : rawPlan
  const projected = Math.max(0, total - candidateTokens + computeSummaryBudget(candidateTokens, 0, params))

  const baseFields: AccStatusFields = {
    tier: plan.tier,
    method: plan.method,
    pendingStrong: plan.pendingStrong,
    zoneTokens: view.zoneTokens,
    activeTokens: view.blocks.reduce((sum, block) => sum + block.tokens, 0),
    projectedTokens: projected,
    activeBlocks: view.blocks.length,
    // 上界只用来确定头部里豁免数字的宽度；真正的值在 manifest 渲染完成后由 statusFields 提供。
    exemptBlocks: view.candidates.length,
    manifestText: '',
  }
  const headerReserve = !forced && plan.tier !== 'L3' ? MAX_ECONOMICS_ROW_RESERVE : ''
  const reservedHeaderTokens = activePricing.text(
    `${renderStatusHeader(baseFields, params, forced)}${headerReserve}`,
  )
  const manifest = renderManifest(
    view.candidates,
    activePricing,
    Math.max(0, params.manifestRenderBudget - reservedHeaderTokens),
  )

  const nowMs = options?.nowMs ?? Date.now()
  const rates = options?.pricingLookup !== undefined && selection !== undefined
    ? options.pricingLookup.rateFor(selection.model, nowMs, total)
    : undefined
  const usageTokens = total + Math.max(0, options?.incomingTokens ?? 0)
  const byNumber = new Map(view.candidates.map(block => [block.number, block]))
  const listedBlocks = manifest.numbers.flatMap((num) => {
    const block = byNumber.get(num)
    return block === undefined ? [] : [block]
  })
  const listedTokens = listedBlocks.reduce((sum, block) => sum + block.tokens, 0)
  const mergedZoneTokens = plan.method === 'strong' ? view.zoneTokens : 0
  const opportunityTokens = listedTokens + mergedZoneTokens
  const hasActionableSource = listedBlocks.length > 0 || (plan.method === 'strong' && view.zoneTokens > 0)
  const compressible = hasActionableSource && computeSummaryBudget(listedTokens, mergedZoneTokens, params) > 0
  const hasPriorHistory = view.entries.some(entry => entry.message.role === 'assistant' || entry.summary)
  const effect = estimateCompressionEffect(
    view,
    fold,
    listedBlocks,
    plan.method,
    params,
    activePricing,
    config.losslessToolArchive,
  )
  const economics = computeEconomics({
    totalTokens: total,
    netSavingsTokens: effect.netSavingsTokens,
    summaryOutputTokens: effect.summaryOutputTokens,
    suffixTokens: effect.suffixTokens,
    rates,
  })

  return {
    view,
    params,
    total,
    usageTokens,
    opportunityTokens,
    compressible,
    hasPriorHistory,
    plan,
    manifest,
    projected,
    pricing: activePricing,
    provider: selection?.provider,
    model: selection?.model,
    netSavingsTokens: effect.netSavingsTokens,
    economics,
  }
}

/**
 * 把快照里纳入清单的候选块固定为当轮清单。
 * @param snapshot - 本轮快照。
 * @returns 新的清单状态。
 */
export function freshManifest(snapshot: AccSnapshot): AccManifestState {
  const listed = new Set(snapshot.manifest.numbers)
  return { blocks: snapshot.view.candidates.filter(block => listed.has(block.number)), consumed: false }
}

/**
 * 提示与状态面板共用的本轮状态字段。
 * @param snapshot - 本轮快照。
 * @returns 状态字段。
 */
export function statusFields(snapshot: AccSnapshot): AccStatusFields {
  const { view } = snapshot
  return {
    tier: snapshot.plan.tier,
    method: snapshot.plan.method,
    pendingStrong: snapshot.plan.pendingStrong,
    zoneTokens: view.zoneTokens,
    activeTokens: view.blocks.reduce((sum, block) => sum + block.tokens, 0),
    projectedTokens: snapshot.projected,
    activeBlocks: view.blocks.length,
    exemptBlocks: snapshot.manifest.exempt,
    manifestText: snapshot.manifest.text,
    breakevenTurns: snapshot.economics.breakevenTurns,
  }
}

/**
 * `context_status` 的返回文本，同时把本轮候选固定为当轮清单。
 * @param snapshot - 本轮快照。
 * @param runtime - 会话运行态。
 * @param forced - 是否处于强制轮。
 * @returns 状态面板文本。
 */
export function statusText(snapshot: AccSnapshot, runtime: AccRuntime, forced: boolean): string {
  runtime.manifest = freshManifest(snapshot)
  runtime.lastStatusQueryStep = runtime.completedSteps
  const text = renderStatus(statusFields(snapshot), snapshot.params, forced)
  runtime.lastStatusTokens = snapshot.pricing.text(text)
  return text
}

/** 短号 `bN` 的数值。 */
const SHORT_ID = /^b?(\d+)$/

/**
 * `compress_context` 的执行体：六步校验后一次批量提交，任一校验失败都不动日志、不消费清单。
 * @param session - 目标会话。
 * @param fold - 该会话的折叠状态。
 * @param snapshot - 本轮快照。
 * @param runtime - 会话运行态。
 * @param keep - 要保留原文的块短号。
 * @param summary - 模型写的摘要正文。
 * @param forced - 是否处于强制轮。
 * @param archiveEnabled - 是否为 ≥512 字符的被折叠工具结果写入无损回取索引与残桩墓碑。
 * @returns 提交结果的 JSON 文本。
 * @throws {@link AccCompactionError} 校验失败、被压集为空，或写入被会话拒绝。
 */
export function compressContext(
  session: Session,
  fold: AccFoldState,
  snapshot: AccSnapshot,
  runtime: AccRuntime,
  keep: readonly string[],
  summary: string,
  forced: boolean,
  archiveEnabled = false,
): string {
  const { params, view } = snapshot
  const manifest = runtime.manifest
  if (manifest === null) {
    throw new AccCompactionError('No compression manifest for this round — call context_status to get one.', 'ACC_NO_MANIFEST')
  }
  if (manifest.consumed) {
    throw new AccCompactionError('This round\'s manifest is already consumed; call context_status for the next round\'s manifest.', 'ACC_MANIFEST_CONSUMED')
  }
  const candidateByNumber = new Map(view.candidates.map(block => [block.number, block]))
  const protectedNumbers = new Set(view.protectedBlocks.map(block => block.number))
  const stale: string[] = []
  for (const block of manifest.blocks) {
    const live = candidateByNumber.get(block.number)
    if (live === undefined || live.ref.seq !== block.ref.seq || live.ref.part !== block.ref.part) {
      stale.push(
        protectedNumbers.has(block.number)
          ? `b${block.number} (protected tail)`
          : `b${block.number} (no longer a candidate)`,
      )
    }
  }
  if (stale.length > 0) {
    throw new AccCompactionError(
      forced
        ? `Stale compression manifest: ${stale.join(', ')} can no longer be compressed. Retry on the next step with the refreshed manifest.`
        : `Stale compression manifest: ${stale.join(', ')} can no longer be compressed. Call context_status to refresh the manifest, then retry compress_context.`,
      'ACC_MANIFEST_STALE',
    )
  }
  const byNumber = new Map(view.blocks.map(block => [block.number, block]))
  const kept: AccBlock[] = []
  const invalid: string[] = []
  for (const id of keep) {
    const matched = SHORT_ID.exec(id.trim())
    const number = matched === null ? undefined : Number(matched[1])
    const block = number === undefined ? undefined : byNumber.get(number)
    if (block === undefined || protectedNumbers.has(block.number)) invalid.push(id)
    else if (!kept.includes(block)) kept.push(block)
  }
  if (invalid.length > 0) {
    const reasons = invalid.map(id => {
      const matched = SHORT_ID.exec(id.trim())
      const number = matched === null ? undefined : Number(matched[1])
      if (number !== undefined && protectedNumbers.has(number)) return `b${number} (protected tail)`
      return `${id} (nonexistent)`
    })
    const valid = view.candidates.map(block => `b${block.number}`)
    throw new AccCompactionError(
      `keep contains invalid block ids: ${reasons.join(', ')}. Valid candidates: ${valid.length > 0 ? valid.join(', ') : '(none)'}.`,
      'ACC_INVALID_KEEP',
    )
  }
  const keptTokens = kept.reduce((sum, block) => sum + block.tokens, 0)
  if (keptTokens > params.target) {
    const over = keptTokens - params.target
    throw new AccCompactionError(
      `keep (${keptTokens} tokens) > target ${params.target}; reduce keep by ${over} more tokens.`,
      'ACC_OVER_TARGET',
    )
  }
  const body = summary.trim()
  if (body === '') {
    throw new AccCompactionError('summary must not be empty.', 'ACC_EMPTY_SUMMARY')
  }
  const keptNumbers = new Set(kept.map(block => block.number))
  const compressed = manifest.blocks.filter(block => !keptNumbers.has(block.number))
  const compressedTokens = compressed.reduce((sum, block) => sum + block.tokens, 0)
  const method = forced ? 'strong' : snapshot.plan.method
  // 强压缩允许纯重置：冻结区与旧摘要并入新摘要，清单内没有要压的块也能提交。
  const merged = method === 'strong' ? view.zoneTokens : 0
  const budget = computeSummaryBudget(compressedTokens, merged, params)
  const summaryTokens = snapshot.pricing.text(body)
  if (summaryTokens > budget) {
    throw new AccCompactionError(
      compressed.length === 0 && method !== 'strong'
        ? `keep covers the entire manifest — nothing would be compressed, so the summary budget is 0 (${summaryTokens} > ${budget}); unkeep some candidate blocks.`
        : `summary is ${summaryTokens} tokens, over the budget ${budget} = min((compressed ${compressedTokens} + merged old summaries ${merged}) / ${params.summaryDivisor}, ${params.summaryBudgetMax}); shorten it.`,
      'ACC_SUMMARY_OVER_BUDGET',
    )
  }
  if (compressed.length === 0 && merged === 0) {
    throw new AccCompactionError('Nothing to compress: the manifest minus keep intersects no active block.', 'ACC_NOTHING_TO_COMPRESS')
  }
  const plan = planWrites(
    view,
    fold,
    manifest.blocks,
    new Set(compressed.map(block => blockId(block.ref.seq, block.ref.part))),
    method,
    forced,
    body,
    { turn: fold.turn, step: fold.step },
    snapshot.total,
    snapshot.pricing,
    snapshot.params.thinkingMode,
    archiveEnabled,
  )
  const record: AccCompressData = {
    ...plan.data,
    decision: { turn: fold.turn, step: fold.step, anchorSeq: (runtime.anchor?.seq ?? null) as SessionSeq | null },
    hints: runtime.hintCount,
    ...(runtime.lastStatusTokens === null ? {} : { statusTokens: runtime.lastStatusTokens }),
  }
  try {
    appendPluginRecord(session, ACC_COMPRESS_RECORD_TYPE, record)
    session.append(plan.inputs)
  } catch (error: unknown) {
    /* v8 ignore next -- unreachable String() arm: session.append throws Error instances */
    throw new AccCompactionError(
      `acc: the session rejected this compression's writes: ${error instanceof Error ? error.message : String(error)}`,
      'ACC_INVARIANT_VIOLATED',
      { cause: error },
    )
  }
  manifest.consumed = true
  runtime.hintCount = 0
  runtime.lastStatusTokens = null
  runtime.lastStatusQueryStep = null
  const reclaimedTokens = plan.compressedTokens + plan.supersededTokens
  const projectedAfter = plan.data.tokensAfter
  const afterTier = computeTier(projectedAfter, params)
  const manifestTokens = manifest.blocks.reduce((sum, block) => sum + block.tokens, 0)
  // 渲染预算可能让整张清单都不到 minCompress；压后回到激活线以下也不必再压。
  const countedAsSuccess = reclaimedTokens >= Math.min(params.minCompress, manifestTokens)
    || afterTier === 'none'
  if (countedAsSuccess) {
    runtime.pendingPostCompressRefresh = 'success'
    runtime.compressedThisStep = true
    runtime.failures = 0
    runtime.fallback = false
    runtime.fallbackSteps = 0
    runtime.overflowed = false
    runtime.forced = false
    runtime.ultimatumShown = false
  } else {
    runtime.pendingPostCompressRefresh = 'minor'
  }
  return JSON.stringify({
    ok: true,
    method,
    forced,
    compressed: { blocks: plan.compressed.length, tokens: plan.compressedTokens },
    kept: { blocks: kept.length, tokens: keptTokens },
    projectedTokensAfter: projectedAfter,
    tier: afterTier,
    countedAsSuccess,
    ...(plan.data.archivedToolCount === undefined ? {} : { archivedTools: plan.data.archivedToolCount }),
    ...(!countedAsSuccess && snapshot.plan.tier === 'L2'
      ? { warning: `compressed ${reclaimedTokens} tokens is under minCompress ${params.minCompress}; allowed with warning at L2 tier.` }
      : {}),
  })
}

/** `pre-step` 推演出的待提交强制轮状态，待本步消息确认落盘后由 `commit()` 写入 `runtime`。 */
export interface PlannedForcedState {
  /** 推演后的强制轮标记。 */
  readonly forced: boolean
  /** 推演后的强制轮连续失败次数。 */
  readonly failures: number
  /** 推演后的 L3 通牒已送达标记。 */
  readonly ultimatumShown: boolean
  /** 推演后的当前步已压缩标记。 */
  readonly compressedThisStep: boolean
}

/** `decideNotices` 的可选调用上下文。 */
export interface DecideNoticesOptions {
  /** 当前 `agent/pre-step` 的 `turn:step` 键，用于同一步幂等防重。 */
  readonly stepKey?: string | undefined
  /** `pre-step` 阶段推演出的强制轮状态，待确认消息落盘后随 `commit()` 一并提交。 */
  readonly forcedState?: PlannedForcedState | undefined
}

/** 单步提醒规划：只读计算要注入的文本，通过幂等 `commit()` 在消息确认落盘后提交运行态。 */
export interface AccNoticePlan {
  readonly texts: string[]
  readonly commit: () => void
}

/**
 * 只读规划本步提醒与目标状态，不修改 `runtime`；确认消息落盘后再调用 `commit()` 一次性提交。
 * @param snapshot - 本轮快照。
 * @param runtime - 会话运行态。
 * @param options - 可选幂等键。
 * @returns 待注入文本与幂等提交回调。
 */
export function planNotices(
  snapshot: AccSnapshot,
  runtime: AccRuntime,
  options?: DecideNoticesOptions,
): AccNoticePlan {
  const stepKey = options?.stepKey
  if (stepKey !== undefined && runtime.lastPreStepKey === stepKey) {
    return { texts: [], commit: () => {} }
  }

  const { params, total } = snapshot
  const belowActivation = snapshot.plan.tier === 'none'
  const baseForced = options?.forcedState?.forced ?? runtime.forced
  const baseFailures = options?.forcedState?.failures ?? runtime.failures
  const baseUltimatumShown = options?.forcedState?.ultimatumShown ?? runtime.ultimatumShown
  const nextCompressedThisStep = options?.forcedState?.compressedThisStep ?? runtime.compressedThisStep
  let forced = belowActivation ? false : baseForced
  let failures = belowActivation ? 0 : baseFailures
  let ultimatumShown = belowActivation ? false : baseUltimatumShown

  let initialized = runtime.initialized
  let lastBudget = runtime.lastBudget
  let lastProvider = runtime.lastProvider
  let lastModel = runtime.lastModel
  let lastReadingU = runtime.lastReadingU
  let pendingPostCompressRefresh = runtime.pendingPostCompressRefresh
  let pendingNativeReset = runtime.pendingNativeReset
  let inL2Cycle = runtime.inL2Cycle
  let l2FirstAwakened = runtime.l2FirstAwakened
  let lastCorrectionStep = runtime.lastCorrectionStep
  let lastNoticeStep = runtime.lastNoticeStep
  let lastSuccessStep = runtime.lastSuccessStep
  let opportunityBaselineA = runtime.opportunityBaselineA
  let lastHighRiskStep = runtime.lastHighRiskStep
  let nextManifest: AccManifestState | undefined

  const B = params.l3
  const U = snapshot.usageTokens
  const R = Math.max(0, B - U)
  const A = snapshot.opportunityTokens
  const tier = snapshot.plan.tier
  const stepNow = runtime.completedSteps
  const validBudget = Number.isFinite(B) && B > 0
  const reading = validBudget ? { usedTokens: U, budgetTokens: B } : undefined
  const fields = statusFields(snapshot)

  let mustRefreshReading = false
  let postCompressJustHappened = false
  let resetSamples = false

  if (!initialized) {
    initialized = true
    lastBudget = B
    lastProvider = snapshot.provider
    lastModel = snapshot.model
    lastReadingU = 0
    resetSamples = true
    if (snapshot.hasPriorHistory) mustRefreshReading = true
  } else if (pendingNativeReset) {
    pendingNativeReset = false
    lastBudget = B
    lastProvider = snapshot.provider
    lastModel = snapshot.model
    opportunityBaselineA = A
    lastHighRiskStep = null
    lastCorrectionStep = null
    lastNoticeStep = null
    lastSuccessStep = null
    inL2Cycle = false
    l2FirstAwakened = false
    resetSamples = true
    mustRefreshReading = true
  } else if (lastBudget !== B || lastProvider !== snapshot.provider || lastModel !== snapshot.model) {
    lastBudget = B
    lastProvider = snapshot.provider
    lastModel = snapshot.model
    opportunityBaselineA = A
    lastHighRiskStep = null
    lastCorrectionStep = null
    lastNoticeStep = null
    lastSuccessStep = null
    inL2Cycle = false
    l2FirstAwakened = false
    resetSamples = true
    mustRefreshReading = true
  }

  if (pendingPostCompressRefresh === 'success') {
    pendingPostCompressRefresh = null
    postCompressJustHappened = true
    mustRefreshReading = true
    resetSamples = true
    lastSuccessStep = stepNow
    lastCorrectionStep = stepNow
    opportunityBaselineA = A
    lastHighRiskStep = null
    if (tier === 'L2') {
      inL2Cycle = true
      l2FirstAwakened = true
    } else {
      inL2Cycle = false
      l2FirstAwakened = false
    }
  } else if (pendingPostCompressRefresh === 'minor') {
    pendingPostCompressRefresh = null
    postCompressJustHappened = true
    mustRefreshReading = true
    resetSamples = true
    opportunityBaselineA = A
  }

  const nextRecentU = !validBudget
    ? []
    : resetSamples
      ? [U]
      : [...runtime.recentU.slice(-(TREND_SAMPLE_WINDOW - 1)), U]

  if (tier === 'none' || tier === 'L1') {
    ultimatumShown = false
    inL2Cycle = false
    l2FirstAwakened = false
  } else if (tier === 'L2' && !forced) {
    ultimatumShown = false
    if (!inL2Cycle) {
      inL2Cycle = true
      l2FirstAwakened = false
    }
  }

  let texts: string[] = []
  let handled = false

  if (forced) {
    nextManifest = freshManifest(snapshot)
    texts = [renderEphemeral(fields, params, true, reading), renderStatus(fields, params, true)]
    if (validBudget) lastReadingU = U
    handled = true
  } else if (total > B) {
    if (!ultimatumShown) {
      ultimatumShown = true
      nextManifest = freshManifest(snapshot)
      texts = [renderEphemeral(fields, params, false, reading), renderStatus(fields, params, false)]
      if (validBudget) lastReadingU = U
    }
    handled = true
  } else if (postCompressJustHappened) {
    if (validBudget) {
      texts = [renderContextReading(U, B)]
      lastReadingU = U
    }
    handled = true
  } else if (validBudget && snapshot.compressible) {
    const absHighRisk = HIGH_RISK_HEADROOM_DENOMINATOR * R <= B
    let trendHighRisk = false
    if (nextRecentU.length >= TREND_SAMPLE_WINDOW) {
      const [u0, u1, u2, u3] = nextRecentU.slice(-TREND_SAMPLE_WINDOW) as [number, number, number, number]
      const g = Math.max(0, u1 - u0) + Math.max(0, u2 - u1) + Math.max(0, u3 - u2)
      trendHighRisk = g > 0 && R <= g
    }
    const highRiskTriggered = (tier === 'L2' && (absHighRisk || trendHighRisk)) || (tier === 'L1' && U > B)
    if (highRiskTriggered) {
      const inRiskCooldown = lastHighRiskStep !== null
        && (stepNow - lastHighRiskStep) < HIGH_RISK_COOLDOWN_STEPS
      if (!inRiskCooldown) {
        texts = [renderPressureNotice(U, B)]
        lastReadingU = U
        lastCorrectionStep = stepNow
        lastNoticeStep = stepNow
        opportunityBaselineA = A
        lastHighRiskStep = stepNow
        if (tier === 'L2') l2FirstAwakened = true
      } else if (mustRefreshReading || READING_DELTA_DENOMINATOR * Math.abs(U - lastReadingU) >= B) {
        texts = [renderContextReading(U, B)]
        lastReadingU = U
      }
      handled = true
    }
  }

  if (!handled && validBudget && tier === 'L2' && snapshot.compressible) {
    const statusQueryBuffered = runtime.manifest !== null
      && !runtime.manifest.consumed
      && runtime.lastStatusQueryStep === stepNow
    if (!statusQueryBuffered) {
      if (!l2FirstAwakened) {
        if (lastSuccessStep !== null && (stepNow - lastSuccessStep) <= RECENT_SUCCESS_SKIP_MAX_STEPS) {
          l2FirstAwakened = true
          lastCorrectionStep = lastSuccessStep
        } else if (lastNoticeStep !== null && (stepNow - lastNoticeStep) < REENTRY_DEBOUNCE_STEPS) {
          // 刚发过纠偏且未满 3 步：延后本次重入首次检查，保留资格。
        } else {
          texts = [renderFirstCheckNotice(U, B)]
          lastReadingU = U
          l2FirstAwakened = true
          lastCorrectionStep = stepNow
          lastNoticeStep = stepNow
          opportunityBaselineA = A
        }
      } else {
        const elapsed = lastCorrectionStep === null
          ? Number.POSITIVE_INFINITY
          : stepNow - lastCorrectionStep
        const d = B - params.l2
        const x = Math.max(0, U - params.l2)
        const interval = d > 0
          ? (3 * x < d ? L2_INTERVAL_EARLY : 3 * x < 2 * d ? L2_INTERVAL_MID : L2_INTERVAL_LATE)
          : Number.POSITIVE_INFINITY
        const periodicDue = elapsed >= interval
        const opportunityDue = opportunityBaselineA !== null
          && elapsed >= OPPORTUNITY_MIN_STEPS
          && OPPORTUNITY_DELTA_DENOMINATOR * (A - opportunityBaselineA) >= B
        if (periodicDue || opportunityDue) {
          texts = [renderPeriodicCheckNotice(U, B)]
          lastReadingU = U
          lastCorrectionStep = stepNow
          lastNoticeStep = stepNow
          opportunityBaselineA = A
        }
      }
    }
  }

  if (!handled && texts.length === 0 && validBudget) {
    if (mustRefreshReading || READING_DELTA_DENOMINATOR * Math.abs(U - lastReadingU) >= B) {
      texts = [renderContextReading(U, B)]
      lastReadingU = U
    }
  }

  let committed = false
  const commit = (): void => {
    if (committed) return
    committed = true
    runtime.forced = forced
    runtime.failures = failures
    runtime.ultimatumShown = ultimatumShown
    runtime.compressedThisStep = nextCompressedThisStep
    runtime.initialized = initialized
    runtime.lastBudget = lastBudget
    runtime.lastProvider = lastProvider
    runtime.lastModel = lastModel
    runtime.lastReadingU = lastReadingU
    runtime.pendingPostCompressRefresh = pendingPostCompressRefresh
    runtime.pendingNativeReset = pendingNativeReset
    runtime.inL2Cycle = inL2Cycle
    runtime.l2FirstAwakened = l2FirstAwakened
    runtime.lastCorrectionStep = lastCorrectionStep
    runtime.lastNoticeStep = lastNoticeStep
    runtime.lastSuccessStep = lastSuccessStep
    runtime.opportunityBaselineA = opportunityBaselineA
    runtime.lastHighRiskStep = lastHighRiskStep
    runtime.recentU = nextRecentU
    if (nextManifest !== undefined) runtime.manifest = nextManifest
    if (stepKey !== undefined) runtime.lastPreStepKey = stepKey
    runtime.hintCount += texts.length
  }

  return { texts, commit }
}

/**
 * 为即将发出的请求按四层优先级决定注入哪些提示，并立即提交提醒状态。
 * @param snapshot - 本轮快照。
 * @param runtime - 会话运行态。
 * @param options - 可选幂等键。
 * @returns 注入的提示文本，一到两条；静默时为空数组。
 */
export function decideNotices(
  snapshot: AccSnapshot,
  runtime: AccRuntime,
  options?: DecideNoticesOptions,
): string[] {
  const plan = planNotices(snapshot, runtime, options)
  plan.commit()
  return plan.texts
}
