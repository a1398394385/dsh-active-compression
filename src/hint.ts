/**
 * 模型可见的压缩提示文案：中性资源读数、L2 纠偏与压力预警、状态行、强制轮与强力说明、清单指针与清单前言。
 *
 * 同一轮状态不变时渲染逐字节相同。
 *
 * @module
 */

import type { AccParams, AccTier } from './plan.ts'

/** 渲染提示时读取的本轮状态。 */
export interface AccStatusFields {
  tier: AccTier
  method: 'normal' | 'strong'
  pendingStrong: boolean
  zoneTokens: number
  activeTokens: number
  projectedTokens: number
  activeBlocks: number
  /** 因清单渲染预算不足而本轮豁免的块数。 */
  exemptBlocks: number
  manifestText: string
  breakevenTurns?: number | null | undefined
}

/** 读数头部：本次推理前估计占用与有效 L3 预算。 */
export interface AccContextReading {
  readonly usedTokens: number
  readonly budgetTokens: number
}

/**
 * 格式化读数 token：十进制 K（1000 token = 1K），四舍五入且正好一半向上；小于 1000 显示整数。
 * @param tokens - 未舍入的 token 数。
 * @returns 面向模型的紧凑读数文本。
 */
export function formatContextTokens(tokens: number): string {
  const n = Math.max(0, Math.round(tokens))
  if (n < 1000) return String(n)
  return `${Math.floor((n + 500) / 1000)}K`
}

/**
 * 渲染单行中性资源读数，不含百分比、成本、建议或档位。
 * @param usedTokens - 本次推理前估计占用 U。
 * @param budgetTokens - 有效 L3 预算 B。
 * @returns 单行读数 `[context: used/budget]`。
 */
export function renderContextReading(usedTokens: number, budgetTokens: number): string {
  return `[context: ${formatContextTokens(usedTokens)}/${formatContextTokens(budgetTokens)}]`
}

/**
 * 渲染 L2 首次检查纠偏消息（含最新读数）。
 * @param usedTokens - 本次推理前估计占用 U。
 * @param budgetTokens - 有效 L3 预算 B。
 * @returns 合并后的提示文本。
 */
export function renderFirstCheckNotice(usedTokens: number, budgetTokens: number): string {
  return [
    renderContextReading(usedTokens, budgetTokens),
    '[compression check]',
    'At the next settled boundary, check whether completed work can be compressed safely. Keep any evidence the current task still needs.',
  ].join('\n')
}

/**
 * 渲染 L2 周期或新增机会检查纠偏消息（含最新读数）。
 * @param usedTokens - 本次推理前估计占用 U。
 * @param budgetTokens - 有效 L3 预算 B。
 * @returns 合并后的提示文本。
 */
export function renderPeriodicCheckNotice(usedTokens: number, budgetTokens: number): string {
  return [
    renderContextReading(usedTokens, budgetTokens),
    '[compression check]',
    'Reassess completed work and redundant tool output. Compress only what is safe to summarize. Continue the current task if you still need the original details.',
  ].join('\n')
}

/**
 * 渲染高风险压力预警消息（含最新读数）。
 * @param usedTokens - 本次推理前估计占用 U。
 * @param budgetTokens - 有效 L3 预算 B。
 * @returns 合并后的提示文本。
 */
export function renderPressureNotice(usedTokens: number, budgetTokens: number): string {
  return [
    renderContextReading(usedTokens, budgetTokens),
    '[context pressure]',
    'You may reach mandatory compression soon. At the next safe boundary, prioritize compressing settled work. Preserve active evidence and finish required validation.',
  ].join('\n')
}

/** 各档位的固定指令。 */
export const TIER_INSTRUCTIONS: Record<'L1' | 'L2' | 'L3', (p: AccParams) => string> = {
  L1: () =>
    'Context total is above the activation line (L1). Continue the current step, including its required validation. At the next settled boundary, apply the CLOSED and SAFE checks using the latest context_status manifest. Compress useful settled or redundant history when safe and feasible. Otherwise, continue the current task and reconsider after a relevant state change.',
  L2: p =>
    `Context total is large (L2). Prioritize compression at the next settled boundary; do not interrupt the current step or its required validation. Apply the CLOSED and SAFE checks using the latest context_status manifest. Compress a safe subset promptly, keeping only listed bN ids that require verbatim content; keep must be at most ${p.target} tokens.

If the task is nearly complete, finish its required validation directly rather than compressing first. If no safe, feasible submission exists, take only the next bounded action of the current task needed to resolve that blocker, or await the required result, then reassess. If neither is possible, report the concrete blocker. Do not start unrelated work, repeatedly poll unchanged status, or repeat an unchanged failed submission. Lack of a new discovery or a unique solution does not justify delay.`,
  L3: () =>
    'Final notice (L3): context usage is critically high. Pause other work at the earliest safe opportunity and complete compression now. The next turn must complete a successful compression, or the host will force one. Compress now using the supplied manifest below, calling compress_context with keep and a full summary of the listed blocks you are not keeping.',
}

/** 待强力说明：压缩区超过限额时附在已有的提示与状态面板上，不单独注入。 */
export const PENDING_STRONG_NOTE
  = 'Pending strong: the compression zone is over its budget line — the next compression is a strong one. The whole old compression zone folds into a single new summary block, and any information not written into the new summary is lost.'

/** 强制轮指令。 */
export const FORCED_COMPRESSION_INSTRUCTION
  = 'Forced strong compression: only compress_context is allowed this turn. The host rejects other tool calls. Call compress_context now before any other work.'

