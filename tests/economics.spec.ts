import { describe, expect, it } from 'vitest'
import { computeEconomics } from '../src/economics.ts'
import type { ModelPricingRates } from '../src/pricing.ts'

const DEEPSEEK_FLASH_RATES: ModelPricingRates = {
  inputPerMillion: 1,
  outputPerMillion: 4,
  cacheReadPerMillion: 0.02,
  cacheWritePerMillion: 1,
}

const ANTHROPIC_RATES: ModelPricingRates = {
  inputPerMillion: 3,
  outputPerMillion: 15,
  cacheReadPerMillion: 0.3,
  cacheWritePerMillion: 3.75,
}

describe('computeEconomics', () => {
  it('computes breakeven turns using four-dimensional rates with cacheWrite distinct from input', () => {
    // kOut = 15 / 0.3 = 50; kRebuild = 3.75 / 0.3 - 1 = 11.5
    // fixedCost = 100_000 + 50 * 2_000 + 11.5 * 10_000 = 315_000
    // breakeven = ceil(315_000 / 40_000) = 8
    const result = computeEconomics({
      totalTokens: 100_000,
      netSavingsTokens: 40_000,
      summaryOutputTokens: 2_000,
      suffixTokens: 10_000,
      rates: ANTHROPIC_RATES,
    })
    expect(result).toEqual({ breakevenTurns: 8 })
  })

  it('always computes cache rebuild penalty from rates and respects explicit zero cacheWritePerMillion', () => {
    // kOut = 4 / 0.02 = 200; kRebuild = 1 / 0.02 - 1 = 49
    // fixedCost = 60_000 + 200 * 1_000 + 49 * 5_000 = 505_000 -> ceil(505_000 / 40_000) = 13
    const standard = computeEconomics({
      totalTokens: 60_000,
      netSavingsTokens: 40_000,
      summaryOutputTokens: 1_000,
      suffixTokens: 5_000,
      rates: DEEPSEEK_FLASH_RATES,
    })
    expect(standard).toEqual({ breakevenTurns: 13 })

    // Explicit cacheWritePerMillion = 0 means kRebuild = 0 -> fixedCost = 260_000 -> ceil(260_000 / 40_000) = 7
    const zeroWrite = computeEconomics({
      totalTokens: 60_000,
      netSavingsTokens: 40_000,
      summaryOutputTokens: 1_000,
      suffixTokens: 5_000,
      rates: { ...DEEPSEEK_FLASH_RATES, cacheWritePerMillion: 0 },
    })
    expect(zeroWrite).toEqual({ breakevenTurns: 7 })
  })

  it('returns null breakevenTurns when pricing is missing, cacheReadPerMillion <= 0, or netSavingsTokens <= 0', () => {
    expect(computeEconomics({
      totalTokens: 60_000,
      netSavingsTokens: 40_000,
      summaryOutputTokens: 1_000,
      suffixTokens: 5_000,
      rates: undefined,
    })).toEqual({ breakevenTurns: null })

    expect(computeEconomics({
      totalTokens: 60_000,
      netSavingsTokens: 0,
      summaryOutputTokens: 0,
      suffixTokens: 0,
      rates: ANTHROPIC_RATES,
    })).toEqual({ breakevenTurns: null })

    expect(computeEconomics({
      totalTokens: 60_000,
      netSavingsTokens: 20_000,
      summaryOutputTokens: 1_000,
      suffixTokens: 5_000,
      rates: { ...ANTHROPIC_RATES, cacheReadPerMillion: 0 },
    })).toEqual({ breakevenTurns: null })
  })
})
