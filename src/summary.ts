/**
 * `acc/compress` 统计行的纯聚合函数，Host 与浏览器端共用。
 * @module
 */

import type { AccCacheBucket, AccSavings, AccCompressionStatRow, AccStatsSummary } from './types.ts'

export const RANGE_MS = {
  all: Number.POSITIVE_INFINITY,
  '24h': 86_400_000,
  '7d': 604_800_000,
  '30d': 2_592_000_000,
  '90d': 7_776_000_000,
}

/**
 * 根据压缩记录列表计算全局统计汇总。
 * @param rows - 单次压缩记录明细。
 * @param savings - 同一范围内的会话账目。
 * @returns 聚合后的总览指标。
 */
export function summarizeAccRows(rows: readonly AccCompressionStatRow[], savings: readonly AccSavings[]): AccStatsSummary {
  let strongCompressions = 0
  let forcedCompressions = 0
  let totalSavedTokens = 0
  let totalAvoidedTokens = 0
  let totalNetSavedTokens = 0
  let totalNetSavedCostSum = 0
  let priced = savings.length > 0
  let totalCompressedBlocks = 0
  let totalSummaryTokens = 0
  let totalExtraInput = 0
  let totalExtraOutput = 0
  let totalExtraCacheRead = 0
  let totalExtraCacheWrite = 0
  let totalPageFaults = 0
  let totalRequestsAfter = 0

  for (const row of rows) {
    if (row.method === 'strong') strongCompressions += 1
    if (row.forced) forcedCompressions += 1
    totalSavedTokens += row.savedTokens
    totalCompressedBlocks += row.compressedCount
    totalSummaryTokens += row.summaryTokens
    totalPageFaults += row.pageFaults
    totalRequestsAfter += row.requestsAfter
  }

  for (const entry of savings) {
    totalAvoidedTokens += entry.promptDelta
    totalNetSavedTokens += entry.netSavedTokens
    if (entry.netSavedCost === null) priced = false
    else totalNetSavedCostSum += entry.netSavedCost
    totalExtraInput += entry.extraInput
    totalExtraOutput += entry.extraOutput
    totalExtraCacheRead += entry.extraCacheRead
    totalExtraCacheWrite += entry.extraCacheWrite
  }

  return {
    totalCompressions: rows.length,
    strongCompressions,
    forcedCompressions,
    totalSavedTokens,
    totalAvoidedTokens,
    totalNetSavedTokens,
    totalNetSavedCost: priced ? totalNetSavedCostSum : null,
    totalCompressedBlocks,
    averageSummaryTokens: rows.length === 0 ? 0 : Math.round(totalSummaryTokens / rows.length),
    totalExtraInput,
    totalExtraOutput,
    totalExtraCacheRead,
    totalExtraCacheWrite,
    totalPageFaults,
    averageRequestsAfter: rows.length === 0 ? 0 : totalRequestsAfter / rows.length,
  }
}

const periods = Object.values(RANGE_MS).sort((a, b) => a - b)

export function rangeBucket(time: number, asOf: number): number {
  return periods.find(ms => time >= asOf - ms)!
}

export function summarizeCache(buckets: readonly AccCacheBucket[]) {
  let prompt = 0
  let read = 0
  let steadyPrompt = 0
  let steadyRead = 0
  let firstPrompt = 0
  let firstRead = 0
  let firstInput = 0
  let firstCount = 0
  for (const item of buckets) {
    prompt += item.prompt
    read += item.read
    steadyPrompt += item.steadyPrompt
    steadyRead += item.steadyRead
    firstPrompt += item.firstPrompt
    firstRead += item.firstRead
    firstInput += item.firstInput
    firstCount += item.firstCount
  }
  return {
    overall: prompt ? read / prompt : null,
    steady: steadyPrompt ? steadyRead / steadyPrompt : null,
    first: firstPrompt ? firstRead / firstPrompt : null,
    averageInput: firstCount ? firstInput / firstCount : null,
  }
}
