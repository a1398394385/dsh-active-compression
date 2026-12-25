# 项目状态（唯一真源 · v4.2）

> 本文件的进度计数与阶段进度表**必须在每次 `git commit` 前**通过 `node docs/plan/tools/sync-status.mjs --root . --track S` 从 `docs/journal/*.md` 与 `gate.json` 自动汇总，严禁手算或漏更阶段表。
> 执行规程见 [06-长任务执行协议.md](docs/plan/06-长任务执行协议.md)。

- **评测赛道**：Track S（P0–P2，73 项）
- **当前阶段**：P2（垂直切片）
- **里程碑**：MS1 已达成（P1/G1 PASS）· MS2 已达成（P2/G2 PASS，Track S 终点）
- **当前 Batch**：P2-029..P2-033 + G2 收口
- **上一完成**：P2-033
- **总体进度**：73 / 73（Track S；PASS 73 / PARTIAL 0 / FAIL 0 / N/A 0）
- **Git HEAD**：8ef023f
- **阶段门禁**：G0 PASS · G1 PASS · G2 PASS（证据目录：`docs/evidence/phase-gates/G0/`、`G1/`、`G2/`）；G3–G9 未跑
- **构建/启动**：`pnpm build && node tools/serve.mjs apps/game/dist 4173` → `http://127.0.0.1:4173/`
- **渲染测试环境**：`gpu` · `ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)`（WebGL 2.0，硬件 GPU 探测成功，无强制 SwiftShader）
- **阻塞**：无
- **已知缺陷**：无
- **下一步**：无（Track S 73/73 + G0/G1/G2 全 PASS 收口完成）
- **证据索引**：`docs/evidence/`（任务 journal：`docs/journal/`，门禁：`docs/evidence/phase-gates/Gx/`）
- **最后更新**：Batch 19 / P2-029..P2-033 + G2 收口

---

## 阶段进度表

| 阶段 | 计划 | PASS | PARTIAL | FAIL | N/A | 门禁 | 状态 |
|---|---:|---:|---:|---:|---:|---|---|
| P0 工程基座 | 18 | 18 | 0 | 0 | 0 | G0 PASS | 完成 |
| P1 核心数据 | 22 | 22 | 0 | 0 | 0 | G1 PASS | 完成 |
| P2 垂直切片 | 33 | 33 | 0 | 0 | 0 | G2 PASS | 完成 |
| P3 可玩核心 | 24 | 0 | 0 | 0 | 0 | G3 未跑 | 赛道外 |
| P4 存档 | 18 | 0 | 0 | 0 | 0 | G4a 未跑 | 赛道外 |
| P5 物品与合成 | 31 | 0 | 0 | 0 | 0 | G4b 未跑 | 赛道外 |
| P6 世界机制 | 28 | 0 | 0 | 0 | 0 | G5 未跑 | 赛道外 |
| P7 实体与战斗 | 37 | 0 | 0 | 0 | 0 | G6 未跑 | 赛道外 |
| P8 深度系统 | 22 | 0 | 0 | 0 | 0 | G7 未跑 | 赛道外 |
| P9 维度与表现 | 21 | 0 | 0 | 0 | 0 | G8(前) 未跑 | 赛道外 |
| P10 界面与命令 | 27 | 0 | 0 | 0 | 0 | G8 未跑 | 赛道外 |
| P11 收口 | 20 | 0 | 0 | 0 | 0 | G9 未跑 | 赛道外 |

---

## Batch 日志（最近 10 条，新的在上）

