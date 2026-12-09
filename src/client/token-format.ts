/**
 * token 数的紧凑显示：统计表与压缩工具行共用同一套量级规则。
 * @module
 */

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
