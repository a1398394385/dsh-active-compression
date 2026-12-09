---
description: "面向维护者的模型驱动上下文压缩：分级提示、块级清单、字节稳定的摘要前缀、Preset 接管与日志统计。"
kind: "package-reference"
---

# dsh-active-compression

![dsh-active-compression](assets/banner.png)

[English](README.en.md) | 中文

## 概述

`active-compression` 让模型把自己已经收敛的历史折叠成一份摘要。两个工具公开可压缩块的清单；一次调用原样保留选中的块，并用摘要替换最早被移除的节点，因此它之前的每个字节都保持可缓存。提示从 L2 开始，升级为 L3 通牒，再进入只有压缩能运行的强制轮。设置页可以接管各 Preset 的内置压缩，并汇总每次压缩的指标。本插件是实验性的，只覆盖主会话，且必须与 `auto: false` 的 `compaction-basic` 并列。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [设计依据](#design-basis)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

把插件装在 profile 根上，再在**设置 → ACC 压缩**里把某个 Preset 切到它。开关会改写 profile 补丁：该 Preset 的 `@deepseek-ai/dsh-compaction-basic` 设为 `auto: false`，`@deepseek-ai/dsh-command-compact` 被禁用，`/compact` 随之消失。**恢复原生**把 Preset 还原到继承配置。没有设置服务的部署可以手工改这两个字段。

### 接管范围

插件在每个 profile 里都会加载，但只服务同时满足三个条件的会话：会话不是子代理；它所属作用域提供 `auto: false` 的 `BasicCompactionEngine`；它的 agent 看不到 `compact` 命令。其余会话交回自身组合提供的压缩，既没有 ACC 的系统提示段，也没有提示和工具。设置页列出它能够修改的两个条件：Preset 的 compaction-basic 行上的 `auto: on|off`，以及命令行上的 `/compact hidden|enabled`。

### 模型要做什么

1. 符合条件的会话在系统提示里常驻一段上下文预算规则：CLOSED 与 SAFE 检查、摘要契约，以及 L3 或强制轮优先于自愿工作的规则。插件在每一步之前测量请求总量。
2. 总量高于 L1 后，模型可以调用 `context_status` 取清单，再调用 `compress_context`，传入要逐字保留的 `bN` 编号与覆盖其余全部块的摘要。不高于 L2 时没有任何提示要求压缩；边界由常驻规则给出。
3. 一次调用提交一个批次：`acc/compress` 记录、摘要、每个被移除区间一条空 `developer` 消息、调用方保留的每个被压工具对一条单行残桩结果，以及保留的 assistant 消息内 reasoning 或 text 块的删除。批次整组预先校验；被拒绝的批次不改变任何内容、不消费清单，并返回稳定的错误码，例如 `ACC_INVALID_KEEP`、`ACC_OVER_TARGET` 或 `ACC_SUMMARY_OVER_BUDGET`。

### 档位与升级

| 总量 | 行为 |
|---|---|
| 不高于 L1 | 不注入提示。两个工具以 `ACC_CONTEXT_TOO_SMALL` 拒绝。 |
| 高于 L1、不高于 L2 | 不注入提示。工具可用，常驻系统提示要求模型在下一个收敛边界自愿压缩。 |
| 高于 L2 | L2 与 L3 之间每越过一条子线注入一次里程碑提示；默认 10 条。一步跨过多条时只报告最高的一条，不补发。 |
| 高于 L3 | 注入一次通牒提示并带上清单。某个 step 结束时仍高于 L3 且没有成功压缩，下一个 step 被强制。 |
| 强制 step | 每个请求重复强制指令，清单随提示送达，只有 `compress_context` 能运行；守卫在审批之后生效。本次压缩是强压缩。 |
| 连续三个强制 step 没有成功 | 进入原生兜底：ACC 提示停止，每个 pre-step 调用 `compactIfNeeded('pressure')`，直到它真的压缩。一次成功会清空计数并把会话交回 ACC。 |
| 原生兜底连续报错三次 | 两个工具对该会话停用，并写入宿主日志。 |
| 高于压缩区限额且总量高于 L1 | 下一次压缩是强压缩：冻结前缀与所有更早的摘要一并折叠成一份新摘要。 |
| 提供方报告上下文窗口溢出 | 下一个 pre-step 进入原生兜底，不再注入强制清单。 |

一次压缩至少折叠 `minCompress` 个 token 才算成功，折叠量包含被压缩的块与强压缩替换掉的摘要。更小的压缩仍会提交；在 L2 返回警告，但不会重置升级状态。

### 降级

持久日志在一个压缩批次中间结束时，会话进入降级：两个工具消失，提示停止，宿主日志报告不完整的写入组。仍然到达运行时的调用以 `ACC_DEGRADED` 失败。降级的会话绝不会把已压缩的历史当作仍然存在来提供服务。

### 配置

每个 token 类字段单独带单位：`%` 按模型上下文窗口占比，`K` 按千 token。下表的默认值属于随包发布的百分比一组；窗口未知时，`%` 字段退回括号里的固定值。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `thinkingMode` | `'independent'` | `'with-tools'` 让带工具调用的消息的 reasoning 块等到同一消息的工具对一起折叠时才进清单。 |
| `l1`、`l2`、`l3` | `25`、`50`、`80`（`%`） | 激活线、加压线与通牒线。输入允许乱序：L3 最多按当前窗口的 80% 计算，L2 再夹到 L3，L1 夹到 L2。窗口未知时固定回退为 200K、400K、600K。 |
| `target`（+ `targetUnit`） | `10`（`%`，100K） | 一次压缩可原样保留的块上限。 |
| `minCompress`（+ `minCompressUnit`） | `15`（`%`，150K） | 一次压缩至少折叠多少 token 才算成功。 |
| `summaryBudgetMax`（+ `summaryBudgetMaxUnit`） | `1`（`%`，8K） | 摘要预算的硬上限。 |
| `summaryDivisor` | `3` | 用折叠量加被替换摘要除以它，得到摘要预算。 |
| `tailTurns` | `4` | 尾部保护区始终保留的最近轮数。 |
| `tailTokens`（+ `tailTokensUnit`） | `1`（`%`，10K） | 尾部保护区始终保留的最近 token 下限。 |
| `tailUserMessages` | `20` | 尾部额外保留的最近真实用户输入条数。 |
| `milestoneSteps` | `10` | L2 到 L3 之间均分的提示条数；`0` 让这一段静默。 |
| `zoneLimitRatio`（+ `zoneLimitUnit`） | `35`（`%`） | 压缩区的上限。窗口未知时不设限。 |

配套的单位字段是 `l1Unit`、`l2Unit`、`l3Unit`、`targetUnit`、`minCompressUnit`、`summaryBudgetMaxUnit`、`tailTokensUnit` 与 `zoneLimitUnit`。生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-active-compression)是全部可接受字段的详尽来源。

