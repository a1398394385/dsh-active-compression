长程智能体上下文自压缩（Agent Context Compaction）：核心论文图谱与工程落地指南

在构建面向软件工程（SWE）、深度网页研究（Deep Research）或复杂工作流的长程语言模型（LM）智能体时，单次任务往往需要数十至上百轮工具调用，累计交互文本动辄跨越数十万乃至数百万 Token。这不仅引发窗口溢出，更会带来上下文腐烂（Context Rot）——即过时、冗余或错误的中间轨迹锚定后续生成，导致推理准确率随长度增加而急剧退化——同时造成每轮重读上下文的二次方级计算开销与延迟飙升（例如 OpenHands 实测无压缩情况下第 100 轮平均响应延迟升至 16 秒）。

围绕“何时压缩、压缩什么、如何保留可继续执行的状态”这一核心工程命题，学术界与工业界（2025–2026 年）在 SelfCompact 之外已形成了一条清晰的技术演进路线。本文系统梳理与 SelfCompact 高度相关的同类代表性研究，并提炼为可直接指导架构设计与渐进式落地的工程参考文档。

一、 为什么传统“固定阈值压缩”在工程上会失效？

早期生产级脚手架普遍采用启发式/被动式压缩，例如在上下文达到固定预算比例时强制触发摘要（如部分系统采用的 30%、80% 或 90% 上下文阈值，以及 Anthropic 提供的响应式触发与 /compact 手动指令、Cursor 的固定间隔策略）。这类方案在工程实践中存在两类典型缺陷：

1. 打断活跃推理单元，造成不可逆信息丢失：固定时钟与语义边界完全脱节，极易在多步公式推导或事实核验中途触发摘要，抹除模型尚未整合的中间约束或已验证事实，迫使模型重新探索或盲目猜测。
2. 压缩滞后与无效计算：当子问题早已解决、大量历史检索结果已成垃圾信息时，固定阈值尚未触发，模型仍需在后续几十轮中反复为失效 Token 支付 Prefill 算力与注意力污染代价。

要解决上述问题，新一代设计的核心思想是将上下文压缩从“外部被动触发器”升级为“与推理过程对齐的智能体主动能力”。

二、 同类代表性论文全景对比

根据是否改动模型权重、控制机制以及信息是否可回溯，当前主流方法可分为四大工程路线与底层支撑体系：

