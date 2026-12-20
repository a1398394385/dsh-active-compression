/**
 * 模型可见的压缩提示文案：状态行、档位指令、强制轮与强力说明、清单指针与清单前言。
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
  manifestText: string
}

/** 各档位的固定指令。 */
export const TIER_INSTRUCTIONS: Record<'L1' | 'L2' | 'L3', (p: AccParams) => string> = {
  L1: () =>
    'Context total is above the activation line (L1). Continue the current step, including its required validation. At the next settled boundary, apply the CLOSED and SAFE checks using the latest context_status manifest. Compress useful settled or redundant history when safe and feasible. Before calling compress_context, you MUST first write or update this session\'s checkpoint .acc-checkpoints/ACC_CHECKPOINT.<DSH_SESSION_ID>.md and confirm success as required by the standing checkpoint rule. No confirmed checkpoint write, no compression. Otherwise, continue the current task and reconsider after a relevant state change.',
  L2: p =>
    `Context total is large (L2). Prioritize compression at the next settled boundary; do not interrupt the current step or its required validation. Apply the CLOSED and SAFE checks using the latest context_status manifest. Compress a safe subset promptly, keeping only listed bN ids that require verbatim content; keep must be at most ${p.target} tokens. At an L2 boundary with more than 1–2 final steps remaining, first create or update this session's checkpoint .acc-checkpoints/ACC_CHECKPOINT.<DSH_SESSION_ID>.md as a compact rolling snapshot and confirm the write succeeded before starting another substantive step—even if you are not compressing this turn. Never wait for L3 or a forced round. Before any compress_context call, ensure the checkpoint is current; no confirmed checkpoint write, no compression.

If the task has only 1–2 final steps left (far fewer than the reported breakeven turns), finish directly instead of compressing. If no safe, feasible submission exists, take only the next bounded action of the current task needed to resolve that blocker, or await the required result, then reassess. If neither is possible, report the concrete blocker. Do not start unrelated work, repeatedly poll unchanged status, or repeat an unchanged failed submission. Lack of a new discovery or a unique solution does not justify delay.`,
  L3: () =>
    'Final notice (L3): context usage is critically high. Pause other work at the earliest safe opportunity and complete compression now. The next turn must complete a successful compression, or the host will force one. Before compressing, immediately update this session\'s checkpoint .acc-checkpoints/ACC_CHECKPOINT.<DSH_SESSION_ID>.md with all still-needed state and confirm the write succeeded; do not wait for the next forced turn. Then call context_status if needed and compress_context with a full summary of the listed blocks you are not keeping. The summary must name the resolved checkpoint path as the detailed recovery document and state that the checkpoint is current. If this is already a forced round, follow the forced-round checkpoint rule instead.',
}

/** 待强力说明：压缩区超过限额时附在已有的提示与状态面板上，不单独注入。 */
export const PENDING_STRONG_NOTE
  = 'Pending strong: the compression zone is over its budget line — the next compression is a strong one. The whole old compression zone folds into a single new summary block, and any information not written into the new summary is lost. Before submitting that compression, you MUST first write or update this session\'s checkpoint .acc-checkpoints/ACC_CHECKPOINT.<DSH_SESSION_ID>.md and confirm the write succeeded.'

/** 强制轮指令。 */
export const FORCED_COMPRESSION_INSTRUCTION
  = 'Forced strong compression: only compress_context is allowed this turn. The host rejects other tool calls. A current session checkpoint at .acc-checkpoints/ACC_CHECKPOINT.<DSH_SESSION_ID>.md on disk was required before reaching this emergency round: if you already wrote or updated it and confirmed success, call compress_context now. If it is missing or stale, call compress_context with the most accurate summary possible, explicitly state that the session checkpoint is missing or stale, and immediately after compression write or update this session\'s checkpoint before any other work. This emergency recovery is only for an earlier omission and is never a planned path. Never claim a checkpoint is current unless the write was confirmed.'

/** 强力重置说明。 */
export const STRONG_ZONE_INSTRUCTION
  = 'Strong compression replaces the entire compression zone with this summary. Include all still-needed information from every old compression-zone summary, as well as the unkept blocks in the current manifest. Before calling compress_context, this session\'s checkpoint .acc-checkpoints/ACC_CHECKPOINT.<DSH_SESSION_ID>.md must be updated on disk with that still-needed information and the write confirmed; the summary must name the resolved checkpoint path and remain consistent with it.'