### 设置页

**设置 → ACC 压缩**包含三张卡片。

- **压缩参数**：本插件在 profile 条目里的档位、预算、尾部与守卫字段（表单不暴露 `summaryDivisor`），按「计量与作用域」「压缩预算」「尾部保护区」「强制与守卫」分组。每个 token 行都能在 `%` 与 `K` 之间切换；被覆盖的行带标记，可恢复继承值。一次保存把暂存的修改作为一次变更写入。没有设置服务的部署把这张卡片显示为不可用。
- **Preset 内置压缩与 /compact**：每个可编辑的 Agent Preset 一行，带 `auto: 开|关` 与 `/compact 已隐藏|已开启` 标签，以及**交给 ACC** 或**恢复原生**按钮；**全部接管**与**全部恢复**对每个可编辑 Preset 施加同样的修改。没有 `configEditor` 时卡片只读。
- **压缩统计**：按时间范围筛选的汇总与历史明细，历史明细另可按模型筛选，见下一节。

### 压缩统计

统计卡汇总所选时间范围内的 `acc/compress` 记录：压缩次数、净释放 token、避免重送 token（净释放量 × 该次压缩之后的请求数）、平均摘要 token、压缩额外输入（两次工具请求的未缓存输入加缓存读与缓存写），以及后续请求均值。历史明细逐条给出方式、强制与尾部追加标签、折叠与保留块数、压缩前 → 压缩后、摘要与状态面板大小、提示条数、前缀命中率、页错误，以及额外输入、输出、缓存读与缓存写。所有数字都来自会话日志里的 `assistant/message` 用量与 `acc/compress` 记录；DSH 不记录金额，所以没有成本列。

### 对话里的呈现