/** 强力重置说明。 */
export const STRONG_ZONE_INSTRUCTION
  = 'Strong compression replaces the entire compression zone with this summary. Include all still-needed information from every old compression-zone summary, as well as the unkept blocks in the current manifest.'

/** 动态摘要预算说明，随当前配置实时渲染。 */
function summaryBudgetLine(params: AccParams): string {
  return `Summary budget: at most min((compressed + merged old summaries) / ${params.summaryDivisor}, ${params.summaryBudgetMax}) tokens (hard cap ${params.summaryBudgetMax} tokens).`
}

/**
 * 清单指针：清单已随本轮第二条消息送达时提示直接使用，不再要求重复查询。
 * @param suppliedManifest - 清单是否随本轮消息一起送达（强制轮或 L3 通牒）。
 * @returns 指针行。
 */
function statusPointer(suppliedManifest: boolean): string {
  return suppliedManifest
    ? 'Compression manifest: use the manifest supplied in the next message directly — do not call context_status again.'
    : 'Compression manifest: call the context_status tool to list this round\'s candidate blocks (short ids).'
}

/**
 * 一行状态：档位、本次压缩方式、压缩区与活跃区总量、投影后总量、活跃块数。
 * 常规回本轮数仅出现在主动查询的非 L3、非强制 `[context-status]` 中。
 * @param fields - 本轮状态。
 * @param marker - 面的来源标记。
 * @param forced - 是否按强制轮渲染压缩方式。
 * @returns 状态行。
 */
export function statusRow(fields: AccStatusFields, marker: string, forced = false): string {
  const method = forced ? 'strong' : fields.method
  let row = `${marker} tier=${fields.tier} compress=${method} zone=${fields.zoneTokens} tokens active=${fields.activeTokens} tokens projected=${fields.projectedTokens} tokens activeBlocks=${fields.activeBlocks} exemptBlocks=${fields.exemptBlocks}`
  if (marker === '[context-status]' && !forced && fields.tier !== 'L3' && fields.breakevenTurns != null) {
    row += ` breakeven=${fields.breakevenTurns}t`
  }
  return row
}

const MANIFEST_PREAMBLE_HEAD
  = 'Current compression manifest (largest first; bN | tokens | age in user turns, 0t=current | preview). compress_context folds exactly the UNKEPT blocks of this list — keep ids must come from it, and one successful compress consumes it'

/** 清单前言；`suppliedManifest` 为真时提示这条消息就是当轮清单。 */
function manifestPreamble(suppliedManifest: boolean): string {
  return suppliedManifest
    ? `${MANIFEST_PREAMBLE_HEAD}. Compress from this list now:`
    : `${MANIFEST_PREAMBLE_HEAD}; call context_status again for the next round:`
}

/**
 * 本轮提示：可选顶部读数 + 状态行 + 档位指令（或强制指令）+ 强力说明 + 待强力说明 + 清单指针。
 * @param fields - 本轮状态。
 * @param params - 档位参数。
 * @param forced - 是否强制轮。
 * @param reading - 可选的顶部资源读数；预算非正时省略。
 * @returns 提示文本。
 */
export function renderEphemeral(
  fields: AccStatusFields,
  params: AccParams,
  forced = false,
  reading?: AccContextReading,
): string {
  const suppliedManifest = forced || fields.tier === 'L3'
  return [
    reading !== undefined && reading.budgetTokens > 0
      ? renderContextReading(reading.usedTokens, reading.budgetTokens)
      : '',
    statusRow(fields, '[compress-hint]', forced),
    forced ? FORCED_COMPRESSION_INSTRUCTION : fields.tier === 'none' ? '' : TIER_INSTRUCTIONS[fields.tier](params),
    forced || fields.method === 'strong' ? STRONG_ZONE_INSTRUCTION : '',
    fields.pendingStrong ? PENDING_STRONG_NOTE : '',
    forced || fields.tier !== 'none' ? summaryBudgetLine(params) : '',
    statusPointer(suppliedManifest),
  ].filter(line => line !== '').join('\n')
}

/**
 * 状态面板的头部：状态行、档位指令、强力说明与清单前言，不含清单正文。
 * @param fields - 本轮状态。
 * @param params - 档位参数。
 * @param forced - 是否强制轮。
 * @returns 面板头部文本。
 */
export function renderStatusHeader(fields: AccStatusFields, params: AccParams, forced = false): string {
  const suppliedManifest = forced || fields.tier === 'L3'
  return [
    statusRow(fields, '[context-status]', forced),
    forced ? FORCED_COMPRESSION_INSTRUCTION : fields.tier === 'none' ? '' : TIER_INSTRUCTIONS[fields.tier](params),
    forced || fields.method === 'strong' ? STRONG_ZONE_INSTRUCTION : '',
    fields.pendingStrong ? PENDING_STRONG_NOTE : '',
    summaryBudgetLine(params),
    manifestPreamble(suppliedManifest),
  ].filter(line => line !== '').join('\n')
}

/**
 * 状态面板：context_status 的返回，也是强制轮或最后通牒随提示送达的清单。
 * @param fields - 本轮状态。
 * @param params - 档位参数。
 * @param forced - 是否强制轮。
 * @returns 面板文本。
 */
export function renderStatus(fields: AccStatusFields, params: AccParams, forced = false): string {
  return [renderStatusHeader(fields, params, forced), fields.manifestText].filter(line => line !== '').join('\n')
}
