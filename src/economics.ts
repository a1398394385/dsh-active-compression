/**
 * 压缩经济性纯计算：费率驱动的常规回本轮数估算。
 * @module
 */

import type { ModelPricingRates } from './pricing.ts'

/** 单次快照的压缩经济性评估结果。 */
export interface AccEconomics {
  /** 盈亏平衡所需后续请求轮数 H_be；定价不可用、缓存读价非正或无净收益时为 null。 */
  readonly breakevenTurns: number | null
}

/** 计算压缩经济性所需的纯输入。 */
export interface EconomicsInput {
  readonly totalTokens: number
  readonly netSavingsTokens: number
  readonly summaryOutputTokens: number
  readonly suffixTokens: number
  readonly rates: ModelPricingRates | undefined
}

/**
 * 计算单次压缩的常规回本轮数估算。
 * @param input - 候选净收益、后缀重建量与有效费率等输入。
 * @returns 经济性评估结果。
 */
export function computeEconomics(input: EconomicsInput): AccEconomics {
  let breakevenTurns: number | null = null
  if (input.rates !== undefined && input.netSavingsTokens > 0 && input.rates.cacheReadPerMillion > 0) {
    const kOut = input.rates.outputPerMillion / input.rates.cacheReadPerMillion
    const kRebuild = Math.max(0, input.rates.cacheWritePerMillion / input.rates.cacheReadPerMillion - 1)
    const fixedCost = Math.max(0, input.totalTokens)
      + kOut * Math.max(0, input.summaryOutputTokens)
      + kRebuild * Math.max(0, input.suffixTokens)
    breakevenTurns = Math.max(1, Math.ceil(fixedCost / input.netSavingsTokens))
  }
  return { breakevenTurns }
}
