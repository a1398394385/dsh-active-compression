# dsh-active-compression

![dsh-active-compression](assets/banner.png)

![600K 双基准实测对照：MC-Clone v4.2 Track S 与 Backend-Marathon-V2](assets/benchmarks-600k.png)

[English](README.en.md) | 中文

[简介](#我们做了什么) · [设计理念](#我们的设计理念) · [Benchmark](#实测表现benchmark) · [论文参考来源](#参考论文与延伸阅读) · [安装方式](#安装方式)

**让长程智能体自己决定“何时压缩、保留什么、折叠什么”——面向 DSH（DeepSeek Harness）的模型驱动上下文主动压缩插件。**

https://github.com/user-attachments/assets/b121cb75-1f31-44b8-a7a1-663dd220fe6e

## 我们做了什么

在动辄几十到上百轮工具调用的长程任务里，传统脚手架通常只做一件事：等上下文撞到固定上限（比如 80%），再把旧历史一刀切压成一段摘要。

`dsh-active-compression` 把这件事反了过来，把压缩变成模型自己可调用的**主动能力**：

- **前缀保护区（左侧冻结）**：系统提示、工具定义以及此前已确认的前缀保持**逐字节不变**，后续请求持续命中 KV 缓存。
- **自由挑块、逐字保留**：可压缩的历史消息按块编号（`b1, b2, ...`）呈现在清单中，模型可以按语义价值**非连续地自由挑选**需要逐字保留的关键块（例如精确报错、未完修改或关键约束）。
- **尾部保护区（右侧保护）**：最近若干轮对话、近期 Token 与最近的用户真实输入自动豁免，不进入压缩清单，确保当下工作现场不被打断。
- **其余历史折叠为紧凑摘要**：未被选中的冗长探索过程合并为一份结构化摘要，落在最早被移除节点的位置，释放大部分上下文窗口。

## 我们的设计理念

在大模型上下文容量有限的前提下，市面上绝大多数上下文压缩方案，本质上都是围绕**成本与 KV Cache 复用率**做出的妥协——用固定阈值、机械规则或算法卡片，替模型决定哪些历史该留、哪些该裁。

坦白说，**我们现在的实现，很大一部分同样是在向成本妥协**（如果完全不考虑成本，最理想的做法甚至是让模型自己每一步都整理一次上下文）。我们真正想坚持的，只有一件事：

**尽量把上下文去留的决定权交还给模型——人类少插手，也不去规训它。**

毕竟，人类作为碳基小模型，没法去揣测上千亿参数的硅基大模型此刻到底需要记住什么。我们做的只是把历史整理成可筛选的块、给出清晰的资源读数和最后的安全兜底，剩下的判断交给模型自己。

## 为什么这么做：来自学术界的构想

在软件工程（SWE）、深度研究（Deep Research）等长程智能体任务中，单次会话的交互文本常跨越数十万至数百万 Token。不压缩或仅靠固定阈值压缩，会同时带来两类问题：

1. **上下文腐烂（Context Rot）与二次方开销**：过时、冗余或走过弯路的中间轨迹会持续污染注意力并拉高推理成本（例如 OpenHands 实测无压缩时第 100 轮平均延迟升至 16 秒）。
2. **固定阈值与语义边界错位**：被动阈值既可能在多步推导或排错中途“腰斩”活跃推理，也会在子任务早已收敛后迟迟不触发，白白为失效历史反复支付 Prefill 算力。

围绕 **“何时压缩、压缩什么、压缩后如何稳定续跑”**，2025–2026 年的学术界与工业界已经演化出四条清晰路线（完整 15 篇论文对比与工程拆解见 [长程智能体上下文压缩论文图谱](agent-context-compaction-landscape.md)）：

| 路线 | 代表研究 | 核心构想 |
|---|---|---|
| **免训练推理时脚手架** | SelfCompact、Focus、ACON、OpenHands Condensation | 不改模型权重，依靠准则门控、显式压缩工具、目标感知摘要与 KV 缓存友好的追加式提示，在推理时完成闭环。 |
| **结构化工作区与 SFT 微调** | AgentFold、CAT / SWE-Compressor、ReSum | 把上下文显式划分为锚点、长期记忆与近期窗口，或通过轨迹重构微调模型掌握多尺度折叠。 |
| **端到端强化学习与外存** | Context-Folding (FoldGRPO)、CompactionRL、SUPO、RECAP、ACM | 用 RL 联合优化执行与摘要、引入分支隔离回滚 KV 缓存，或配合外部存储实现按 ID 无损召回。 |
| **服务层优化与基准评测** | InftyThink、Parallel Context Compaction、CompAct-Bench | 通过分块并行摘要压低尾延迟，并用“断点续跑通过率”而非文本相似度评估摘要真实质量。 |

## 我们的设计思路与具体落地

`dsh-active-compression` 选择先落脚在**路线一（免训练、推理时、模型驱动）**：不改动任何模型权重、不引入外部数据库依赖，让现有 DSH 会话开箱即用，同时把结构化工作区与可观测性吸收进插件设计里。

下面是我们参考的核心论文与对应的产品化落地：

| 设计决策 | 参考来源 | 我们在插件中的做法 |
|---|---|---|
| **由模型在语义边界自主决定时机** | SelfCompact、Focus | 在系统提示中常驻 `CLOSED`（当前子步骤已闭环）与 `SAFE`（保留必要现场）准则，配合 `context_status` 与 `compress_context` 两个工具，将 L1（25%）到 L2（50%）的整个区间交给模型自愿决策。 |
| **追加式提示 + 前缀稳定摘要** | SelfCompact | 压力提示以普通消息追加在当前步之后；普通压缩只用摘要替换最早被移除的节点，摘要之前的所有内容（冻结前缀与更早摘要）保持逐字节一致，最大化 KV 缓存复用。 |
| **块级自由筛选，需要原话的块不丢** | CAT / SWE-Compressor、AgentFold | 将历史拆解为带单调编号 `bN` 的块清单（展示大小、年龄与意图）；模型通过 `keep` 自由挑出仍需逐字保留的非连续块，其余折叠，既避免信息一刀切丢失，也防止保留块失控膨胀。 |
| **固定三段式目标感知摘要** | CAT、OpenHands Condensation | 约束摘要必须覆盖**已确认结论、工作区状态、剩余动作**三部分，确保压缩之后模型能无缝接着干活，而不是失去上下文方向。 |
| **保护近期工作现场** | CAT、CompactionRL | 自动划出尾部保护区（覆盖最近轮数、近期 Token 下限与最近真实用户输入），不让压缩打断正在进行的工具链与对话节奏。 |
| **温和提示不够，必须分级加压与兜底** | Focus | Focus 的实证表明仅靠温和提示模型会“偷懒”不压缩。我们设计了四层机制：**中性资源读数**（相对上次变化达有效 L3 的 5% 时输出 `[context: used/budget]`）、**系统提示自主管理**、**L2 按步纠偏与高风险预警**（前/中/后段 8/5/3 步检查、新增 10% 可压缩量提前提醒、5% 余量或 3 步趋势高风险预警）、**L3 最后通牒与强制压缩轮**，并在极端连续失败或窗口溢出时自动切回 DSH 原生压缩兜底。 |
| **压缩收益与代价必须可观测** | CompAct-Bench、ACM | 提供 **设置 → ACC 压缩** 面板，支持一键接管 / 恢复各 Preset，并基于真实会话日志汇总净释放 Token、避免重送 Token、前缀缓存命中率与折叠后重读（页错误）等指标。 |

### 当前边界与演进方向

为了保持插件轻量、稳定，我们在当前版本（`v0.4.0`）有意把以下方向留在包外，作为后续演进空间：

- **仅覆盖主会话**：子代理会话本身已具备天然的分支隔离能力，不接入 ACC，交由宿主原有机制管理。
- **暂不支持 PTC 模式**：使用 `@deepseek-ai/dsh-tool-registry-ptc`（Programmatic Tool Calling，顶层仅暴露 `run_code`）的 Preset 暂不支持 ACC 接管；设置面板会将其标记为不支持并阻止切换，运行期遇到 PTC 会话自动保持 DSH 原生压缩。
- **不做权重微调与外部无损召回**：ACON 式的离线摘要指南优化、ACM 式的外部存储与 `query_memory` 召回，以及 CompAct-Bench 式的 25% / 50% / 75% 断点续跑回归评测，均列为后续探索方向。

## 实测表现（Benchmark）

全部评测均使用 `magpie / group/deepseek-flash`（`1M` 上下文），按 DeepSeek Flash 高峰价折算（未命中 ¥2/M、缓存读 ¥0.04/M、输出 ¥8/M）：

| 评测报告 | 场景 | 关键结论 |
|---|---|---|
| [MC-Clone v4.2 Track S（550K/600K）](benchmarks/mc-clone-track-s/REPORT.md) | 73 项 WebGL2 体素引擎（宽松窗口） | 标准 + ACC 较 PTC **快 19.5%、省 18.2%、减面 56.0% vs 23.3%**，默认入口实体完整 |
| [MC-Clone v4.2 Track S（300K 高压）](benchmarks/mc-clone-track-s-300k/REPORT.md) | 73 项 WebGL2 体素引擎（300K 高压） | ACC 自主压缩释放效率为原生 **>3.5×**（省 9.7%）；硬压低水位令两组画质均退化 |
| [Backend-Marathon-V2（全套 15 题）](benchmarks/backend-marathon-v2/REPORT.md) | 跨语言后端修复 · 287 项官方隐藏裁判 | **ACC 拿下 `95/120`（段位 S，追平正式榜第 3 名）**，较原生标准 +15 分 / -21.4% 成本；`K1` 单次释放 **`536.2K`**（原生 `84K–113K`） |

### Backend-Marathon-V2（全套 15 题 · `1M / 384K / high`）

| 指标 | 正式榜 DeepSeek Flash | 原生标准版 | 原版 PTC | 标准 + ACC |
|---|---:|---:|---:|---:|
| 总分 / 段位 | `63/120` · B | `80/120` · A | `93/120` · S | **`95/120` · S** |
| 通过题数 | `12/15` | `13/15` | `14/15` | **`14/15`** |
| 累计耗时 | — | `313.1 min` | **`254.0 min`** | `259.8 min` |
| 峰价成本 | — | `¥33.88` | `¥29.59` | **`¥26.63`** |
| 压缩释放量 | — | `105.9K` / `112.8K` | `83.9K` / `86.2K` | **`536.2K`（`4.9×–6.3×`）** |

> 归因边界：全套 15 题中仅 `K1`（三组）与 `K2`（PTC）触发压缩，`95` vs `93` 含单次采样波动；无争议的机制优势为 `536.2K` vs `84K–113K` 的单次压缩释放效率。完整明细见 [REPORT.md](benchmarks/backend-marathon-v2/REPORT.md)。

### MC-Clone v4.2 Track S（550K/600K）

完整报告与真机源码审计见 [benchmarks/mc-clone-track-s/REPORT.md](benchmarks/mc-clone-track-s/REPORT.md)。

| 指标 | 标准模式（原生 · R1） | PTC 模式（原生 · R2） | 标准模式 + ACC（R2） |
|---|---:|---:|---:|
| 请求头参数 | 默认档位 / 800K 线 | `high` / `maxTokens: 384K` | `high` / `maxTokens: 384K` |
| 档案 / 独立 CI | 73/73 · **260/261 失败** | 73/73 · 245/245 通过 | 73/73 · **250/250 通过** |
| 开发墙钟耗时 | `~197 min` | `160.4 min` | **`129.2 min`（较 PTC -19.5%）** |
| 单步输入 P50 | `410.8K` | `311.1K` | **`282.3K`** |
| 未缓存 / 输出 | `2.35M / 1.25M` | `1.92M / 1.25M` | **`0.77M / 1.07M`** |
| 峰价折算费用 | `¥25.04` | `¥19.71` | **`¥16.13`（较 PTC -18.2%）** |
| 压缩次数与水位 | 2 次被动（`800K→212K+`） | 3 次被动（`550K→136K+`） | **2 次自主**（`545K→61K`、`623K→78K`） |
| GPU 真减面 / Worker | — | `23.33%` / `1.82×`（6 核） | **`56.02%` / `2.46×–2.97×`（8 核）** |
| 真机默认入口 `/` | 完整世界（紫/暗红地表，CI 1 项超时） | 仅 `3×3` 调试小平台，地形绕序反转镂空 | **完整流式世界、无镂空**（默认 `fly: false`、鼠标反转） |

> 注：标准模式为 Round 1（未显式传 `reasoningEffort`，按 800K 触发）；PTC 与标准 + ACC 为 Round 2（显式 `high` + `maxTokens: 384000`，按 550K 触发）。三组完整干净产出可直接浏览：[standard-r1](benchmarks/mc-clone-track-s/outputs/standard-r1/) · [ptc-r2](benchmarks/mc-clone-track-s/outputs/ptc-r2/) · [standard-acc-r2](benchmarks/mc-clone-track-s/outputs/standard-acc-r2/)；已知缺陷已逐项声明于 [REPORT.md](benchmarks/mc-clone-track-s/REPORT.md)。

![三组实机总览：左标准 R1 紫红地表 vs 中 PTC R2 出生岛 vs 右 ACC R2 森林山坡](benchmarks/mc-clone-track-s/assets/compare-3way.png)

## 安装方式

> 适用环境：DSH `>=0.3.0-rc.2 <0.4.0`（暂不支持 PTC 模式 Preset）

### 方式一：从 npm 安装（推荐）

```sh
dsh plugin add dsh-active-compression
```

### 方式二：通过 GitHub 仓库地址安装

```text
https://github.com/a1398394385/dsh-active-compression
```

将插件安装并挂载到你的 DSH Profile 根目录后，打开 **设置 → ACC 压缩**，即可按 Preset 一键切换 **交给 ACC**（或随时 **恢复原生**），并按需调整档位与预算参数。

### 方式三：直接交给 AI 帮你安装

把下面这段提示词直接发给你的 AI 编程助手（如 DSH、Claude Code、Cursor 等），让它自动完成拉取、构建、挂载与校验：

```text
请帮我在当前的 DSH（DeepSeek Harness）环境中安装并启用 dsh-active-compression 插件：

1. 从 GitHub 仓库获取插件：[https://github.com/a1398394385/dsh-active-compression](https://github.com/a1398394385/dsh-active-compression)
2. 检查当前 DSH 版本是否满足 >=0.3.0-rc.2 <0.4.0，按项目配置安装依赖并在需要时执行构建（pnpm install && pnpm run build）。
3. 将 dsh-active-compression 挂载到我的 DSH Profile 根目录，同时保留 @deepseek-ai/dsh-compaction-basic 作为原生兜底引擎。
4. 告诉我如何在「设置 → ACC 压缩」中将目标 Preset 切换为 ACC 接管（或在征得我确认后，直接将目标 Preset 的 compaction-basic 设为 auto: false 并禁用 dsh-command-compact）。
5. 验证插件能够正常加载、无报错，并汇总改动的文件路径。
```

## 参考论文与延伸阅读

完整的 15 篇论文全景对比与分阶段架构分析请参阅：[agent-context-compaction-landscape.md](agent-context-compaction-landscape.md)。本插件核心参考了以下研究：

- **SelfCompact** — *Self-Compacting Language Model Agents* (`arXiv:2606.23525`, NeurIPS 2026)
- **Focus** — *Active Context Compression: Autonomous Memory Management in LLM Agents* (`arXiv:2601.07190`)
- **CAT / SWE-Compressor** — *Context as a Tool: Context Management for Long-Horizon SWE-Agents* (`arXiv:2512.22087`)
- **AgentFold** — *AgentFold: Long-Horizon Web Agents with Proactive Context Management* (`arXiv:2510.24699`)
- **OpenHands Condensation** — All-Hands AI (2025)
- **CompactionRL** — *Reinforcement Learning with Context Compaction for Long-Horizon Agents* (`arXiv:2607.05378`)
- **ACM** — *Agentic Context Management for Long Horizon Tasks* (`arXiv:2607.23809`)
- **CompAct-Bench** — *Evaluating Working Context Compression for Long-Horizon Agents* (`arXiv:2611.25673`)

## 升级说明

已移除旧版 L2 均分十档（`milestoneSteps`）、价格阶梯预警（`priceCliff`）以及闲置冷缓存提醒（`idleColdCacheMinutes`）：

- 旧配置文件中若仍包含 `milestoneSteps` 或 `idleColdCacheMinutes`，插件仍可正常加载，但这两个字段不再生效。
- 原 `milestoneSteps: 0` 的静默设置不会迁移为关闭新的 L2 按步纠偏与高风险预警。
- 真实分档计费与主动 `context_status` 中的常规回本步数（仅非 L3、非强制查询）继续保留。

## License

MIT