论文 / 方案	机构与年份	触发与控制机制	权重改动需求	信息保留方式	核心工程亮点
SelfCompact (arXiv: 2606.23525)	JHU & Apple (NeurIPS 2026)	定期追加自检探针 + 4 条件逐字证据准则	免训练（推理时脚手架）	有损（重置为问题与摘要）	同模型自判，追加式探针复用 KV 缓存，成本降 30%–70%
Focus (arXiv: 2601.07190)	独立研究 (2026)	模型主动调用 start_focus 与 complete_focus	免训练（强指令 Prompt）	有损（沉淀至顶部 Knowledge 块）	将原始日志物理剪枝，形成锯齿状可控上下文，Token 降 22.7%
ACON (arXiv: 2510.00615)	KAIST & Microsoft (ICML 2026)	固定条件触发，聚焦优化压缩指令本身	免训练（支持小模型蒸馏）	有损（历史与观测双压缩）	基于失败轨迹对比反馈优化压缩指南，峰值 Token 降 26%–54%
OpenHands Condensation	All-Hands AI (2025)	工程化脚手架事件流摘要	免训练（生产脚手架）	有损（目标感知摘要）	保留目标、进展、待办与报错文件，将成本曲线从二次方转为线性
AgentFold (arXiv: 2510.24699)	阿里巴巴通义实验室 (2025)	每步输出内嵌 JSON 折叠范围与摘要	SFT 有监督微调	有损（单步/多步双尺度折叠）	支持细粒度浓缩与多步深度合并，100 轮交互仅占 7K Token
CAT / SWE-Compressor (arXiv: 2512.22087)	Shukai Liu 等 (2025)	与 bash/edit 平级的可调用上下文工具	SFT（回溯轨迹重构）	有损（三段式工作区）	锚点+长期记忆+近 k 步精确记录，SWE-bench Verified 达 57.6%
ReSum (arXiv: 2509.13313)	阿里巴巴通义实验室 (2025)	周期性/自主摘要重启推理状态	即插即用 / ReSum-GRPO	有损（目标导向摘要）	专用 ReSumTool-30B 摘要质量超 DeepSeek-R1-671B，仅需 1K 样本
Context-Folding (arXiv: 2510.11967)	ByteDance Seed 等 (ICML 2026)	branch 子任务隔离与 return 折叠回主线	RL (FoldGRPO)	有损（仅向主线程返回结论）	退出分支时直接回滚 KV 缓存，32K 预算压出 327K 级长程效果
CompactionRL (arXiv: 2607.05378)	Z.AI / 清华系等 (2026)	剩余预算触及阈值时由同策略模型摘要	RL (PPO + 跨段 GAE)	有损（摘要+最近原样回合）	联合优化执行与摘要，解决跨段信用分配，已用于 GLM-5.2 训练
ACM (arXiv: 2607.23809)	Xiaochuan Li 等 (2026)	模型自主调用内存卸载与回溯工具	后训练（教师轨迹修正）	无损（外部存储 + ID 按需检索）	可通过 query_memory 找回被压缩原文，峰值 Token 降约 20%
RECAP (arXiv: 2611.31258)	EPFL & ETH Zurich (2026)	超预算触发，引入全历史自教师蒸馏	RL (行为失真 KL 信号)	有损（摘要+最近 k 步交互）	用压缩前后动作分布 KL 散度监督摘要质量，1/4 峰值逼近全上下文
Parallel Compaction (arXiv: 2605.23296)	Musa Cim 等 (2026)	达阈值后对历史分块并行执行摘要	免训练（Serving 系统层）	有损（分块摘要）	解决顺序摘要长度随机波动与延迟瓶颈，提升吞吐与可控性

三、 四大技术路线深度拆解

路线一：免训练与脚手架控制（快速验证与冷启动首选）

这一路线的共同特点是不修改任何模型权重，直接通过工具定义 + Prompt 准则 + 上下文拼接协议完成闭环：

⚬ SelfCompact（准则门控自检）：揭示了“仅给工具不给准则，开源模型会乱用或不用”的元认知鸿沟。其工程精髓在于追加式探测（Append-only Probe）：每隔固定步数在不变前缀末尾追加无工具状态的准则自检消息，要求模型逐字引用轨迹原文验证“单元闭合、可无损摘要、有实质进展、未陷入停滞”四项条件；若不触发则弹出该条消息继续运行，从而完整复用已有轨迹的 KV 缓存，避免 O(L^2) 重算。
⚬ Focus（显式生命周期原语）：在代码修复场景中，为 ReAct 循环增加了 start_focus（声明子任务起点）与 complete_focus（总结尝试、收获与结果，追加至顶部持久 Knowledge 块并删除中间原始对话）。其重要工程教训是：被动温柔的提示词会导致模型偷懒不压缩甚至掉点，必须配合强指令约束与超时提醒（如要求每 10–15 次工具调用强制收敛一次），才能在 SWE-bench Lite 样本上实现 22.7% 的净 Token 节省且准确率零损失。
⚬ ACON（压缩指南自动优化与蒸馏）：解决的是“压缩时到底该留什么、丢什么”的提示工程难题。ACON 利用失败案例的对比反馈，使用强推理模型离线迭代优化摘要指南（例如针对 API 环境自动提炼出“记录变量重置要求、分页终止条件、参数校验规则”等领域提醒），还支持将该能力蒸馏到 14B 级别的轻量本地模型专职负责压缩，大幅降低系统总成本。
⚬ OpenHands Condensation（工业界目标感知摘要）：在通用 SWE 脚手架中实践了按目标结构保留信息（用户需求、已完成进度、待办事项、核心代码路径与失败测试），证明了积极修剪能将原本呈二次方膨胀的会话成本拉平为线性增长。

