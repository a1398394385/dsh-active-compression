/**
 * 反事实底座自动压缩仿真与周期比例归因：
 *
 * 在不开启 ACC 时，会话上下文并不会无限膨胀下去，而是在抵达底座阈值（按模型窗口
 * `contextWindow` 与 `compaction-basic` 策略动态计算，约 80% 窗口；未知窗口兜底 850K）
 * 时触发一次自动压缩，把上下文折回摘要加保留尾部（约 16% 窗口加摘要，未知窗口兜底
 * 175K），并同步产生一次摘要输出与尾部缓存重建费。
 *
 * 本模块顺着真实有效请求序列维护反事实 `promptTokens` 曲线，统计每轮真实读差额、
 * 跨阶梯价差与免除的底座压缩费，并在多轮压缩间按周期权重分摊回各条压缩记录，保证
 * 单会话各行净节省之和严格等于会话反事实总净节省。
 *
 * @module
 */

import type { PricingLookup } from './pricing.ts'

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

/** 反事实归因所需的单条 ACC 压缩决策摘要。 */
export interface BaselineAccRecord {
  readonly index: number
  readonly seq: number
  /** 用于反事实积压追踪与分摊权重的压降基数（优先 `promptDropTokens`，否则 `compressedTokens`）。 */
  readonly tokenDropBasis: number
  /** 该行是否具备完整实测降幅且锚点及重算请求皆可匹配云端定价。 */
  readonly costEligible: boolean
  /** 紧邻该压缩后触发缓存重建的首个有效请求序号；不存在时为 `undefined`。 */
  readonly rebuildTurnSeq: number | undefined
}

/** 整条会话的反事实基线归因结果。 */
export interface BaselineAttributionResult {
  /** 归因到各条压缩记录的避免 prompt 读入 token（未扣除 ACC 自身开销；可含基线重置后的负差）。 */
  readonly avoidedPromptTokensByRecord: readonly number[]
  /** 相对无上限外推的存活比例 `[0, 1]`，用于同口径缩放启发式 `avoidedTokens`。 */
  readonly avoidedSurvivalRatioByRecord: readonly number[]
  /** 归因到各条压缩记录的反事实毛节省金额（元，含省下的底座压缩费）；不可计价记录为 `null`。 */
  readonly savedCostByRecord: readonly (number | null)[]
  /** 仿真过程中反事实曲线触顶并发生底座自动压缩的次数。 */
  readonly counterfactualCompactions: number
}

