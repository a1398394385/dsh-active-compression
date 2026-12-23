/** 在同一会话内逐次比较实际请求与关闭 ACC 后的原生请求。 */
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { costOfTokens, type PricingLookup } from './pricing.ts'
import { rangeBucket } from './summary.ts'
import type { AccSavings } from './types.ts'

/** 与 `@deepseek-ai/dsh-compaction-basic` 对齐的默认触发阈值占窗口比例。 */
export const DEFAULT_BASELINE_THRESHOLD_RATIO = 0.8

/** 与 `@deepseek-ai/dsh-compaction-basic` 对齐的默认尾部保留占窗口比例。 */
export const DEFAULT_BASELINE_RETAIN_RATIO = 0.16

/** 底座压缩一次生成的摘要占窗口估计比例，超过上限时按固定上限截断。 */
export const DEFAULT_BASELINE_SUMMARY_RATIO = 0.015

/** 底座摘要体积上限（1M 模型约 15K tokens）。 */
export const DEFAULT_BASELINE_SUMMARY_CAP_TOKENS = 15_000

/** 与 `@deepseek-ai/dsh-compaction-basic` 对齐的默认预留裕度（64 KiB tokens）。 */
export const DEFAULT_BASELINE_HEADROOM_TOKENS = 65_536

/** 旧日志或无法解析模型上下文窗口时的默认底座触发阈值（tokens）。 */
export const FALLBACK_BASELINE_THRESHOLD_TOKENS = 850_000

/** 旧日志或无法解析窗口时的默认底座尾部保留（tokens）。 */
export const FALLBACK_BASELINE_RETAIN_TAIL_TOKENS = 160_000

/** 旧日志或无法解析窗口时的默认底座压缩后目标总水位（保留尾 + 摘要）。 */
export const FALLBACK_BASELINE_RETAIN_TARGET_TOKENS = 175_000

/** 底座自动压缩触发一次时估算消耗的摘要输出 tokens。 */
export const BASELINE_SUMMARY_OUTPUT_TOKENS = 4_000

/** 可选的底座自动压缩策略参数，通常读取自 `BasicCompactionEngine.config`。 */
export interface BaselineCompactionPolicy {
  readonly thresholdRatio?: number | undefined
  readonly retainRatio?: number | undefined
  readonly retainTokens?: number | undefined
  readonly headroomTokens?: number | undefined
}

/** 解析后的单次请求反事实底座规格。 */
export interface BaselineSpec {
  readonly thresholdTokens: number
  readonly retainTailTokens: number
  readonly retainTargetTokens: number
}

/** 反事实轨迹仿真所需的单条有效请求样本。 */
export interface BaselineUsageSample {
  readonly accCall: boolean
  readonly seq: number
  readonly time: number
  readonly provider: string
  readonly model: string
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly promptTokens: number
  readonly contextWindow: number | undefined
  readonly maxTokens: number | undefined
}

/**
 * 根据模型窗口与底座策略计算当前请求对应的自动压缩触发线及重置水位。
 * @param contextWindow - 日志或运行时解析到的上下文窗口大小；未知时走 850K / 175K 兜底。
 * @param explicitMaxTokens - `request/header` 显式声明的输出上限；缺省时不额外压缩阈值。
 * @param policy - 可选底座压缩策略覆盖。
 * @returns 触发阈值、重建保留尾长度与重置后总水位。
 */
export function resolveBaselineSpec(
  contextWindow: number | undefined,
  explicitMaxTokens: number | undefined,
  policy: BaselineCompactionPolicy = {},
): BaselineSpec {
  if (contextWindow === undefined || !Number.isFinite(contextWindow) || contextWindow <= 0) {
    return {
      thresholdTokens: FALLBACK_BASELINE_THRESHOLD_TOKENS,
      retainTailTokens: FALLBACK_BASELINE_RETAIN_TAIL_TOKENS,
      retainTargetTokens: FALLBACK_BASELINE_RETAIN_TARGET_TOKENS,
    }
  }
  const thresholdRatio = policy.thresholdRatio ?? DEFAULT_BASELINE_THRESHOLD_RATIO
  const retainRatio = policy.retainRatio ?? DEFAULT_BASELINE_RETAIN_RATIO
  const headroomTokens = policy.headroomTokens ?? DEFAULT_BASELINE_HEADROOM_TOKENS

  const retainTailTokens = Math.max(
    1,
    Math.min(
      contextWindow - 1,
      policy.retainTokens ?? Math.floor(contextWindow * retainRatio),
    ),
  )
  const summaryEstimate = Math.min(
    BASELINE_SUMMARY_OUTPUT_TOKENS * 4,
    DEFAULT_BASELINE_SUMMARY_CAP_TOKENS,
    Math.round(contextWindow * DEFAULT_BASELINE_SUMMARY_RATIO),
  )
  const retainTargetTokens = Math.min(contextWindow - 1, retainTailTokens + summaryEstimate)

  const ratioThreshold = Math.floor(contextWindow * thresholdRatio)
  let thresholdTokens = ratioThreshold
  if (explicitMaxTokens !== undefined && Number.isFinite(explicitMaxTokens) && explicitMaxTokens > 0) {
    const budgetCeiling = contextWindow - explicitMaxTokens - headroomTokens
    if (budgetCeiling > retainTargetTokens) {
      thresholdTokens = Math.min(ratioThreshold, Math.floor(budgetCeiling))
    }
  } else if (contextWindow - headroomTokens > retainTargetTokens) {
    thresholdTokens = Math.min(ratioThreshold, Math.floor(contextWindow - headroomTokens))
  }
  thresholdTokens = Math.max(retainTargetTokens + 1, thresholdTokens)

  return {
    thresholdTokens,
    retainTailTokens,
    retainTargetTokens,
  }
}