路线二：结构化工作区与 SFT 微调（适合可控度要求高的垂直 Agent）

当业务需要更稳定的格式控制与尺度伸缩时，可通过构建轨迹数据微调模型自身掌握折叠逻辑：

⚬ AgentFold（双尺度回溯折叠）：在每步响应中让模型同步决策是否折叠以及折叠跨度 range: [k, t-1
]。遇到常规探索步骤时执行细粒度浓缩（仅折叠单步保留高分辨率线索）；一旦验证完一个子假设或经历连续试错死胡同后，立即触发深度整合，将多步冗长试错整体收拢为一条结论（如“已核查多方信源，确认候选 XYZ 不满足条件”）。仅通过 SFT 微调 30B-A3B 模型，即可在 100 轮探索后将上下文稳定压制在 7K Token 以内。
⚬ CAT / SWE-Compressor（三段式工作区 + 回溯数据合成）：将上下文明确结构化为不可变任务锚点 Q、演化式长期记忆 M(t) 与最近 k 步无损交互 I^{(k)
}(t)。针对缺乏压缩标注数据的痛点，作者提出了 CAT-GENERATOR：先跑通无压缩的完整成功轨迹，再离线分析子任务边界与冗余拐点，由强模型回溯生成结构化记忆块并注入原轨迹作为 SFT 训练集。这种“先跑通再离线重构”的数据管线非常值得工程团队借鉴。

路线三：端到端强化学习内化（突破长程能力上限）

前沿研究普遍发现，仅仅依赖推理时压缩，模型尚未学会“为了便于后续被摘要而规划信息收集”，以及“如何在被压缩后的简报状态下继续精准推理”。因此出现了多类专门针对压缩场景的 RL 算法：

⚬ 分支隔离流（Context-Folding / FoldGRPO）：不同于线性覆盖历史，Context-Folding 模仿程序调用栈，让主线程通过 branch 派生出独立工作上下文去完成局部检索或代码排查，完成后通过 return 将结论传回主线并把分支中间过程折叠丢弃。工程上最巧妙之处在于，触发 return 时推理引擎可将 KV 缓存直接回滚至调用 branch 之前的前缀位置，在 32K 活跃上下文限制下实现了等效 327K 的探索能力。
⚬ 信用分配与长程稳定性流（SUPO、CompactionRL、RECAP）：一旦一段超长轨迹经历 K 次压缩被切成 K+1 个独立上下文片段，传统的终端奖励很难精确归因“究竟是哪一次摘要写丢了关键信息”。对此，SUPO 推导了多轮摘要的端到端策略梯度；CompactionRL 放弃 GRPO 改用 PPO Critic，在片段间引入 Token 级损失归一化与考虑后续剩余 Token 距离的跨段 GAE 折扣修正（已验证于 750B 级 GLM-5.2 管线）；RECAP 则利用“完整未压缩历史”作为特权教师，通过计算智能体在压缩前与压缩后下一步动作概率分布的 KL 散度（行为失真），为摘要质量与后续决策提供密集的局部监督信号，无需额外环境 Rollout。
⚬ 无损可逆外存流（ACM、MEM1）：彻底避免“一刀切丢弃原文”的方案是 ACM。它将每次压缩出的原始消息赋予唯一 ID 并卸载至外部长时存储；工作上下文仅保留带 ID 的摘要指针。当模型在后续推理中发现早期细节缺失时，可主动调用 query_memory(id) 精确召回原始证据，在工程上彻底兼顾了压缩率与容错率。

路线四：推理与服务基础设施支撑（Serving 吞吐、延迟与评测）