interface ActiveWeightEntry {
  readonly record: BaselineAccRecord
  weight: number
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

/**
 * 在单一会话内仿真「关闭 ACC、仅依赖底座自动压缩」的反事实上下文曲线，
 * 并把真实节省与底座抵扣按周期权重分摊到每条 ACC 压缩记录。
 * @param validUsage - 按 `seq` 递增的真实有效请求用量样本。
 * @param records - 按 `seq` 递增的 ACC 压缩记录摘要。
 * @param realBaseSeqs - 真实日志里已发生的 `compaction/summary` 序号（用于避免重复缩水）。
 * @param pricing - 可选定价查询器。
 * @param policy - 可选底座自动压缩策略。
 * @returns 每条压缩记录归因后的 token、存活比与节省金额。
 */
export function attributeBaselineSavings(
  validUsage: readonly BaselineUsageSample[],
  records: readonly BaselineAccRecord[],
  realBaseSeqs: readonly number[],
  pricing?: PricingLookup,
  policy: BaselineCompactionPolicy = {},
): BaselineAttributionResult {
  const count = records.length
  const avoidedPromptTokensByRecord = new Array<number>(count).fill(0)
  const naiveExposure = new Array<number>(count).fill(0)
  const savedCostAccum = new Array<number>(count).fill(0)

  if (count === 0 || validUsage.length === 0) {
    return {
      avoidedPromptTokensByRecord,
      avoidedSurvivalRatioByRecord: new Array<number>(count).fill(1),
      savedCostByRecord: records.map(() => null),
      counterfactualCompactions: 0,
    }
  }

  const rebuildSeqs = new Set<number>()
  for (const rec of records) {
    if (rec.rebuildTurnSeq !== undefined) rebuildSeqs.add(rec.rebuildTurnSeq)
  }

  const active: ActiveWeightEntry[] = []
  let nextAccIdx = 0
  let nextRealBaseIdx = 0
  let prevSample: BaselineUsageSample | undefined
  let cfPrompt = 0
  let counterfactualCompactions = 0

  for (const sample of validUsage) {
    let accDroppedBetween = 0
    while (nextAccIdx < count) {
      const candidate = records[nextAccIdx]
      if (candidate === undefined || candidate.seq >= sample.seq) break
      nextAccIdx += 1
      active.push({ record: candidate, weight: candidate.tokenDropBasis })
      accDroppedBetween += candidate.tokenDropBasis
    }

    let hasRealBaseBetween = false
    while (nextRealBaseIdx < realBaseSeqs.length) {
      const baseSeq = realBaseSeqs[nextRealBaseIdx]
      if (baseSeq === undefined || baseSeq >= sample.seq) break
      nextRealBaseIdx += 1
      hasRealBaseBetween = true
    }

    if (prevSample === undefined) {
      cfPrompt = sample.promptTokens + accDroppedBetween
    } else {
      const rawDelta = sample.promptTokens - prevSample.promptTokens
      if (accDroppedBetween > 0) {
        cfPrompt = Math.max(0, cfPrompt + rawDelta + accDroppedBetween)
      } else if (hasRealBaseBetween) {
        // 真实会话触发原生压缩时：若反事实尚未分叉则保持同步；已分叉时忽略现实落差，走独立底座周期。
        cfPrompt = Math.abs(cfPrompt - prevSample.promptTokens) < 1
          ? sample.promptTokens
          : Math.max(0, cfPrompt + Math.max(0, rawDelta))
      } else {
        cfPrompt = Math.max(0, cfPrompt + rawDelta)
      }
    }
    prevSample = sample

    if (active.length === 0) continue

    const spec = resolveBaselineSpec(sample.contextWindow, sample.maxTokens, policy)
    let baseCostOnTurn = 0
    let baseExtraTokensOnTurn = 0

    // 仅在反事实确实高于现实且达到底座触发阈值时，才模拟底座压缩重置，防止无分叉日志出现伪触发。
    if (cfPrompt >= spec.thresholdTokens && cfPrompt > sample.promptTokens) {
      counterfactualCompactions += 1
      const preResetPrompt = cfPrompt
      if (pricing !== undefined) {
        const rateAtTrigger = pricing.rateFor(sample.model, sample.time, preResetPrompt)
        if (rateAtTrigger !== undefined) {
          const rebuildRate = rateAtTrigger.cacheWritePerMillion > 0
            ? Math.max(0, rateAtTrigger.cacheWritePerMillion - rateAtTrigger.cacheReadPerMillion)
            : Math.max(0, rateAtTrigger.inputPerMillion - rateAtTrigger.cacheReadPerMillion)
          baseCostOnTurn = (
            preResetPrompt * rateAtTrigger.cacheReadPerMillion
            + BASELINE_SUMMARY_OUTPUT_TOKENS * rateAtTrigger.outputPerMillion
            + spec.retainTailTokens * rebuildRate
          ) / 1_000_000
        }
      }
      baseExtraTokensOnTurn = BASELINE_SUMMARY_OUTPUT_TOKENS
      cfPrompt = spec.retainTargetTokens

      // 被底座重置后，只有约 retainTarget/preReset 比例的历史延续到下一周期，旧权重按比例衰减以防后期摊薄过久。
      const decay = preResetPrompt > 0 ? Math.min(1, spec.retainTargetTokens / preResetPrompt) : 0
      for (const entry of active) {
        entry.weight *= decay
      }
    }

    const deltaTokens = cfPrompt - sample.promptTokens
    let turnSavedCost = 0
    if (pricing !== undefined) {
      const rActual = pricing.rateFor(sample.model, sample.time, sample.promptTokens)
      const rCf = pricing.rateFor(sample.model, sample.time, cfPrompt)
      if (rActual !== undefined && rCf !== undefined) {
        turnSavedCost = (cfPrompt * rCf.cacheReadPerMillion - sample.promptTokens * rActual.cacheReadPerMillion) / 1_000_000
        if (
          rCf.inputPerMillion !== rActual.inputPerMillion
          || rCf.outputPerMillion !== rActual.outputPerMillion
          || rCf.cacheWritePerMillion !== rActual.cacheWritePerMillion
        ) {
          if (!rebuildSeqs.has(sample.seq)) {
            turnSavedCost += (
              sample.input * (rCf.inputPerMillion - rActual.inputPerMillion)
              + sample.cacheWrite * (rCf.cacheWritePerMillion - rActual.cacheWritePerMillion)
            ) / 1_000_000
          }
          turnSavedCost += (sample.output * (rCf.outputPerMillion - rActual.outputPerMillion)) / 1_000_000
        }
      }
    }

    let totalWeight = 0
    for (const entry of active) {
      totalWeight += entry.weight
      naiveExposure[entry.record.index] = (naiveExposure[entry.record.index] ?? 0) + entry.record.tokenDropBasis
    }

    if (totalWeight <= 0) continue

    const turnTokenPool = deltaTokens + baseExtraTokensOnTurn
    const turnCostPool = turnSavedCost + baseCostOnTurn
    for (const entry of active) {
      const share = entry.weight / totalWeight
      if (share === 0) continue
      const idx = entry.record.index
      avoidedPromptTokensByRecord[idx] = (avoidedPromptTokensByRecord[idx] ?? 0) + share * turnTokenPool
      if (entry.record.costEligible) {
        savedCostAccum[idx] = (savedCostAccum[idx] ?? 0) + share * turnCostPool
      }
    }
  }

  const avoidedSurvivalRatioByRecord = records.map((_rec, idx) => {
    const naive = naiveExposure[idx] ?? 0
    if (naive <= 0) return 1
    const actual = avoidedPromptTokensByRecord[idx] ?? 0
    return Math.max(0, Math.min(1, actual / naive))
  })

  const savedCostByRecord = records.map((rec, idx) => (
    rec.costEligible ? (savedCostAccum[idx] ?? 0) : null
  ))

  return {
    avoidedPromptTokensByRecord,
    avoidedSurvivalRatioByRecord,
    savedCostByRecord,
    counterfactualCompactions,
  }
}
