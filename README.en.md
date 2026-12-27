# dsh-active-compression

![dsh-active-compression](assets/banner.png)

English | [中文](README.md)

[Overview](#what-we-built) · [Design Philosophy](#design-philosophy) · [Benchmarks](#benchmarks) · [References](#references--further-reading) · [Installation](#installation)

**Let long-horizon agents decide *when* to compact, *what* to keep verbatim, and *what* to fold — a model-driven active context compression plugin for DSH (DeepSeek Harness).**

https://github.com/user-attachments/assets/b121cb75-1f31-44b8-a7a1-663dd220fe6e

## What We Built

In long-horizon tasks spanning dozens or hundreds of tool calls, traditional agent harnesses do one thing: wait until context hits a hard ceiling (such as 80%), then sweep older history into a single summary.

`dsh-active-compression` flips that model by turning context compaction into an **active, model-driven capability**:

- **Frozen Prefix Guard (left)**: System prompts, tool definitions, and everything up to the prior summary stay **byte-identical**, keeping KV-cache hits intact on subsequent turns.
- **Selective Verbatim Retention**: Compressible history is exposed as a numbered block manifest (`b1, b2, ...`). The model can **freely cherry-pick non-consecutive blocks** to keep verbatim (exact errors, partial edits, cross-file constraints).
- **Protected Tail Guard (right)**: Recent turns, recent tokens, and recent real user messages are automatically shielded from the manifest so active work is never cut off mid-flight.
- **Compact Summary Replacement**: All remaining redundant exploration folds into one structured summary placed at the oldest removed node, reclaiming most of the context window.

## Design Philosophy

Under finite context windows, most context-compression approaches are compromises driven by **cost and KV-cache reuse** — using fixed thresholds, rigid rules, or algorithmic cards to decide on the model's behalf what to keep and what to drop.

To be honest, **much of our current implementation compromises on cost as well** (if cost didn't matter, the ideal version would let the model prune and curate its context on every single step). The one principle we genuinely refuse to give up is simple:

**Hand the decision of what stays and what goes back to the model — with minimal human meddling and no rigid micromanagement.**

After all, humans are small carbon-based models; we can't guess what a hundred-billion-parameter silicon model actually needs to remember at any given moment. All we do is present history as selectable blocks, expose clear resource readings, and provide a safety fallback — the judgment stays with the model.

## Why: Ideas from Recent Research

Long-horizon agents in software engineering (SWE) and deep research routinely accumulate hundreds of thousands to millions of tokens per task. Leaving context uncompressed — or relying solely on fixed thresholds — causes two recurring failures:

1. **Context Rot & Quadratic Cost**: Stale, redundant, or failed exploration trajectories pollute attention and drive prefill cost and latency up quadratically (for example, OpenHands measured average latency climbing to 16s by turn 100 without compaction).
2. **Threshold–Boundary Mismatch**: Fixed thresholds are blind to task semantics — they can sever an active multi-step reasoning chain mid-flight while failing to clean up already-settled subtasks until much later.

Between 2025 and 2026, academia and industry converged on four main approaches to *"when to compact, what to keep, and how to resume reliably"* (see the full 15-paper survey in [agent-context-compaction-landscape.md](agent-context-compaction-landscape.md)):

| Direction | Representative Work | Core Idea |
|---|---|---|
| **Training-free Inference Scaffolding** | SelfCompact, Focus, ACON, OpenHands Condensation | Keep weights untouched; close the loop at inference time via criterion-gated self-checks, explicit compaction tools, goal-aware summaries, and KV-cache-friendly append-only probes. |
| **Structured Workspace & SFT** | AgentFold, CAT / SWE-Compressor, ReSum | Structure context into immutable anchors, evolving memory, and a recent verbatim window, or fine-tune models on reconstructed trajectories for multi-scale folding. |
| **End-to-End RL & External Memory** | Context-Folding (FoldGRPO), CompactionRL, SUPO, RECAP, ACM | Jointly optimize acting and summarizing via RL, roll back KV cache on branch return, or offload compressed spans to external memory with ID-based recall. |
| **Serving & Evaluation Infrastructure** | InftyThink, Parallel Context Compaction, CompAct-Bench | Parallelize block-wise summarization to curb tail latency, and evaluate summaries by breakpoint-resume task completion rather than text similarity. |

## Our Design Philosophy & Implementation

`dsh-active-compression` deliberately starts on **Direction 1 (training-free, inference-time, model-driven)**: zero weight fine-tuning, zero external storage dependencies, drop-in usability for existing DSH sessions — while bringing structured workspace discipline and real observability into the harness.

Here is what we drew from the literature and how it translates into our design:

| Design Choice | Inspired By | How We Implemented It |
|---|---|---|
| **Model chooses the semantic boundary** | SelfCompact, Focus | A standing `CLOSED` (step settled) and `SAFE` (essential state preserved) rule in the system prompt plus two tools (`context_status`, `compress_context`), leaving the entire L1 (25%) → L2 (50%) band for voluntary compression. |
| **Append-only notices & prefix-stable summaries** | SelfCompact | Pressure notices append after the current step; normal compression replaces only the earliest removed node, keeping everything before it byte-identical for KV-cache reuse. |
| **Block-level cherry-picking** | CAT / SWE-Compressor, AgentFold | History is indexed into monotonic `bN` blocks with size, age, and intent. The model passes `keep` to retain non-consecutive blocks verbatim under a budget cap, folding everything else. |
| **Three-part goal-aware summary** | CAT, OpenHands Condensation | Every summary follows a fixed three-part contract — **established findings**, **workspace state**, and **remaining actions** — so work resumes cleanly without losing direction. |
| **Shielded recent tail** | CAT, CompactionRL | A protected tail (bounded by recent turns, tokens, and recent real user inputs) stays out of the manifest so ongoing tool chains and user steering stay intact. |
| **Tiered escalation & native safety net** | Focus | Because gentle prompts alone let models procrastinate, we combine four layers: **neutral context readings** (`[context: used/budget]` on 5% effective-L3 deltas), **standing system-prompt guidance**, **step-based L2 checks & pressure warnings** (8/5/3-step intervals across L2 thirds, +10% new compressible opportunity trigger, 5% headroom or 3-step trend warning), and **L3 ultimatum → forced strong compression → native `compaction-basic` fallback**. |
| **Measurable compression economics** | CompAct-Bench, ACM | A dedicated **Settings → ACC compaction** panel handles per-preset takeover, parameter tuning, and log-derived metrics (net tokens saved, avoided re-sends, prefix cache retention, and post-fold page faults). |

### Scope & Future Directions

To keep `v0.4.0` focused and reliable, several research directions are intentionally left outside the package for now:

- **Primary sessions only**: Subagent sessions already provide natural branch isolation in DSH and stay on their own compaction composition.
- **PTC mode not supported yet**: Presets using `@deepseek-ai/dsh-tool-registry-ptc` (Programmatic Tool Calling, exposing only `run_code` at the top level) are not supported for ACC takeover yet; the settings panel marks them as unsupported and blocks switching, and runtime PTC sessions stay on native DSH compaction.
- **No weight training or external lossless recall yet**: Offline summary-guide optimization (ACON), external memory with `query_memory` recall (ACM), and 25% / 50% / 75% breakpoint-resume regression suites (CompAct-Bench) remain open directions for future iterations.

## Benchmarks

![600K dual-benchmark summary: MC-Clone v4.2 Track S and Backend-Marathon-V2](assets/benchmarks-600k.png)

All evaluations use `magpie / group/deepseek-flash` (1M context), priced at DeepSeek Flash peak rates (uncached ¥2/M, cache read ¥0.04/M, output ¥8/M):

| Report | Task | Key Finding |
|---|---|---|
| [MC-Clone v4.2 Track S (550K/600K)](benchmarks/mc-clone-track-s/REPORT.md) | 73-task WebGL2 voxel engine (relaxed window) | Standard + ACC is **19.5% faster, 18.2% cheaper**, with **56.0% vs 23.3%** GPU reduction and intact geometry |
| [MC-Clone v4.2 Track S (300K pressure)](benchmarks/mc-clone-track-s-300k/REPORT.md) | 73-task WebGL2 voxel engine (300K ceiling) | ACC reclaims **>3.5×** more tokens per compaction (-9.7% cost); forcing 300K degrades visual quality on both |
| [Backend-Marathon-V2 (15 tasks)](benchmarks/backend-marathon-v2/REPORT.md) | Cross-language backend repair · 287 hidden judge tests | **ACC scores `95/120` (Tier S, tying #3 on the official board)**, +15 pts / -21.4% cost vs native; `K1` reclaims **`536.2K`** vs `84K–113K` |

### Backend-Marathon-V2 (15 Tasks · `1M / 384K / high`)

| Metric | Official Board DeepSeek Flash | Native Standard | PTC | Standard + ACC |
|---|---:|---:|---:|---:|
| Score / Tier | `63/120` · B | `80/120` · A | `93/120` · S | **`95/120` · S** |
| Passed | `12/15` | `13/15` | `14/15` | **`14/15`** |
| Wall-clock time | — | `313.1 min` | **`254.0 min`** | `259.8 min` |
| Peak cost | — | `¥33.88` | `¥29.59` | **`¥26.63`** |
| Tokens reclaimed / compact | — | `105.9K` / `112.8K` | `83.9K` / `86.2K` | **`536.2K` (`4.9×–6.3×`)** |

> Attribution note: Only `K1` (all three groups) and `K2` (PTC) triggered compaction, so the `95` vs `93` gap includes single-run variance; the undisputed mechanism difference is `536.2K` vs `84K–113K` tokens reclaimed per compaction. Full breakdown: [REPORT.md](benchmarks/backend-marathon-v2/REPORT.md) (in Chinese).

### MC-Clone v4.2 Track S (550K/600K)

Full report, source audit, and screenshots: [benchmarks/mc-clone-track-s/REPORT.md](benchmarks/mc-clone-track-s/REPORT.md) (in Chinese).

| Metric | Standard (Native · R1) | PTC (Native · R2) | Standard + ACC (R2) |
|---|---:|---:|---:|
| Request config | default effort / 800K | `high` / `maxTokens: 384K` | `high` / `maxTokens: 384K` |
| Checklist / Independent CI | 73/73 · **260/261 failed** | 73/73 · 245/245 passed | 73/73 · **250/250 passed** |
| Wall-clock time | `~197 min` | `160.4 min` | **`129.2 min` (-19.5% vs PTC)** |
| Input tokens P50 | `410.8K` | `311.1K` | **`282.3K`** |
| Uncached / Output | `2.35M / 1.25M` | `1.92M / 1.25M` | **`0.77M / 1.07M`** |
| Estimated peak cost | `¥25.04` | `¥19.71` | **`¥16.13` (-18.2% vs PTC)** |
| Compactions | 2 passive (`800K→212K+`) | 3 passive (`550K→136K+`) | **2 model-driven** (`545K→61K`, `623K→78K`) |
| GPU reduction / Worker | — | `23.33%` / `1.82×` (6w) | **`56.02%` / `2.46×–2.97×` (8w)** |
| Default `/` live scene | full world (purple/red tint, 1 CI fail) | `3×3` debug tile; inverted winding holes | **full streaming world, solid** (default `fly: false`, inverted mouse) |

> Note: Standard is from Round 1 (no explicit `reasoningEffort`, 800K trigger). PTC and Standard + ACC are from Round 2 (explicit `high` + `maxTokens: 384000`, 550K trigger). Full clean outputs are included directly in this repo: [standard-r1](benchmarks/mc-clone-track-s/outputs/standard-r1/) · [ptc-r2](benchmarks/mc-clone-track-s/outputs/ptc-r2/) · [standard-acc-r2](benchmarks/mc-clone-track-s/outputs/standard-acc-r2/). Known defects for each run are documented in [REPORT.md](benchmarks/mc-clone-track-s/REPORT.md).

![Three-way live output comparison: Standard R1 (left), PTC R2 spawn island (middle), ACC R2 forest hillside (right)](benchmarks/mc-clone-track-s/assets/compare-3way.png)

## Installation

> Compatibility: DSH `>=0.3.0-rc.2 <0.4.0` (PTC-mode presets are not supported yet)

### Option 1: Install from npm (recommended)

```sh
dsh plugin add dsh-active-compression
```

### Option 2: Install from GitHub

```text
https://github.com/a1398394385/dsh-active-compression
```

Install and mount the plugin at your DSH profile root, then open **Settings → ACC compaction** to switch any Preset to **Use ACC** (or **Restore native** anytime) and tune thresholds or budgets.

### Option 3: Let Your AI Install It for You

Copy and send the prompt below to your AI coding assistant (such as DSH, Claude Code, or Cursor) to handle cloning, building, mounting, and verification:

```text
Please install and enable the dsh-active-compression plugin in my current DSH (DeepSeek Harness) environment:

1. Fetch the plugin from GitHub: [https://github.com/a1398394385/dsh-active-compression](https://github.com/a1398394385/dsh-active-compression)
2. Verify my DSH version satisfies >=0.3.0-rc.2 <0.4.0, install dependencies, and build the package if needed (pnpm install && pnpm run build).
3. Mount dsh-active-compression at my DSH profile root while keeping @deepseek-ai/dsh-compaction-basic available as the native fallback engine.
4. Show me how to switch my target Preset to ACC in Settings -> ACC compaction (or, with my confirmation, update the target Preset to set compaction-basic to auto: false and disable dsh-command-compact).
5. Verify the plugin loads cleanly with no errors and report the modified file paths.
```

## References & Further Reading

For the complete 15-paper comparison and phased architecture guide, see [agent-context-compaction-landscape.md](agent-context-compaction-landscape.md). Key papers that shaped this plugin:

- **SelfCompact** — *Self-Compacting Language Model Agents* (`arXiv:2606.23525`, NeurIPS 2026)
- **Focus** — *Active Context Compression: Autonomous Memory Management in LLM Agents* (`arXiv:2601.07190`)
- **CAT / SWE-Compressor** — *Context as a Tool: Context Management for Long-Horizon SWE-Agents* (`arXiv:2512.22087`)
- **AgentFold** — *AgentFold: Long-Horizon Web Agents with Proactive Context Management* (`arXiv:2510.24699`)
- **OpenHands Condensation** — All-Hands AI (2025)
- **CompactionRL** — *Reinforcement Learning with Context Compaction for Long-Horizon Agents* (`arXiv:2607.05378`)
- **ACM** — *Agentic Context Management for Long Horizon Tasks* (`arXiv:2607.23809`)
- **CompAct-Bench** — *Evaluating Working Context Compression for Long-Horizon Agents* (`arXiv:2611.25673`)

## Upgrade Notes

Legacy L2 ten-step milestones (`milestoneSteps`), price-cliff warnings (`priceCliff`), and idle cold-cache advisories (`idleColdCacheMinutes`) have been removed:

- Existing configs containing `milestoneSteps` or `idleColdCacheMinutes` still load cleanly, but those fields are ignored.
- Setting `milestoneSteps: 0` does **not** migrate to disabling the new step-based L2 checks and pressure warnings.
- Real tiered pricing and optional `breakevenTurns` in active non-L3, non-forced `context_status` queries remain intact.

## License

MIT