| Batch / Turn | 任务范围 | 结果 | Commit | 一句话摘要 |
|---|---|---|---|---|
| B1 | P0-001..P0-004 | PASS 4 / PARTIAL 0 | d2c7839 | workspace/骨架/lint/vitest 与 7 个测试文件 42 用例落地 |
| B2 | P0-005..P0-008 | PASS 4 / PARTIAL 0 | 5bbaa64 | Vite/WebGL2 渲染入口、GPU 实测 60fps、49 常量与 math 位运算工具落地 |
| B3 | P0-009..P0-012 | PASS 4 / PARTIAL 0 | 7f2f5df | seeded RNG、固定 tick、状态机、分级日志与 profiler 面板落地 |
| B4 | P0-013..P0-016 | PASS 4 / PARTIAL 0 | 7f9f267 | 配置迁移、崩溃屏快照导出、跨端哈希一致与五步 CI 1.5s 落地 |
| B5 | P0-017..P0-018 | PASS 2 / PARTIAL 0 | 612a68b | ADR 0001–0004 + README 链接与 window.mc 11 入口浏览器实测落地 |
| G0 | 阶段门禁 P0 | PASS 18 / PARTIAL 0 | 612a68b | ci.log/tick200.log/browser.log + 2 张 1280×720 PNG，renderEnv=gpu |
| B6 | P1-001..P1-004 | PASS 4 / PARTIAL 0 | 0b524f0 | vec2/3/4、mat4 16 导出、quat yaw/pitch 与 AABB/射线/6 平面视锥落地 |
| B7 | P1-005..P1-008 | PASS 4 / PARTIAL 0 | 1f8ebe0 | DDA 1 万射线 0.11% 不一致、Perlin/Simplex/fBm/域扭曲与 19.62ns 噪声基准落地 |
| B8 | P1-009..P1-012 | PASS 4 / PARTIAL 0 | c8dec54 | nextWeighted、BitStorage 8 位宽 80 万写、Palette 三形态与 98 方块注册表落地 |
| B9 | P1-013..P1-016 | PASS 4 / PARTIAL 0 | 576b50c | 1 万状态编解码无碰撞、嵌套标签、Section 容器重打包与 24 Section 惰性 ChunkColumn/World API 落地 |
| B10 | P1-017..P1-020 | PASS 4 / PARTIAL 0 | cbbe15a | 三张高度图增量维护、nibble 光照按需分配与填充、1536 格生物群系存储、方块实体序列化与脏标记落地 |
| B11 | P1-021..P1-022 | PASS 2 / PARTIAL 0 | 51c3ef8 | 计划刻优先队列、随机刻选择器、NBT 9 类标签编解码与 LEB128 变长整数落地 |
| G1 | 阶段门禁 P1 | PASS 40 / PARTIAL 0 | 51c3ef8 | unit.log/ci.log/invariants.log/snapshot.json/browser.log + 全新 1280×720 PNG，renderEnv=gpu |
| B12 | P2-001..P2-004 | PASS 4 / PARTIAL 0 | fe11a63 | 密度图缓存/折叠 12 用例、3D 地形生成与 8 群系表面规则、15 群系源与 F3 飞越/剖面证据落地 |
| B13 | P2-005..P2-008 | PASS 4 / PARTIAL 0 | 8d4e297 | 三套噪声洞穴/峡谷含水层岩浆湖、8 矿深板岩变种、特征注册框架与 stone_pile 扩展、1280×720 峡谷基线落地 |
| B14 | P2-009..P2-012 | PASS 4 / PARTIAL 0 | 847ff12 | 8 树种跨区块树冠、11 类植被地貌分布约束、11 结构 provider 拼图与地形适配、双群系村庄房屋拼图落地 |
| B15 | P2-013..P2-016 | PASS 4 / PARTIAL 0 | da6104b | 陆上/海洋结构内容与标志方块、12 阶段生成流水线、Worker 池邻居屏障与 256 区块 8 Worker 2.85× 并行提速落盘 |
| B16 | P2-017..P2-020 | PASS 4 / PARTIAL 0 | 15aaf8d | 生成与网格基线 genMs 6.96ms/meshAvg 0.63ms 落盘、196 瓦片图集与流体帧、WebGL2 渲染器 GPU 实帧、70°/0.05/1000 相机与视锥落地 |
| B17 | P2-021..P2-024 | PASS 4 / PARTIAL 0 | 4aecb6b | opaque 剔除与三通道网格、贪心合并 0.0221% 真机视觉等价落盘、AO 4 级与 6 场景复跑 0%、mesh 调度器与 30s 飞行 maxMeshMs 3.6ms 落地 |
| B18 | P2-025..P2-028 | PASS 4 / PARTIAL 0 | 8ef023f | 三通道排序混合与半透明截图 0% 复跑、天空盒/星空/雾与 24 帧 0% 色差、视锥/距离剔除抬头降 89%、飞行指针锁定与 30s 位移 363.4 格 p95 0.30ms 落地 |
| B19 | P2-029..P2-033 | PASS 5 / PARTIAL 0 | 663a4ea | 调试四视图差异>1%、6 场景视觉基线 0% 复跑、Ticket/WorldTicker 派发、ChunkStreamer 30s 冲刺卸载堆增 5.32%、256 区块 genMs 5.6746/meshAvg 0.7339 与 bootMs 606.9ms 收口 |
| G2 | 阶段门禁 P2 | PASS 73 / PARTIAL 0 | 663a4ea | G2/gate.json + 16 份原始日志 + 7 张 ≥1280×720 新截图 + P2-baseline/parity 硬门禁 + check-candidate --track S exit 0 |
