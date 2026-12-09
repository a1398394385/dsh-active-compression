---
description: "Model-driven context compaction with tiered notices, a block-level manifest, a byte-stable summary prefix, per-preset takeover, and log-derived stats."
kind: "package-reference"
---

# dsh-active-compression

![dsh-active-compression](assets/banner.png)

English | [中文](README.zh.md)

## Summary

`active-compression` lets the model fold its own settled history into a summary. Two tools expose a manifest of compressible blocks; a call keeps chosen blocks verbatim and replaces the oldest removed node with a summary, so every earlier byte stays cacheable. Notices start at L2, escalate to an L3 ultimatum, and force rounds where only compression runs. A settings section takes over preset compaction and reports per-compression metrics. The plugin is experimental, covers primary sessions only, and must sit beside `compaction-basic` with `auto: false`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Design basis](#design-basis)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin at the profile root, then switch a preset to it in **Settings → ACC compaction**. The toggle edits the profile patch: the preset's `@deepseek-ai/dsh-compaction-basic` gets `auto: false`, and `@deepseek-ai/dsh-command-compact` is disabled so `/compact` disappears. **Restore native** returns the preset to its inherited configuration. A deployment without the settings service can set those two fields by hand.

### When it takes over

The plugin loads in every profile and serves a session only when three conditions hold: the session is not a subagent; its scope provides a `BasicCompactionEngine` with `auto: false`; and no `compact` command is visible to its agent. Every other session falls back to its composition's compaction and sees no ACC system-prompt section, notices, or tools. The settings list shows the two conditions it can edit: `auto: on|off` on the preset's compaction-basic row and `/compact hidden|enabled` on its command row.

### What the model does

1. An eligible session carries a standing context-budget section in its system prompt: the CLOSED and SAFE checks, the summary contract, and the rule that an L3 or forced round outranks voluntary work. The plugin measures the request total before each step.
2. Above L1 the model can call `context_status` for the manifest, then `compress_context` with the `bN` ids to keep verbatim and a summary covering every block it does not keep. Below L2 no notice asks for compression; the standing section sets the boundary.
3. One call commits one batch: the `acc/compress` record, the summary, one empty `developer` message per removed range, a one-line stub result for every folded tool pair whose caller stays, and reasoning or text removals inside kept assistant messages. The batch is pre-validated as a whole; a rejected batch changes nothing, leaves the manifest unconsumed, and returns a stable code such as `ACC_INVALID_KEEP`, `ACC_OVER_TARGET`, or `ACC_SUMMARY_OVER_BUDGET`.

### Tiers and escalation

| Total | Behavior |
|---|---|
| At or below L1 | No notice. Both tools refuse with `ACC_CONTEXT_TOO_SMALL`. |
| Above L1, at or below L2 | No notice. The tools work, and the standing system prompt asks for a voluntary compression at the next settled boundary. |
| Above L2 | One milestone notice per crossed sub-line between L2 and L3; 10 sub-lines by default. A step that crosses several reports the highest one and never backfills. |
| Above L3 | One ultimatum notice plus the manifest. A step that ends above L3 without a successful compression forces the next step. |
| A forced step | Every request repeats the forced instruction, the manifest rides with it, and only `compress_context` runs; the guard applies after any approval. The compression is strong. |
| Three consecutive forced steps without a success | Native fallback: ACC notices stop, and every pre-step calls `compactIfNeeded('pressure')` until it compacts. A success clears the counters and returns the session to ACC. |
| Three native fallback errors | Both tools are disabled for the session, and the host log reports it. |
| Above the compression-zone limit while above L1 | The next compression is strong: it folds the frozen prefix and every older summary into one new summary. |
| A provider context-window overflow | The next pre-step enters native fallback without injecting a forced manifest. |

A compression counts as a success when it folds at least `minCompress` tokens, counting compressed blocks and summaries replaced by a strong reset. A smaller compression still commits; at L2 it returns a warning, and it does not reset escalation.

### Degrading

A durable log that ends inside a compression batch leaves the session degraded: both tools disappear, notices stop, and the host log reports the incomplete write group. A call that still reaches the runtime fails with `ACC_DEGRADED`. A degraded session never serves compressed history as if it were still present.

### Config

Each token setting carries its own unit: `%` reads it against the model's context window, `K` as thousands of tokens. The defaults below are the shipped percent set; a `%` field falls back to the fixed value in parentheses when the window is unknown.

| Field | Default | Meaning |
|---|---|---|
| `thinkingMode` | `'independent'` | `'with-tools'` keeps the reasoning block of a tool-calling message out of the manifest until its tool pairs fold. |
| `l1`, `l2`, `l3` | `25`, `50`, `80` (`%`) | Activation, pressure, and ultimatum lines. Input may be unordered: L3 is capped at 80% of the live window, then L2 is capped to L3 and L1 to L2. Unknown-window fallbacks are 200K, 400K, and 600K. |
| `target` (+ `targetUnit`) | `10` (`%`, 100K) | Verbatim ceiling for the blocks a compression keeps. |
| `minCompress` (+ `minCompressUnit`) | `15` (`%`, 150K) | Folded tokens a compression must reach to count as a success. |
| `summaryBudgetMax` (+ `summaryBudgetMaxUnit`) | `1` (`%`, 8K) | Hard ceiling for the summary budget. |
| `summaryDivisor` | `3` | Divisor applied to the folded tokens plus replaced summaries to derive the summary budget. |
| `tailTurns` | `4` | Recent turns the protected tail always keeps. |
| `tailTokens` (+ `tailTokensUnit`) | `1` (`%`, 10K) | Recent tokens the protected tail always keeps. |
| `tailUserMessages` | `20` | Additional recent real user inputs the tail keeps. |
| `milestoneSteps` | `10` | Notice lines spread evenly between L2 and L3; `0` keeps that band silent. |
| `zoneLimitRatio` (+ `zoneLimitUnit`) | `35` (`%`) | Upper bound the compression zone may occupy. An unknown window disables the limit. |

The matching unit fields are `l1Unit`, `l2Unit`, `l3Unit`, `targetUnit`, `minCompressUnit`, `summaryBudgetMaxUnit`, `tailTokensUnit`, and `zoneLimitUnit`. The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-active-compression) is the exhaustive source for every accepted field.