⚬ InftyThink（推理范式迭代化）：证明了即便是纯推理（Reasoning）长思维链，也可以通过“片段推导 + 摘要 + 续推”的迭代架构消除长序列带来的二次方计算瓶颈。
⚬ Parallel Context Compaction（Serving 并行化与可控性）：针对生产部署的严峻痛点进行了系统级剖析——实验发现，传统顺序调用 LLM 做全量摘要不仅阻塞请求推高墙钟延迟，还存在极高的输出长度随机性（高变异系数 CV）和多次调用间的语义漂移（漏掉不同关键事实）。论文提出将历史按因果时间顺序分块（Block-wise），并行执行分块摘要后再拼接，使运营方可以精确预算摘要长度、降低端到端延迟并提升关键信息留存率。
⚬ CompAct-Bench（可执行性评测基准）：指出不能仅用文本相似度评价摘要好坏。其评测标准是在真实长程轨迹的 25%、50%、75% 进度点执行压缩，再交由固定执行器续跑并检验最终任务是否成功。这种“断点续跑通过率”极适合作为团队内部的 CI/CD 回归测试方法。

四、 面向工程落地的分阶段架构设计建议

如果要在生产级 Agent 脚手架中落地这套自压缩设计，建议采用“先免训练闭环、再数据化增强、最后系统级优化”的四阶段渐进演进架构，避免过早引入昂贵的微调成本：

Phase 1：最小可行架构（MVP）—— 脚手架零训练闭环

在现有的 ReAct 执行循环中，直接融合 SelfCompact + Focus + CAT 工作区结构 的免训练最佳实践：

1. 三段式上下文布局：固定保留 [System Prompt + 原始任务目标] 与 [最近 k 轮原始交互]（借鉴 CAT 与 CompactionRL，确保工具调用与返回不被拆散，且保留近期现场细节），中间层为可更新的 [压缩摘要 / Knowledge 块]。
2. 双触发机制（语义为主 + 阈值兜底）：
  ⚬ 主动语义界定：借鉴 Focus 提供显式子任务边界原语，或采用 SelfCompact 每隔 N 轮（例如满足不少于 3 轮且 Prompt 长度达到 40K Token 后，每隔 2 轮）追加无工具自检提示。
  ⚬ 强制证据核验：在自检准则中要求模型必须逐字引用原文证据确认“子单元已闭合、进度已推进、非死循环”，再输出 COMPRESS/CONTINUE；若为 CONTINUE 则将探测消息从上下文中回滚剔除。
  ⚬ 硬性兜底：保留高水位线阈值（如上下文占用达到 70%–80%，或按论文实验的 30% 保底触发点），防止模型长期拒绝对齐而触发窗口溢出。
3. KV 缓存粘性路由：确保自检探针与摘要指令均以纯追加方式发送，并在多实例部署（如 vLLM 集群）时开启基于会话 Prefix 的粘性负载均衡（参考 tianjianl/selfcompact 仓库中的 --api_bases 设计），最大程度复用已计算的前缀 KV 缓存。

Phase 2：质量与成本调优 —— 引入 ACON 指南优化与轻量旁路模型

上线后若发现模型摘要遗漏特定领域约束，或主模型生成摘要耗时过长：

1. 失败驱动的提示词迭代（ACON 模式）：收集线上压缩后导致任务失败的轨迹样本，利用强推理模型对“全历史成功路径”与“压缩后失败路径”做对比归因，自动提炼并固化领域专属的压缩核验清单（如 SWE 场景必须强制保留报错堆栈行号、已修改文件路径与测试命令结果）。
2. 独立轻量摘要器（ReSumTool / ACON 蒸馏模式）：如果主执行模型昂贵或延迟敏感，可将“自检与摘要生成”路由至专门微调或蒸馏的 14B–30B 轻量模型执行，在维持 95% 以上压缩保真度的同时进一步削减 API 开销。

Phase 3：高容错与高难度扩展 —— 无损外存与隔离分支

针对极长程（100+ 轮）或容错率极低的生产任务（如大型代码库重构、多源尽调）：

