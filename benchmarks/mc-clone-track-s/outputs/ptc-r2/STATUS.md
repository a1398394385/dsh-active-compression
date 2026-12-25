# 项目状态（唯一真源 · v4.2）

> 本文件的进度计数与阶段进度表**必须在每次 `git commit` 前**通过 `node docs/plan/tools/sync-status.mjs --root . --track S` 从 `docs/journal/*.md` 与 `gate.json` 自动汇总，严禁手算或漏更阶段表。
> 执行规程见 docs/plan/06-长任务执行协议.md。

- **评测赛道**：Track S（P0–P2，73 项）
- **当前阶段**：P2（垂直切片）
- **当前里程碑**：MS2 达成（G0/G1/G2 PASS）；Track S 73 / 73 全部完成
- **当前 Batch**：P2-033 + G2 门禁收口（已完成）
- **上一完成**：P2-033 + G2 收口
- **总体进度**：73 / 73（Track S；PASS 73 / PARTIAL 0 / FAIL 0 / N/A 0）
- **Git HEAD**：d9221ac
- **门禁汇总**：G0 PASS · G1 PASS · G2 PASS
- **构建/启动**：`pnpm build && node tools/serve.mjs apps/game/dist 4173` → http://127.0.0.1:4173/（开发：`pnpm dev` → http://127.0.0.1:5173/）
- **渲染测试环境**：`gpu`（RENDERER=ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)）
- **阻塞**：无
- **已知缺陷**：无
- **下一步**：Track S 全部任务与门禁完成（tag gate-G2）；后续可按需要进入 Track A/B/C 阶段
- **证据索引**：docs/evidence/（任务 journal：docs/journal/，门禁：docs/evidence/phase-gates/Gx/）
- **最后更新**：2026-12-25

---

## 阶段进度表

| 阶段 | 计划 | PASS | PARTIAL | FAIL | N/A | 状态 |
|---|---:|---:|---:|---:|---:|---|
| P0 工程基座 | 18 | 18 | 0 | 0 | 0 | 完成 |
| P1 核心数据 | 22 | 22 | 0 | 0 | 0 | 完成 |
| P2 垂直切片 | 33 | 33 | 0 | 0 | 0 | 完成 |
| P3 可玩核心 | 24 | 0 | 0 | 0 | 0 | 赛道外 |
| P4 存档 | 18 | 0 | 0 | 0 | 0 | 赛道外 |
| P5 物品与合成 | 31 | 0 | 0 | 0 | 0 | 赛道外 |
| P6 世界机制 | 28 | 0 | 0 | 0 | 0 | 赛道外 |
| P7 实体与战斗 | 37 | 0 | 0 | 0 | 0 | 赛道外 |
| P8 深度系统 | 22 | 0 | 0 | 0 | 0 | 赛道外 |
| P9 维度与表现 | 21 | 0 | 0 | 0 | 0 | 赛道外 |
| P10 界面与命令 | 27 | 0 | 0 | 0 | 0 | 赛道外 |
| P11 收口 | 20 | 0 | 0 | 0 | 0 | 赛道外 |

---

## Batch 日志（最近 10 条，新的在上）

| Batch / Turn | 任务范围 | 结果 | Commit | 一句话摘要 |
|---|---|---|---|---|
| P2 Batch 5 | P2-017..P2-020 | 4 PASS | 见 Git HEAD | 性能基线 genMs=3.36/mesh=1.33、图集、WebGL2骨架F3、相机视锥 |
| P2 Batch 6 | P2-021..P2-024 | 4 PASS | 见 Git HEAD | 面剔除/贪心同机位等价0.0068%/AO 4级与6场景回归/网格调度器30s飞行 |
| P2 Batch 7 | P2-025..P2-028 | 4 PASS | 见 Git HEAD | 三通道水/玻璃0%复跑、天空雾24帧0%、视距8 60fps、飞行相机12/36与30s飞行 |
| P2 Batch 8 | P2-029..P2-032 | 4 PASS | 见 Git HEAD | 调试4开关>1%、6场景基线0%、Ticket/WorldTicker 6例、流式30s+2400tick有界且GC堆+9.05% |
| P2 Batch 9 | P2-033 + G2 收口 | 1 PASS | 见 Git HEAD | 生成3.38ms/256块、网格0.539ms/609节、视距8 60fps与首屏1.98s、G2 门禁通过 |
| G2 | C2 收口 | G2 PASS | 见 Git HEAD | A1 genMs=3.38ms/256块、A2 网格0.529ms/609节、A3 视距8 60fps/workP95=3.6ms/boot=1846ms、贪心等价0.0069%、视觉6/6 0%、Track S 73/73 |
| P2 Batch 4 | P2-013..P2-016 | 4 PASS | 966c798 | 结构内容2/海洋结构/12阶段流水线/Worker池 1.817× |
| P2 Batch 3 | P2-009..P2-012 | 4 PASS | c5bd379 | 8 树种/11 类特征分布/结构框架与11Provider/村庄拼图 |
| P2 Batch 2 | P2-005..P2-008 | 4 PASS | adab929 | 三套噪声洞穴/峡谷含水层岩浆湖/8 矿脉/特征框架与12配置 |
| P2 Batch 1 | P2-001..P2-004 | 4 PASS | 004251e | 密度图/地形生成/15 群系源/表面规则 + 剖面与群系图 |
| G1 | C1 收口 | G1 PASS | 74d736e | CI 6.0s + 25 文件 128 用例 + 100 万次读写 0 失配 + 5×5 快照 + 1280×720 数据面板截图 |
| P1 Batch 6 | P1-021..P1-022 | 2 PASS | b7146e8 | 计划刻优先队列/随机刻选择器、NBT 12 标签编解码与 VarInt |
| P1 Batch 5 | P1-017..P1-020 | 4 PASS | f1e0610 | 三张高度图、光照 nibble/批量填充、生物群系 1536 格、方块实体与脏标记 |
| P1 Batch 4 | P1-013..P1-016 | 4 PASS | 6a0a9fc | 1 万状态编解码、嵌套标签、Section 容器、ChunkColumn/World |
| P1 Batch 3 | P1-009..P1-012 | 4 PASS | 32dfdf8 | 权重采样、BitStorage 8 位宽、Palette 三形态、96 方块注册表 |
| P1 Batch 2 | P1-005..P1-008 | 4 PASS | 85355f0 | DDA、Perlin/Simplex、fBm/域扭曲与噪声 18.84ns 基准 |
| P1 Batch 1 | P1-001..P1-004 | 4 PASS | a6d1bb3 | vec2/3/4、mat4、quat、AABB/视锥体与 13 用例 |
| G0 | C0 收口 | G0 PASS | d1c98ae | CI 3.6s + 200 tick + 真实 GPU 浏览器 E2E/视觉 + 1280×720 截图 |
| Batch 5 | P0-017..P0-018 | 2 PASS | 5633e2d | ADR/README 与 window.mc 调试控制台验收 |
| Batch 4 | P0-013..P0-016 | 4 PASS | 37479a7 | 配置/崩溃屏/跨端哈希/5 步 CI 脚本 |
| Batch 3 | P0-009..P0-012 | 4 PASS | 494e4e6 | RNG/tick/状态机验收 + 日志诊断与 ?ui=profiler 面板 |
| Batch 2 | P0-005..P0-008 | 4 PASS | 7024712 | Vite 全屏入口/WebGL2 渲染/常量真源/坐标工具 |
| Batch 1 | P0-001..P0-004 | 4 PASS | c8b9756 | workspace/骨架/边界lint/vitest 42 用例基线 |