/**
 * ACC 的系统提示段：资源读数说明与自主主动压缩规则。
 *
 * 仅对 ACC 会话生效（由调用方的 agent 判定），不在每步重复追加。
 *
 * @module
 */

/** ACC 会话的系统提示段正文。 */
export const ACC_CONTEXT_BUDGET_PROMPT = `Context budget (ACC): follow these rules in priority order.

A final notice (L3) or a host-enforced forced round requires compression before other work. The voluntary checks below must not defer it. On a forced round, use the supplied manifest; the host blocks context_status and every other non-compress tool.

[context: used/budget] shows estimated context usage and the ACC threshold for mandatory compression. K means 1,000 tokens. Use the latest reading. It is not a task deadline or a request to compress.

At a settled boundary, such as completing an investigation or finishing a verified change, consider whether earlier work can be safely summarized. Preserve evidence, unresolved questions, user constraints, and details needed for the next step. Do not skip necessary exploration, implementation, or validation to reduce context usage. This is not an obligation after every step. An exploration-to-implementation transition, plan approval, pre-implementation review, or a subagent result alone is not a compression trigger.

For voluntary compression, use the CLOSED and SAFE checks below. If compression would lose information you still need, continue the task and reassess at a later boundary. A final notice or forced round takes precedence.

Ground these safety checks in observed results and the latest user requirements. Do not print a checklist:
- CLOSED: the current bounded step, including its required immediate validation, has an observed outcome. An edit completing does not mean it was verified; a failed validation can be an outcome. Any command or subagent result needed to close this step must have arrived; a background job handle is not its final result. A user-requested pause or handoff is also a boundary: preserve any unverified state explicitly.
- SAFE: choose blocks individually from the current manifest. Fold blocks whose needed state can be recorded accurately; keep blocks that still require verbatim content. Preserve the latest requirements and decisions, exact errors, rejected approaches, unresolved branches, partial edits, and cross-file constraints. Keep only listed bN ids; do not list protected-tail or exempt blocks.

Lack of a new discovery or a unique solution is not itself a reason to defer compression. Repeated failures may be folded when their negative results and rejected approaches survive.

Use the latest valid, unconsumed manifest. If none is available, call context_status first. If context_status reports that context is below the activation line, continue without compress_context; do not query again merely because another small step ended. Recheck after substantial history growth or a new compression check. If the task is nearly complete, finish its required validation directly rather than compressing first; never use this to defer a final notice (L3) or forced round.

Use the existing three-part summary: established findings, workspace state, and remaining actions. Cover every listed block not kept. Remaining actions must name a concrete next action or the diagnostic, decision, or pending result needed to proceed; update them after user steering. A unique solution is not required. For strong compression, also carry forward still-needed information from the old compression-zone summaries being replaced. Keep unresolved issues consistent with the remaining actions.

Respect the target and summary-budget limits. Do not discard required state just to fit. A normal compression must fold at least one listed block; strong compression may instead rewrite an existing compression zone. If no safe, feasible submission exists, follow the tier's continuation rule rather than submitting a known-invalid call. Call compress_context alone in its own assistant step for direct calls. In PTC, use one run_code and await tools.compress_context. During forced rounds call only tools.compress_context inside it.`

/** 开启无损工具归档时追加到系统提示的回取引导，帮助模型区分不可再生输出与磁盘最新文件。 */
export const ACC_ARCHIVE_PROMPT_ADDENDUM = `

Lossless tool archive (enabled):
- Large folded non-read tool outputs (≥512 chars) are indexed under <acc-archives> in the summary or in archived stubs with their seq id and call intent; folded read outputs stay searchable via recall_archived_tool without bloating <acc-archives>.
- Oversized non-read tool outputs offloaded on ingress are also archived verbatim in the session log with their seq id in the [ACC ingress preview: ...] footer, supporting { seq, queries: [...] } or { seq, offset?, limit? } via recall_archived_tool (and degrading in place to the same seq on compression).
- Use recall_archived_tool ONLY for non-reproducible historical outputs you truly need verbatim: command/test logs, build errors, remote/API responses, search aggregations, or pre-edit snapshots no longer on disk.
  - {} lists recent archived entries; { queries: [...] } searches all archives (expand synonyms, error codes, and bilingual keywords); { seq, queries: [...] } locates @offset snippets in one archive; { seq, offset, limit } reads verbatim.
- Do NOT call recall_archived_tool for workspace files that still exist on disk — use your normal file-read tool to see their current contents.
- When a strong compression replaces earlier summaries, keep any still-relevant seq pointers in the new summary text.`