export function simulateSession(
  sessionId: string,
  samples: readonly BaselineUsageSample[],
  drops: readonly { seq: number; tokens: number }[],
  summaries: readonly SessionEvent<'compaction/summary'>[],
  pricing: PricingLookup | undefined,
  policy: BaselineCompactionPolicy | undefined,
  asOf: number,
): AccSavings[] {
  // 同一筛选区间内的请求可以合并，跨天会话仍按请求发生时间入账。
  const buckets = new Map<number, AccSavings>()
  function entry(time: number): AccSavings {
    const period = rangeBucket(time, asOf)
    let row = buckets.get(period)
    if (!row) {
      row = {
        sessionId, timestamp: time, promptDelta: 0, netSavedTokens: 0, netSavedCost: 0,
        extraInput: 0, extraOutput: 0, extraCacheRead: 0, extraCacheWrite: 0,
      }
      buckets.set(period, row)
    }
    return row
  }

  // 两线之间的输入差可以为负。底座重置时覆盖旧差额，后续 ACC 只改变当前位置。
  let offset = 0
  let previous = 0
  let index = 0
  let native = 0
  let rebuild = false
  for (const sample of samples) {
    while (index < drops.length && drops[index]!.seq < sample.seq) {
      const drop = drops[index++]!.tokens
      offset += drop
      // 若同一请求间隔内还有原生重置，只补回剩余降幅。
      previous -= drop
      rebuild = true
    }
    while (native < summaries.length && summaries[native]!.seq < sample.seq) {
      const event = summaries[native++]!
      if (index === 0 || event.seq < drops[0]!.seq) continue
      chargeSummary(event)
      // 实际线重置时，无 ACC 线仍从原来的水位继续增长。
      offset += Math.max(0, previous - sample.promptTokens)
      previous = 0
      rebuild = true
    }
    if (sample.promptTokens > 0) previous = sample.promptTokens
    if (!sample.accCall && (index === 0 || sample.promptTokens === 0)) continue
    const row = entry(sample.time)
    const rates = pricing?.rateFor(sample.model, sample.time, sample.promptTokens)
    if (!rates) row.netSavedCost = null
    else if (row.netSavedCost !== null) row.netSavedCost -= costOfTokens(sample, rates)

    if (sample.accCall) {
      row.extraInput += sample.input
      row.extraOutput += sample.output
      row.extraCacheRead += sample.cacheRead
      row.extraCacheWrite += sample.cacheWrite
      row.netSavedTokens -= sample.promptTokens + sample.output
      continue
    }

    const spec = resolveBaselineSpec(sample.contextWindow, sample.maxTokens, policy)
    let prompt = Math.max(0, sample.promptTokens + offset)
    const reset = prompt >= spec.thresholdTokens
    if (reset) {
      const summaryRates = pricing?.rateFor(sample.model, sample.time, prompt)
      row.netSavedTokens += prompt + BASELINE_SUMMARY_OUTPUT_TOKENS
      if (!summaryRates) row.netSavedCost = null
      else if (row.netSavedCost !== null) {
        row.netSavedCost += costOfTokens({
          input: 0, output: BASELINE_SUMMARY_OUTPUT_TOKENS, cacheRead: prompt, cacheWrite: 0,
        }, summaryRates)
      }
      prompt = spec.retainTargetTokens
    }
    offset = prompt - sample.promptTokens
    row.promptDelta += offset
    row.netSavedTokens += offset
    const base = pricing?.rateFor(sample.model, sample.time, prompt)
    if (!base) row.netSavedCost = null
    else if (row.netSavedCost !== null) {
      // 实际用量已经包含重建费用。原生线只在自身重置后重建尾部。
      const input = reset ? (base.cacheWritePerMillion > 0 ? 0 : spec.retainTailTokens)
        : rebuild ? 0 : Math.min(prompt, sample.input)
      const cacheWrite = reset ? spec.retainTailTokens - input
        : rebuild ? 0 : Math.min(prompt - input, sample.cacheWrite)
      row.netSavedCost += costOfTokens({
        input, output: sample.output, cacheRead: prompt - input - cacheWrite, cacheWrite,
      }, base)
    }
    rebuild = false
  }
  if (drops.length > 0) {
    for (const event of summaries.slice(native)) {
      if (event.seq > drops[0]!.seq) chargeSummary(event)
    }
  }
  return [...buckets.values()]

  function chargeSummary(event: SessionEvent<'compaction/summary'>): void {
    const row = entry(event.time)
    const { model, usage } = event.data
    if (!usage) {
      row.netSavedCost = null
      return
    }
    const input = usage.inputTokens
    const cacheRead = usage.cacheReadTokens ?? 0
    const cacheWrite = usage.cacheWriteTokens ?? 0
    const output = usage.outputTokens
    const prompt = input + cacheRead + cacheWrite
    row.netSavedTokens -= prompt + output
    const rates = pricing?.rateFor(model, event.time, prompt)
    if (!rates) row.netSavedCost = null
    else if (row.netSavedCost !== null) row.netSavedCost -= costOfTokens({ input, output, cacheRead, cacheWrite }, rates)
  }
}