### Settings page

**Settings → ACC compaction** has three cards.

- **Compaction parameters**: the tier, budget, tail, and guard fields of this plugin's profile entry (the form does not expose `summaryDivisor`), grouped into units and scope, compression budget, protected tail, and forcing and guards. Each token row switches between `%` and `K`; an overridden row is tagged and can reset to its inherited value. One Save writes the staged edits as one mutation. A deployment without the settings service shows the card as unavailable.
- **Preset built-in compaction & /compact**: one row per editable Agent Preset with `auto: on|off` and `/compact hidden|enabled` tags and a **Use ACC** or **Restore native** button; **Take over all** and **Restore all** apply the same edit to every editable preset. Without `configEditor` the card is read-only.
- **Compression stats**: the totals and history described below, filtered by time range, with a model filter on the history.

### Compression stats

The stats card aggregates the `acc/compress` records of the selected time range: compression count, net tokens reduced, tokens never re-sent (that net reduction × requests after the compression), average summary tokens, compression extra input (uncached input plus cache reads and writes of the two tool requests), and average requests after. The history list adds, per record, the method, forced and tail-append tags, folded and kept counts, tokens before → after, summary and status-panel sizes, hint count, prefix retention, page faults, and extra input, output, cache read, and cache write. Every figure comes from the session log's usage and compression records; DSH records no money, so there is no cost column.

### In the chat view