`context_status` 显示为一行可展开的工具行，摘要给出活跃块数与上下文占用；展开后是完整面板。`compress_context` 显示为居中的阶段行，给出折叠块数与释放的 token；模型写过摘要时，这一行可展开为摘要正文。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本节解释块模型、计量账本与写入计划；可观察的行为见[使用本包](#use-this-package)。设计走的是论文调研里的推理时、模型驱动路线：不改权重，由模型在语义边界上决定，宿主依靠追加式提示与原生兜底。

### 块模型

每个派生出消息的 surface 节点贡献若干块：`user` 或 `tool` 节点各一块，`assistant` 消息至多两块（`reasoning`、`text`）。一对工具调用与结果是一块，以结果节点为键。surface 的配对账本与没有加载本插件的读者看到的是事件而不是消息投影，所以被压的工具对绝不会只失去调用：调用方消息还保留别的块时，结果换成一行残桩，调用留下；别的都不保留时，调用方与它的全部结果一起离开。块带有短号 `bN`，短号单调递增、永不复用，并通过重放日志得到，所以没有隐藏状态需要跨重启保存。清单按块大小排序，并把自己的渲染量限制在 8,000 token 以内；超出上限的较小块本轮豁免，下一轮重新进入。尾部保护区覆盖当前轮次，再按整轮向前扩展到 `tailTurns` 或 `tailTokens`，先触发者生效；此外还纳入最近 `tailUserMessages` 条真实用户输入。直到最后一个摘要为止的所有内容都是冻结的：普通压缩既不选中它也不再改变它，这正是请求前缀逐字节一致的原因。

### 计量账本

总量为 `anchor.promptTokens + (local − localAtAnchor)`，其中锚点取最近一条 assistant 消息由提供方实报的 prompt 用量，`local` 是 `deriveMessages()` 加上请求工具 schema 的启发式计价。锚点缺失、模型更换，或锚点已不在日志中时，退回本地估算。

### 写入计划

一次压缩从写入之前的视图计算出一个批次。批次以 `acc/compress` 记录开头，随后是摘要、每个连续被移除区间一条空 `developer` 消息（`source.kind: 'acc-void'`，不派生模型消息），再是调用方保留的每个被压工具对一条残桩结果。整节点移除变成连续区间；摘要替换第一个被移除的节点，没有整节点被移除时追加在末尾。保留下来的 assistant 消息保持消息身份，只通过 `acc/compress` 消息投影失去被折叠的 `reasoning` 与 `text` 块；残桩结果是一次普通的单节点 `tool/result` 替换，只改内容。强压缩把冻结前缀与所有更早的摘要并入折叠，在最老的被移除节点处写入摘要，并记录被替换的摘要。记录里存有方式、深度、强制标记、尾部追加标记、被替换摘要、token 总量、提示条数与状态面板大小。

### 源码结构

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：接管判定、工具注册、强制轮守卫、提示、后备、降级 |
| [`src/tools.ts`](src/tools.ts) | `context_status` 与 `compress_context` 的工具定义 |
| [`src/runtime.ts`](src/runtime.ts) | 会话运行态、清单、压缩校验、提示决策、轮次结算 |
| [`src/surface-writes.ts`](src/surface-writes.ts) | 摘要宿主、置空区间、强压缩重置、原子批次 |
| [`src/projection.ts`](src/projection.ts) | `acc/compress` 事件及其块级消息投影 |
| [`src/rebuild.ts`](src/rebuild.ts) | 从日志重建节点与短号的会话投影 |
| [`src/blocks.ts`](src/blocks.ts) | 块视图、保护区、清单渲染 |
| [`src/measure.ts`](src/measure.ts) | 计量账本与模型路由 |
| [`src/plan.ts`](src/plan.ts) | 纯函数：档位、里程碑、轮次计划、预算与单位 |
| [`src/hint.ts`](src/hint.ts) | 模型可见的提示文本 |
| [`src/prompt.ts`](src/prompt.ts) | 常驻的上下文预算系统提示段 |
| [`src/config.ts`](src/config.ts) | 部署配置与单位换算 |
| [`src/error.ts`](src/error.ts) | `AccCompactionError` 及其错误码 |
| [`src/preset-toggle.ts`](src/preset-toggle.ts) | 通过 `configEditor` 接管 Preset |
| [`src/stats.ts`](src/stats.ts) | 从日志汇总压缩指标 |
| [`src/summary.ts`](src/summary.ts) | Host 与浏览器共用的统计聚合 |
| [`src/remote.ts`](src/remote.ts) | 设置页使用的 Typert Remote |
| [`src/types.ts`](src/types.ts) | Host 与浏览器共享的控制与统计类型 |
| [`src/client/`](src/client) | 设置分区、配置表单、工具卡片、语言包 |

</details>

-----

<a id="design-basis"></a>
## 设计依据

本包走的是[论文调研](agent-context-compaction-landscape.md)里与训练、服务侧方案相对的推理时、模型驱动路线：不改权重、不引入外部存储、每次压缩只写一份新摘要。

| 决策 | 依据 | 本包如何落实 |
|---|---|---|
| 由模型选择时机 | SelfCompact；Focus | 常驻的 CLOSED/SAFE 规则加两个工具；宿主只在 L3 之后强制介入，把整个 L1..L2 区间留给模型自己行动。 |
| 探针追加、摘要位置固定 | SelfCompact | 提示跟在 step 的真实输入之后；摘要只替换最早被移除的节点，冻结前缀保持逐字节不变，后续请求继续命中缓存。 |
| 该逐字保留的块不动 | CAT / SWE-Compressor；AgentFold | 清单给出块的编号、大小、年龄与意图；`keep` 持有这些编号，`target` 限制它们的 token。 |
| 保留目标、进度与后续动作 | CAT；OpenHands Condensation | 摘要契约固定三段：已确认结论、工作区状态、剩余动作。 |
| 保护最近窗口 | CAT；CompactionRL | 轮数下限、token 下限与最近的用户输入都不进清单。 |
| 温和提示不够 | Focus | 里程碑、通牒与带守卫的强制轮；反复失败后由原生兜底保证会话继续。 |
| 丢失有可测的代价 | CompAct-Bench；ACM | 净释放、避免重送、前缀命中率与页错误都来自日志；本包不提供外部存储或召回工具。 |

有意留在包外：ACON 对摘要指南的离线优化、AgentFold 与 CAT 的权重训练、Context-Folding 的分支隔离、Parallel Context Compaction 的服务侧拆分，以及 ACM 的无损召回。子代理会话从不进入 ACC 面，所以分支隔离仍由宿主负责。调研里的后续阶段对应[已知限制](#known-limitations-and-deferred-work)中的延期项；今天已经落地的观测能力是统计页。

-----

<a id="further-exploration"></a>
## 进一步探索

包级契约不够用时，阅读这些页面。

- [压缩接缝](../../compaction/compaction/README.zh.md) — 后备调用的 `CompactionEngine` 服务。
- [compaction-basic](../../compaction/compaction-basic/README.zh.md) — 本插件必须与之并列组合的引擎，也是后备压缩的归属者。
- [token-meter](../../llm/token-meter/README.zh.md) — 计量账本借用的启发式计价。
- [添加一个包](../../../docs/cookbook/adding-a-package.zh.md) — 本 README 遵循的模型体验与目录规则。
- [长程智能体上下文压缩论文图谱](agent-context-compaction-landscape.md) — 设计依据背后的论文调研。

-----

<a id="model-experience"></a>
## 模型体验

### 上下文预算系统提示

#### 模型看到什么

每个符合条件的会话都会在系统提示的 8900 位置追加这一段。不符合条件的会话拿到空串，因此这一段不贡献任何文本。

##### `acc:context-budget` 段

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

#### Token 影响

符合条件会话的每个请求都有一笔固定开销，按启发式估算约 780 token；其他会话为零。

#### KV 缓存影响

前缀稳定：文本只取决于是否具备条件。切换 Preset 或可见命令范围变化会整段出现或消失，并使系统提示之后的缓存复用失效。

### 注入的提示

#### 模型看到什么

高于 L2 后，越过新子线的 step 会在输入之后追加一条 `user` 消息：状态行，例如 `[compress-hint] tier=L2 compress=normal zone=0 tokens active=310000 tokens projected=285000 tokens activeBlocks=12 milestone=3/10`，当前档位的指令，以及指向 `context_status` 的指针。通牒或强制轮再加一条 `[context-status]` 消息，携带当轮清单。高于 L3 时指令变成最后通牒；强制轮在每个请求里重复强制指令、报告 `compress=strong` 并携带清单。不高于 L2 时不注入任何内容，包括 L1 与 L2 之间的整个区间。

#### Token 影响

每条提示几百个 token。里程碑每条子线一次，通牒一次，强制轮在每个请求两条，直到一次压缩成功。

#### KV 缓存影响

提示追加在所在 step 的真实输入之后，并作为普通的 `user` 消息保留，后续步骤跟上后进入稳定前缀。注入与否只取决于持久日志与提供方实报的用量，所以重放会话注入相同的提示。强制轮每个请求把前缀延长两条消息；它们之前的内容不变。

### 工具 schema

#### 模型看到什么

生成的 [`context_status` 与 `compress_context` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-active-compression)公开一个无参调用，以及一个带 `keep`（当前清单里的 `bN` 编号数组）与 `summary`（字符串）的调用。两个工具只对符合条件的主会话可见；降级或停用的会话失去两者。

#### Token 影响

在两个定义可见的每个请求上，它们是一笔固定开销。`compress_context` 把自己的 `summary` 实参留在工具调用块里，在后续压缩折叠它之前一直占着上下文。

#### KV 缓存影响

两个定义及其可见性不变时前缀稳定。会话降级或停用后两个定义消失，工具区之后的缓存复用失效。

### 压缩摘要

#### 模型看到什么

一次压缩之后，被折叠的块从请求中消失，一条包裹在 `<acc-summary depth="N" method="normal|strong" blocks="K" tokens="T">` 里的 `user` 消息站在最早被移除节点原来的位置，说明这是一个自动检查点，工作从它之后的消息继续。保留的块逐字留在原位，消息身份不变；被保留的 assistant 消息只失去被折叠的块。调用方留下时，被压的工具对保留调用，它的结果读作 `[Tool result folded into the compression summary. Call the tool again if you need its output.]`。

#### Token 影响

被折叠的 token 换成一份摘要，预算为（折叠 token + 被替换的旧摘要）/ `summaryDivisor`，上限是 `summaryBudgetMax`。普通压缩里，摘要之前的所有内容（包括更早的摘要与更早保留的块）保持逐字节不变。

#### KV 缓存影响

工具、system 以及直到上一份摘要为止的全部内容，在之后的普通压缩前后渲染字节完全一致；只有摘要之后的活跃区会变化。强压缩改写冻结前缀，因此从第一份摘要起的缓存复用失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了本包尚不支持的内容。它们是当前的约束，不是任务清单。

- **实验性** — 没有任何随包发布的 Preset 默认启用 ACC；部署要通过设置开关或等价的 profile 修改来接管 Preset。
- **只覆盖主会话** — 子代理会话既收不到提示也得不到工具，长时间的子代理运行只能依赖它自己的组合提供什么。
- **强制轮是强压缩** — 强制压缩会把整个压缩区重建成一份摘要；模型没写进这份摘要的内容就丢了。
- **折叠内容无法召回** — 本包不保留外部存储，也不提供查询工具；统计里的页错误只能衡量折叠后的重读。
- **原生兜底由 step 前驱动** — fallback 期间每个 pre-step 调用 `compactIfNeeded('pressure')`；是否真正压缩由 `compaction-basic` 自己的阈值决定，返回 null 时继续保持在 fallback。
- **降级只报告到宿主日志** — 失去工具的会话没有面向用户的通知。
- **客户端呈现未验证** — 客户端是否把空的 `developer` 节点画成空行尚未检查。
- **`thinkingMode: 'with-tools'` 只是最小实现** — 它只让带工具调用的消息的 reasoning 块不进清单；拒绝部分改写后重放 reasoning 的提供方，仍要靠测试去发现。
- **强制失败计数是易失的** — 重启会重置里程碑、通牒、强制轮与兜底的计数，而摘要区、候选与短号由日志重建。
- **调用方留下时，被压的工具对留下一截残桩** — 调用与一行占位结果留在上下文里，因为会话 surface 不能只移除工具调用而留下没有结果的位置；只有调用方消息别无保留时，工具对才整体离开。
- **没有断点续跑评测** — 统计只是从日志推导的代理指标；本包没有 CompAct-Bench 式的套件，在压缩后的 25%、50%、75% 进度点续跑真实任务。
- **Preset 接管依赖设置服务** — 没有 `configEditor` 时 Preset 卡片只读，没有 `configForms` 时参数卡片不可用；这些修改只能转入手工编辑 profile 补丁。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

本开发备注是维护者的工作上下文：尚未决定的开放方向。它明确不具有权威性——已交付的行为、限制与已认可的依据位于上文各节、包代码与所链接的 Agent Note。

开放方向：用失败的压缩样本做 ACON 式的摘要指南离线优化；为折叠内容提供 ACM 式的外部存储与召回工具；引入 CompAct-Bench 式的断点续跑回归套件；在会话 surface 中设独立的只追加摘要区，让后来的摘要排在每个保留块之前而无须改动核心的 `SurfaceOp`；与 `compaction-basic` 共用同一个阈值来源；为降级的会话提供面向用户的信号。

</details>