1. 增加“压缩+外存索引”无损保险（ACM 模式）：每次触发压缩时，将剥离的原始日志写入 Redis 或本地存储并分配唯一 memory_id，在摘要中附上简短索引说明；暴露 query_memory(memory_id) 工具给智能体，当模型意识到早期关键细节缺失时可按需回溯，消除“一压即永久丢失”的风险。
2. 引入局部隔离分支（Context-Folding 模式）：对于明显的独立子任务（如“阅读某 5 个大型源码文件定位接口定义”或“验证某单一实体背景”），允许主 Agent 派生临时隔离上下文执行，结束后仅将结构化结论合入主线并释放分支内存。

Phase 4：观测指标体系与 Serving 稳定性建设

任何上下文压缩模块上线前，建议建立超越“端到端任务准确率”的专项可观测体系：

⚬ 性能与成本指标：监控平均压缩次数、压缩前平均上下文长度分布（理想情况下应像 SelfCompact 一样呈现早于硬阈值的左偏分布，而非贴着上限被动触发）、总累计 Token 降幅及单步 TPOT/TTFT 延迟。
⚬ 稳定性指标（Parallel Compaction 建议）：追踪摘要输出 Token 数的变异系数（CV）防止摘要本身失控膨胀；对于超长单块历史，可采用时间分段并行摘要后再聚合以降低长尾延迟。
⚬ 断点续跑回归测试（CompAct-Bench 范式）：从线上成功历史轨迹中抽取 25%、50%、75% 节点作为基准集，测试新版本压缩策略或摘要 Prompt 替换上下文后的“续跑任务完成率”，重点排查关键信息遗漏（导致死循环耗尽预算）与状态幻觉（导致过早错误终止）两类典型故障。

五、 核心参考文献速查表

1. SelfCompact：Self-Compacting Language Model Agents (arXiv: 2606.23525, NeurIPS 2026) — 开源代码：[https: //github.com/tianjianl/selfcompact](https://github.com/tianjianl/selfcompact)
2. Focus：Active Context Compression: Autonomous Memory Management in LLM Agents (arXiv: 2601.07190)
3. ACON：ACON: Optimizing Context Compression for Long-horizon LLM Agents (arXiv: 2510.00615, ICML 2026)
4. AgentFold：AgentFold: Long-Horizon Web Agents with Proactive Context Management (arXiv: 2510.24699)
5. CAT / SWE-Compressor：Context as a Tool: Context Management for Long-Horizon SWE-Agents (arXiv: 2512.22087)
6. ReSum：ReSum: Unlocking Long-Horizon Search Intelligence via Context Summarization (arXiv: 2509.13313)
7. Context-Folding / FoldGRPO：Scaling Long-Horizon LLM Agent via Context-Folding (arXiv: 2510.11967, ICML 2026)
8. SUPO：Scaling LLM Multi-turn RL with End-to-end Summarization-based Context Management (arXiv: 2510.06727)
9. CompactionRL：CompactionRL: Reinforcement Learning with Context Compaction for Long-Horizon Agents (arXiv: 2607.05378)
10. ACM：ACM: Agentic Context Management for Long Horizon Tasks (arXiv: 2607.23809)
11. RECAP：RECAP: Training Long-horizon LLM Agents with Context Compaction (arXiv: 2611.31258)
12. MEM1：MEM1: Learning to Synergize Memory and Reasoning for Efficient Long-Horizon Agents (arXiv: 2506.15841, ICLR 2026)
13. InftyThink：InftyThink: Breaking the Length Limits of Long-Context Reasoning in Large Language Models (arXiv: 2503.06692, ICLR 2026)
14. Parallel Context Compaction：Parallel Context Compaction for Long-Horizon LLM Agent Serving (arXiv: 2605.23296)
15. CompAct-Bench：CompAct-Bench: Evaluating Working Context Compression for Long-Horizon Agents (arXiv: 2611.25673)

如果您需要针对其中某一条路线（例如仅基于 SelfCompact + Focus 的 Phase 1 代码级伪代码/架构接口设计）进一步展开，请随时告诉我。