`context_status` renders as one disclosure row with the active block count and context use; expanding it shows the full panel. `compress_context` renders as a centered phase line with the folded block count and freed tokens; when the model wrote a summary, the line expands to the summary text.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the block model, the measurement ledger, and the write plan; observable behavior is covered in [Use this package](#use-this-package). The design follows the inference-time, model-driven route of the paper survey: weights stay untouched, the model decides at semantic boundaries, and the host relies on append-only notices plus a native fallback.

### Block model

Every surface node that derives a message contributes blocks: one per `user` or `tool` node, and at most two per `assistant` message (`reasoning`, `text`). A tool pair is one block, keyed by its result node. The surface's tool-pairing ledger and readers that do not load this plugin see events, not the message projection, so a folded pair never loses its call alone: when the caller message keeps other blocks, the result becomes a one-line stub and the call stays; when nothing else stays, the caller and its results leave together. Blocks carry short ids `bN` that are monotonic, never reused, and derived by replaying the log, so no hidden state survives a restart. The manifest ranks blocks by size and caps its own rendering at 8,000 tokens; smaller blocks beyond the cap are exempt this round and return next round. The protected tail covers the current turn, then whole turns back to `tailTurns` or `tailTokens`, whichever comes first, plus the latest `tailUserMessages` real user inputs. Everything up to and including the last summary is frozen: a normal compression never selects it and never changes it, which is what keeps the request prefix byte-identical.

### Measurement ledger

The total is `anchor.promptTokens + (local − localAtAnchor)`, where the anchor is the provider-reported prompt usage of the latest assistant message and `local` is the heuristic price of `deriveMessages()` plus the request's tool schemas. A missing anchor, a model change, or an anchor that is no longer in the log falls back to the local estimate.

### Write plan

A compression computes one batch from the view before the write. The batch opens with the `acc/compress` record, then the summary, then one empty `developer` message per contiguous removed range (`source.kind: 'acc-void'`, which derives no model message), then one stub result per folded tool pair whose caller stays. Whole-node removals become contiguous ranges; the summary replaces the first removed node, or is appended when nothing was removed whole. Kept assistant messages keep their message identity and lose only folded `reasoning` and `text` blocks through the `acc/compress` message projection; a stub result is an ordinary single-node `tool/result` replacement that changes only the content. A strong compression adds the frozen prefix and every older summary to the fold, writes the summary at the oldest removed node, and records the replaced summaries. The record stores the method, depth, forced flag, tail-append flag, replaced summaries, token totals, hint count, and status-panel size.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: eligibility, tool registration, forced-round guard, notices, fallback, degradation |
| [`src/tools.ts`](src/tools.ts) | `context_status` and `compress_context` tool definitions |
| [`src/runtime.ts`](src/runtime.ts) | Session runtime, manifest, compression validation, notice decisions, turn settlement |
| [`src/surface-writes.ts`](src/surface-writes.ts) | Summary host, voided ranges, strong reset, the atomic batch |
| [`src/projection.ts`](src/projection.ts) | `acc/compress` event and its block-level message projection |
| [`src/rebuild.ts`](src/rebuild.ts) | Session projection that rebuilds nodes and short ids from the log |
| [`src/blocks.ts`](src/blocks.ts) | Block view, protected tail, manifest rendering |
| [`src/measure.ts`](src/measure.ts) | Measurement ledger and model route |
| [`src/plan.ts`](src/plan.ts) | Pure tier, milestone, round-plan, budget, and unit functions |
| [`src/hint.ts`](src/hint.ts) | Model-visible notice text |
| [`src/prompt.ts`](src/prompt.ts) | Standing context-budget system-prompt section |
| [`src/config.ts`](src/config.ts) | Deployment configuration and unit resolution |
| [`src/error.ts`](src/error.ts) | `AccCompactionError` and its codes |
| [`src/preset-toggle.ts`](src/preset-toggle.ts) | Preset takeover through `configEditor` |
| [`src/stats.ts`](src/stats.ts) | Log-derived compression metrics |
| [`src/summary.ts`](src/summary.ts) | Shared stats aggregation for host and browser |
| [`src/remote.ts`](src/remote.ts) | Typert remote for the settings section |
| [`src/types.ts`](src/types.ts) | Control and stats types shared by host and browser |
| [`src/client/`](src/client) | Settings section, config form, tool cards, locales |

</details>

-----

<a id="design-basis"></a>
## Design basis

The package applies the inference-time, model-driven route that [the landscape survey](agent-context-compaction-landscape.md) compares against training and serving approaches: no weight change, no external memory, and one new summary per compression.

| Decision | Evidence | How this package applies it |
|---|---|---|
| The model chooses the moment | SelfCompact; Focus | A standing CLOSED/SAFE rule and two tools; the host forces only from L3, after the model has had the whole L1..L2 band to act. |
| Append-only probes, prefix-stable summary | SelfCompact | Notices follow the step's real input; a summary replaces only the oldest removed node, so the frozen prefix stays byte-identical and later requests reuse it. |
| Keep what still needs exact bytes | CAT / SWE-Compressor; AgentFold | The manifest lists blocks with ids, size, age, and intent; `keep` holds those ids, and `target` caps their tokens. |
| Preserve goal, progress, and next actions | CAT; OpenHands Condensation | The summary contract has three fixed parts: established findings, workspace state, remaining actions. |
| Protect the recent window | CAT; CompactionRL | A turn floor, a token floor, and recent real user inputs stay out of the manifest. |
| Gentle prompts are not enough | Focus | Milestones, an ultimatum, and a guarded forced round; a native fallback keeps the session alive after repeated failure. |
| Loss has a measurable cost | CompAct-Bench; ACM | Net reduction, avoided re-send, prefix retention, and page faults come from the log; there is no external store or recall tool. |

Deliberately outside the package: ACON's offline optimization of the summary guide, AgentFold and CAT's weight training, Context-Folding's branch isolation, Parallel Context Compaction's serving-side split, and ACM's lossless recall. Subagent sessions never enter the ACC surface, so branch isolation remains the host's job. The survey's later phases map to deferred items in [Known Limitations](#known-limitations-and-deferred-work); the stats page is the observability piece that exists today.

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough.

- [Compaction seam](../../compaction/compaction/README.md) — the `CompactionEngine` service the fallback calls.
- [compaction-basic](../../compaction/compaction-basic/README.md) — the engine this plugin must be composed beside, and the owner of the fallback compression.
- [token-meter](../../llm/token-meter/README.md) — the heuristic prices the measurement ledger borrows.
- [Adding a package](../../../docs/cookbook/adding-a-package.md) — the Model Experience and catalog rules this README follows.
- [Agent context compaction landscape](agent-context-compaction-landscape.md) — the paper survey behind the design basis.

-----

<a id="model-experience"></a>
## Model Experience

### Context-budget system prompt

#### What the model sees

Every eligible session appends this section to its system prompt at order 8900. An ineligible session gets an empty string, so the section contributes no text.

##### The `acc:context-budget` section

```markdown
Context budget (ACC): follow these rules in priority order.

A final notice (L3) or a host-enforced forced round requires compression before other work. The voluntary checks below must not defer it. On a forced round, use the supplied manifest; the host blocks context_status and every other non-compress tool.

Otherwise, consider compression at a settled work boundary when accumulated settled or redundant history is worth folding. This is not an obligation after every step. An exploration-to-implementation transition, plan approval, pre-implementation review, or a subagent result alone is not a compression trigger.

For voluntary compression at L1 or L2, ground these safety checks in observed results and the latest user requirements. Do not print a checklist:
- CLOSED: the current bounded step, including its required immediate validation, has an observed outcome. An edit completing does not mean it was verified; a failed validation can be an outcome. Any command or subagent result needed to close this step must have arrived; a background job handle is not its final result. A user-requested pause or handoff is also a boundary: preserve any unverified state explicitly.
- SAFE: choose blocks individually from the current manifest. Fold blocks whose needed state can be recorded accurately; keep blocks that still require verbatim content. Preserve the latest requirements and decisions, exact errors, rejected approaches, unresolved branches, partial edits, and cross-file constraints. Keep only listed bN ids; do not list protected-tail or exempt blocks.

Lack of a new discovery or a unique solution is not itself a reason to defer compression. Repeated failures may be folded when their negative results and rejected approaches survive.

At an eligible boundary, call context_status for the current scope, or use its latest unconsumed result. If it reports that context is below the activation line, continue without compress_context; do not query again merely because another small step ended. Recheck after substantial history growth or a new pressure hint. At L1 or L2, if the remaining work is only 1–2 final steps (far fewer than the reported breakeven turns), finish directly instead of paying a compression rebuild tax.

Use the existing three-part summary: established findings, workspace state, and remaining actions. Cover every listed block not kept. Remaining actions must name a concrete next action or the diagnostic, decision, or pending result needed to proceed; update them after user steering. A unique solution is not required. For strong compression, also carry forward still-needed information from the old compression-zone summaries being replaced. Keep unresolved issues consistent with the remaining actions.

Respect the target and summary-budget limits. Do not discard required state just to fit. A normal compression must fold at least one listed block; strong compression may instead rewrite an existing compression zone. If no safe, feasible submission exists, follow the tier's continuation rule rather than submitting a known-invalid call.
```

#### Token effect

A fixed cost on every request of an eligible session, about 780 tokens by the heuristic estimate; zero for every other session.

#### KV Cache effect

Prefix-stable: the text depends only on eligibility. A preset switch or a change in the visible command scope adds or removes the whole section and invalidates reuse from the system prompt onward.

### Injected notices

#### What the model sees

Above L2, a step that crosses a new sub-line appends one `user` message: a status row such as `[compress-hint] tier=L2 compress=normal zone=0 tokens active=310000 tokens projected=285000 tokens activeBlocks=12 milestone=3/10`, the instruction for the current tier, and a pointer to `context_status`. An ultimatum or a forced round adds a second `[context-status]` message with the round's manifest. Above L3 the instruction becomes the final notice; a forced round repeats the forced instruction, reports `compress=strong`, and carries the manifest on every request. Nothing is injected at or below L2, including the whole band between L1 and L2.

#### Token effect

A few hundred tokens per notice. Milestones inject once per crossed sub-line, the ultimatum once, and a forced round two messages on every request until a compression succeeds.

#### KV Cache effect

A notice is appended after the real input of its step and persists as an ordinary `user` message, so it joins the stable prefix once later steps follow it. Injection decisions depend only on the durable log and the provider-reported usage, so a replayed session injects the same notices. A forced round extends the prefix by two messages per request; nothing before them changes.

### Tool schemas

#### What the model sees

The generated [`context_status` and `compress_context` schemas](../../../docs/tool-catalog.md#deepseek-aidsh-active-compression) expose one no-argument call and one call with `keep` (an array of `bN` ids from the current manifest) and `summary` (a string). Both tools are visible only to eligible primary sessions; a degraded or disabled session loses both.

#### Token effect

The two definitions are a fixed cost on every request where they are visible. `compress_context` leaves its own `summary` argument in the tool-call block, which stays in the context until a later compression folds it.

#### KV Cache effect

Prefix-stable while both definitions and their visibility are unchanged. A session that becomes degraded or disabled drops both definitions and invalidates reuse from the tools section.

### Compression summary

#### What the model sees

After a compression the folded blocks are gone from the request and one `user` message wrapped in `<acc-summary depth="N" method="normal|strong" blocks="K" tokens="T">` stands where the oldest removed node was, stating that it is an automatic checkpoint and that work continues from the messages after it. Kept blocks stay verbatim in place, including their message identity; a kept assistant message loses only the blocks that were folded. A folded tool pair whose caller stays keeps its call, and its result reads `[Tool result folded into the compression summary. Call the tool again if you need its output.]`.

#### Token effect

The folded tokens are replaced by a summary budgeted at (folded tokens + replaced old summaries) / `summaryDivisor`, capped at `summaryBudgetMax`. In a normal compression, everything before the summary, including earlier summaries and earlier kept blocks, keeps its exact bytes.

#### KV Cache effect

The tools, system, and everything up to and including the previous summary render byte-identically across a later normal compression; only the active region after the summary changes. A strong compression rewrites the frozen prefix and therefore invalidates reuse from the first summary on.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the package does not yet support. They are current constraints, not a task backlog.

- **Experimental** — no shipped preset enables ACC by default; a deployment takes over presets through the settings toggle or an equivalent profile edit.
- **Primary sessions only** — subagent sessions receive neither notices nor tools, and a long subagent run relies on whatever its own composition provides.
- **Forced rounds are strong** — a forced compression rebuilds the whole compression zone into one summary; anything the model leaves out of that summary is lost.
- **No recall of folded content** — the package keeps no external store and exposes no query tool; page faults in the stats only measure re-reads after a fold.
- **Native fallback is driven per step** — every pre-step during fallback calls `compactIfNeeded('pressure')`; whether it compacts is decided by `compaction-basic`'s own threshold, and a null result keeps fallback armed.
- **Degradation is reported to the host log only** — a session that loses its tools has no user-facing notice.
- **Client rendering is unverified** — whether a client draws the empty `developer` nodes as blank lines has not been checked.
- **`thinkingMode: 'with-tools'` is a minimum** — it only keeps the reasoning block of a tool-calling message out of the manifest; a provider that rejects replayed reasoning after a partial rewrite still has to be discovered by testing.
- **Forced-failure counters are volatile** — a restart resets the milestone, ultimatum, forced-round, and fallback counters, while the summary zone, candidates, and short ids are rebuilt from the log.
- **A folded tool pair leaves a stub when its caller stays** — the call and a one-line placeholder result remain in the context, because the session surface cannot remove a tool call without its result; a pair leaves whole only when nothing else of its caller message is kept.
- **No breakpoint-resume evaluation** — the stats are log-derived proxies; there is no CompAct-Bench-style suite that resumes a real task at 25%, 50%, and 75% progress after a compression.
- **Preset takeover needs the settings service** — without `configEditor` the preset card is read-only, and without `configForms` the parameter card is unavailable; those edits then go to the profile patch by hand.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open directions that are not decided. It is explicitly non-authoritative — shipped behavior, limits, and accepted rationale live in the sections above, the package code, and the linked Agent Notes.

Open directions: ACON-style offline optimization of the summary guide from failed compressions; an ACM-style external store with a recall tool for folded content; a CompAct-Bench-style breakpoint-resume regression suite; a separate append-only summary region in the session surface, which would let a later summary sit before every kept block without a core change to `SurfaceOp`; sharing one threshold source with `compaction-basic`; and a user-facing signal for a degraded session.

</details>