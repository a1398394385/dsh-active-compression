/**
 * token 数的紧凑显示：统计表与压缩工具行共用同一套量级规则。
 * @module
 */

import { summarizeCache } from '../summary.ts'
import type { AccCacheBucket } from '../types.ts'

const intFormatter = new Intl.NumberFormat()

/**
 * 把 token 数压成三位有效量级。
 * @param value - token 数。
 * @returns `1.25M`、`12.5K` 或带千分位的整数。
 */
export function formatCompactTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`
  return intFormatter.format(value)
}

/**
 * 把可能为负的净节省 token 数格式化为带排印减号（`\u2212`）的紧凑串。
 * @param value - token 数。
 * @returns 紧凑格式串。
 */
export function formatSignedCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0'
  return value < 0 ? `−${formatCompactTokens(Math.abs(value))}` : formatCompactTokens(value)
}

/**
 * 把人民币基准费用按配置展示货币与汇率转换为固定两位小数的紧凑金额。
 * 零值（四舍五入小于半分钱）不加负号；不可计价或 `null` 返回 `'—'`。
 * @param costRmb - 人民币金额，或 `null`。
 * @param currency - 目标展示货币。
 * @param usdExchangeRate - 人民币兑美元汇率。
 * @returns 如 `3.94￥`、`−0.12$` 或 `'—'`。
 */
export function formatSignedCost(
  costRmb: number | null | undefined,
  currency: 'CNY' | 'USD' = 'CNY',
  usdExchangeRate = 7,
): string {
  if (costRmb === null || costRmb === undefined || !Number.isFinite(costRmb)) return '—'
  const rate = currency === 'USD' && Number.isFinite(usdExchangeRate) && usdExchangeRate > 0 ? usdExchangeRate : 1
  const converted = currency === 'USD' ? costRmb / rate : costRmb
  const symbol = currency === 'USD' ? '$' : '￥'
  if (Math.abs(converted) < 0.005) return `0.00${symbol}`
  return converted < 0
    ? `−${Math.abs(converted).toFixed(2)}${symbol}`
    : `${converted.toFixed(2)}${symbol}`
}

/**
 * 判断展示后的金额是否处于明显负值区间（`< -0.005`），用于区分正负色标。
 */
export function isNegativeDisplayCost(
  costRmb: number | null | undefined,
  currency: 'CNY' | 'USD' = 'CNY',
  usdExchangeRate = 7,
): boolean {
  if (costRmb === null || costRmb === undefined || !Number.isFinite(costRmb)) return false
  const rate = currency === 'USD' && Number.isFinite(usdExchangeRate) && usdExchangeRate > 0 ? usdExchangeRate : 1
  const converted = currency === 'USD' ? costRmb / rate : costRmb
  return converted <= -0.005
}

export function formatPercent(value: number | null): string {
  return value === null ? '–' : `${Math.round(value * 100)}%`
}

export function cacheMetrics(buckets: readonly AccCacheBucket[]) {
  const { overall, steady, first, averageInput } = summarizeCache(buckets)
  return [
    ['cacheOverall', formatPercent(overall)],
    ['cacheSteady', formatPercent(steady)],
    ['cacheFirst', formatPercent(first)],
    ['cacheInput', averageInput === null ? '–' : formatCompactTokens(Math.round(averageInput))],
  ] as const
}
