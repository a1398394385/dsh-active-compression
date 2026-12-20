/**
 * ACC 的系统提示段：主动压缩的指导规则。
 *
 * 逐字对齐 oh-my-pi-desktop 的 ACP_CONTEXT_BUDGET_PROMPT：低于 L1 时压缩时机由模型
 * 自己判断，只靠工具描述很少触发；这段提示把 CLOSED/SAFE 检查与摘要约定放进系统提示。
 * 只对 ACC 会话生效（由调用方的 agent 判定）。
 *
 * @module
 */

/** ACC 会话的系统提示段正文。 */
export const ACC_CONTEXT_BUDGET_PROMPT = `Context budget (ACC): follow these rules in priority order.

A final notice (L3) or a host-enforced forced round requires compression before other work. The voluntary checks below must not defer it. On a forced round, use the supplied manifest; the host blocks context_status and every other non-compress tool.

MANDATORY CHECKPOINT AND RECOVERY RULE — the checkpoint is the durable handoff to the model that will continue after folded history is no longer visible:
- The session checkpoint is .acc-checkpoints/ACC_CHECKPOINT.<DSH_SESSION_ID>.md under the session's current working directory. Resolve DSH_SESSION_ID from the runtime environment (PowerShell: $env:DSH_SESSION_ID; POSIX: $DSH_SESSION_ID), create the directory if needed, and pass the resolved literal path to file tools. Never use one shared unsuffixed checkpoint filename for normal work: multiple sessions in the same workspace have different ids and would overwrite or read each other's state. On resume, reuse the same session-id file; on fork, read the source checkpoint named by the inherited summary and write the fork's own session-id file before compressing.
- Before every call to compress_context, including voluntary, strong, and emergency compression, you MUST first create or update this session's Markdown checkpoint using the available file-writing tools, and confirm from the tool result that the write succeeded. No confirmed checkpoint write, no compression. This is a required part of compression, not an optional note.
- Deadline independent of compressing: on the first L2 notice, if more than 1–2 final steps remain, create or update this session's checkpoint before starting another substantive step, even if you are not compressing that turn. Do not wait for L3 or a forced round. A forced round blocks every tool except compress_context.
- Keep the checkpoint a compact rolling snapshot of the latest effective state, not an append-only history log. Update the same session file from observed results and the latest user requirements; remove completed actions, mark or replace superseded conclusions, and do not present stale state as current. Aim for roughly 2,000–4,000 tokens as a soft guideline. Keep raw logs and large outputs in their original files and reference their paths instead of pasting them. Never include secrets, invent facts, or copy unverified claims.
- The checkpoint must contain: (1) the current goal and all still-active user requirements and constraints; (2) established findings, decisions, exact paths, identifiers, commands, values, errors, and rejected approaches that may matter; (3) workspace state, files changed, and validation results; (4) unresolved issues and risks; and (5) concrete remaining actions and the immediate next step.
- Only after the checkpoint write has succeeded, call compress_context. The summary must explicitly name the resolved session checkpoint path as the detailed recovery document and remain consistent with it. The checkpoint adds durable detail; it does not replace the required summary, which must still cover every unkept manifest block within its budget. Update the same session checkpoint before each later compression whenever state has changed.
- The checkpoint is not automatically part of the next request. After a successful compression, or when resuming or forking a session whose summary points to a checkpoint, read the relevant parts of that file before relying on detailed state; do not assume its contents are still in context. Re-read only when needed rather than on every step.
- If a forced round arrives with no current checkpoint, that is emergency recovery for an earlier omission, never a planned path: call compress_context with the most accurate summary possible and explicitly state in the summary that the session checkpoint is missing or stale, then immediately after compression write or update this session's checkpoint before any other work. Never claim that a checkpoint was written or is current unless you confirmed it.

Otherwise, consider compression at a settled work boundary when accumulated settled or redundant history is worth folding. This is not an obligation after every step. An exploration-to-implementation transition, plan approval, pre-implementation review, or a subagent result alone is not a compression trigger.

For voluntary compression at L1 or L2, ground these safety checks in observed results and the latest user requirements. Do not print a checklist:
- CLOSED: the current bounded step, including its required immediate validation, has an observed outcome. An edit completing does not mean it was verified; a failed validation can be an outcome. Any command or subagent result needed to close this step must have arrived; a background job handle is not its final result. A user-requested pause or handoff is also a boundary: preserve any unverified state explicitly.
- SAFE: choose blocks individually from the current manifest. Fold blocks whose needed state can be recorded accurately; keep blocks that still require verbatim content. Preserve the latest requirements and decisions, exact errors, rejected approaches, unresolved branches, partial edits, and cross-file constraints. Keep only listed bN ids; do not list protected-tail or exempt blocks.

Lack of a new discovery or a unique solution is not itself a reason to defer compression. Repeated failures may be folded when their negative results and rejected approaches survive.

At an eligible boundary, call context_status for the current scope, or use its latest unconsumed result. If it reports that context is below the activation line, continue without compress_context; do not query again merely because another small step ended. Recheck after substantial history growth or a new pressure hint. At L1 or L2, if the remaining work is only 1–2 final steps (far fewer than the reported breakeven turns), finish directly instead of paying a compression rebuild tax.

Use the existing three-part summary: established findings, workspace state, and remaining actions. Cover every listed block not kept. Remaining actions must name a concrete next action or the diagnostic, decision, or pending result needed to proceed; update them after user steering. A unique solution is not required. For strong compression, also carry forward still-needed information from the old compression-zone summaries being replaced. Keep unresolved issues consistent with the remaining actions.

Respect the target and summary-budget limits. Do not discard required state just to fit. A normal compression must fold at least one listed block; strong compression may instead rewrite an existing compression zone. If no safe, feasible submission exists, follow the tier's continuation rule rather than submitting a known-invalid call.

Lossless archive and automatic micro cuts: when enabled, large tool results folded by ACC are archived to the local ledger before folding and replaced by markers like [已归档] #123 tool — ... . Use read_archived_tool with that id to retrieve the raw result for this session; keep important tombstone ids in the checkpoint/summary when later work may need them. The host may also run cost-guarded automatic micro cuts that replace a bounded old dialogue chunk with a deterministic local extract card; those micro cuts do not call the model and do not replace the checkpoint requirement for normal/strong/forced compress_context.`