/**
 * 清单指针：清单本身在 context_status 里，提示只给一行指针。
 * @param forced - 强制轮时清单已随同一条消息送达，指针改为"上面的返回"。
 * @returns 指针行。
 */
function statusPointer(forced: boolean): string {
  return forced
    ? 'Compression manifest: the context_status return above lists this round\'s candidate blocks (short ids) — compress from it now.'
    : 'Compression manifest: call the context_status tool to list this round\'s candidate blocks (short ids).'
}

/**
 * 一行状态：档位、本次压缩方式、压缩区与活跃区总量、投影后总量、活跃块数。
 * @param fields - 本轮状态。
 * @param marker - 面的来源标记。
 * @param forced - 是否按强制轮渲染压缩方式。
 * @returns 状态行。
 */
export function statusRow(fields: AccStatusFields, marker: string, forced = false): string {
  const method = forced ? 'strong' : fields.method
  return `${marker} tier=${fields.tier} compress=${method} zone=${fields.zoneTokens} tokens active=${fields.activeTokens} tokens projected=${fields.projectedTokens} tokens activeBlocks=${fields.activeBlocks}`
}

const MANIFEST_PREAMBLE_HEAD
  = 'Current compression manifest (largest first; bN | tokens | age in user turns, 0t=current | preview). compress_context folds exactly the UNKEPT blocks of this list — keep ids must come from it, and one successful compress consumes it'

/** 清单前言；`forced` 为真时提示这条消息就是当轮清单。 */
function manifestPreamble(forced: boolean): string {
  return forced
    ? `${MANIFEST_PREAMBLE_HEAD}. Compress from this list now:`
    : `${MANIFEST_PREAMBLE_HEAD}; call context_status again for the next round:`
}

/**
 * 本轮提示：状态行 + 档位指令（或强制指令）+ 强力说明 + 待强力说明 + 清单指针。
 * 清单不在这里，模型通过 context_status 取。
 * @param fields - 本轮状态。
 * @param params - 档位参数。
 * @param forced - 是否强制轮。
 * @returns 提示文本。
 */
export function renderEphemeral(fields: AccStatusFields, params: AccParams, forced = false): string {
  return [
    statusRow(fields, '[compress-hint]', forced),
    forced ? FORCED_COMPRESSION_INSTRUCTION : fields.tier === 'none' ? '' : TIER_INSTRUCTIONS[fields.tier](params),
    forced || fields.method === 'strong' ? STRONG_ZONE_INSTRUCTION : '',
    fields.pendingStrong ? PENDING_STRONG_NOTE : '',
    statusPointer(forced),
  ].filter(line => line !== '').join('\n')
}

/**
 * 里程碑提示：状态行行尾带子线序号，后接当前档位指令。
 * @param fields - 本轮状态。
 * @param params - 档位参数。
 * @param milestone - 已越过的子线序号。
 * @returns 提示文本。
 */
export function renderMilestone(fields: AccStatusFields, params: AccParams, milestone: number): string {
  return [
    `${statusRow(fields, '[compress-hint]')} milestone=${milestone}/${params.milestoneSteps}`,
    TIER_INSTRUCTIONS[fields.tier as 'L1' | 'L2' | 'L3'](params),
    fields.method === 'strong' ? STRONG_ZONE_INSTRUCTION : '',
    fields.pendingStrong ? PENDING_STRONG_NOTE : '',
    statusPointer(false),
  ].filter(line => line !== '').join('\n')
}

/**
 * 状态面板：context_status 的返回，也是强制轮随提示送达的清单。
 * @param fields - 本轮状态。
 * @param params - 档位参数。
 * @param forced - 是否强制轮。
 * @returns 面板文本。
 */
export function renderStatus(fields: AccStatusFields, params: AccParams, forced = false): string {
  return [
    statusRow(fields, '[context-status]', forced),
    forced ? FORCED_COMPRESSION_INSTRUCTION : fields.tier === 'none' ? '' : TIER_INSTRUCTIONS[fields.tier](params),
    forced || fields.method === 'strong' ? STRONG_ZONE_INSTRUCTION : '',
    fields.pendingStrong ? PENDING_STRONG_NOTE : '',
    manifestPreamble(forced),
    fields.manifestText,
  ].filter(line => line !== '').join('\n')
}
