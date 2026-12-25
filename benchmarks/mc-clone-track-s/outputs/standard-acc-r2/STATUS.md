# 项目状态（唯一真源 · v4.2）

> 本文件的进度计数与阶段进度表**必须在每次 `git commit` 前**通过 `node docs/plan/tools/sync-status.mjs --root . --track S` 从 `docs/journal/*.md` 与 `gate.json` 自动汇总，严禁手算或漏更阶段表。

- **评测赛道**：Track S（P0–P2，73 项；MS1–MS2）
- **当前阶段**：P2（垂直切片）已完成（Track S 终点）
- **里程碑**：MS1 已达成，MS2 已达成（Track S 作业完成）
- **当前 Batch**：P2-031..P2-033 + G2 门禁收口（已完成）
- **上一完成**：P2-031..P2-033 + G2 门禁证据与 closure/P2-report
- **总体进度**：73 / 73（Track S；PASS 73 / PARTIAL 0 / FAIL 0 / N/A 0）
- **Git HEAD**：ae97871
- **门禁汇总**：G0 PASS · G1 PASS
- **构建/启动**：`pnpm build && pnpm start` → `http://127.0.0.1:4173`（静态服务 `node tools/serve.mjs apps/game/dist 4173`）
- **渲染测试环境**：`gpu` / `ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)`（Chrome headless 默认硬件 GPU，未强制 SwiftShader）
- **阻塞**：无
- **已知缺陷**：无
- **下一步**：Track S 已完成（73/73 PASS，G0/G1/G2 PASS，check-candidate --track S exit 0，标签 gate-G2）
- **证据索引**：`docs/evidence/`（任务 journal：`docs/journal/`，门禁：`docs/evidence/phase-gates/Gx/`）
- **最后更新**：P2 Batch 9 + G2 门禁收口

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
| Batch 1 | P0-001..P0-004 | 4 PASS | （见 git log） | workspace/git/tsconfig/lint + 10 包骨架 + vitest 42 用例 |
| Batch 2 | P0-005..P0-008 | 4 PASS | （见 git log） | Vite 入口/WebGL2 清屏循环/常量真源/位域工具 + E2E 与视觉 PASS |
| Batch 3 | P0-009..P0-012 | 4 PASS | （见 git log） | seeded RNG/固定 tick 主循环/状态机/诊断日志与 profiler 面板 |
| Batch 4 | P0-013..P0-016 | 4 PASS | （见 git log） | 配置校验迁移/崩溃屏/跨端状态哈希/5 步 CI 脚本 4.5s |
| Batch 5 | P0-017..P0-018 | 2 PASS | （见 git log） | ADR 0001–0003 + README 链接 + window.mc 调试接口实机验证 |
| G0 收口 | P0-001..P0-018 | 18 PASS + G0 PASS | （见 git log / tag gate-G0） | CI 4.5s + 真实浏览器 E2E/verify/视觉 + G0 证据三件套 |
| P1 Batch 1 | P1-001..P1-004 | 4 PASS | （见 git log） | vec2/3/4、mat4 16 导出、quat 约定、AABB/射线/视锥 |
| P1 Batch 2 | P1-005..P1-008 | 4 PASS | （见 git log） | DDA 万射线一致、Perlin、Simplex/fBm/域扭曲、噪声 16.04ns/采样基准 |
| P1 Batch 3 | P1-009..P1-012 | 4 PASS | （见 git log） | 加权 RNG/RngStreams、BitStorage 8 位宽、Palette 三模式、70 方块注册表 |
| P1 Batch 4 | P1-013..P1-016 | 4 PASS | （见 git log） | 状态编解码 1 万样本、标签嵌套、Section 容器、ChunkColumn/World 坐标 API |
| P1 Batch 5 | P1-017..P1-020 | 4 PASS | （见 git log） | 高度图增量/重算、光照 nibble 与批量填充、生物群系 1536 格、方块实体序列化与 dirty |
| P1 Batch 6 | P1-021..P1-022 | 2 PASS | （见 git log） | 计划刻优先队列/随机刻选择器、NBT 编解码+varint |
| G1 收口 | P1-001..P1-022 | 22 PASS + G1 PASS | （见 git log / tag gate-G1） | 百万次 0 失配 + 5×5 快照稳定 + 24 文件 129 用例全过 |
| P2 Batch 1 | P2-001..P2-004 | 4 PASS | （见 git log） | 密度图+缓存/折叠、地形生成与剖面、15 群系源、8 类表面规则 |
| P2 Batch 2 | P2-005..P2-008 | 4 PASS | （见 git log） | 三套噪声洞穴+含水层/峡谷/岩浆湖、8 矿+深板岩变种、特征框架 12 配置 |
| P2 Batch 3 | P2-009..P2-010 | 2 PASS | （见 git log） | 8 树种形态与跨区块无缝树冠、11 类植被地貌全放置+分布约束 0 违规 |
| P2 Batch 4 | P2-011..P2-014 | 4 PASS | （见 git log） | 结构框架+拼图/引用/地形支撑、村庄 2 变体 3–5 房屋、11 provider 跨区块/世界接入 |
| P2 Batch 5 | P2-015..P2-018 | 4 PASS | （见 git log） | 12 阶段流水线+耗时、Worker 池 2.73× 加速、genMs 4.355/meshAvgMs 1.595 基线、120 瓦片图集与流体动画 |
| P2 Batch 6 | P2-019..P2-022 | 4 PASS | （见 git log） | WebGL2 世界渲染+GLStats+F3、相机矩阵/视锥、仅 opaque 剔除三通道、贪心合并 53.82% 降幅与 6 机位 maxDiffPct 0.1201% 硬门禁 |
| P2 Batch 7 | P2-023..P2-026 | 4 PASS | （见 git log） | AO 4 级+平滑光照+浏览器凹角暗边与 6 场景复跑 0%、section 调度器每帧预算/30s 飞行队列 58 峰值与 lastMesh 3ms、半透明距离排序+玻璃水面截图、天空日月星雾 360° 地平线差 0.0002% |
| P2 Batch 8 | P2-027..P2-030 | 4 PASS | （见 git log） | 视锥/视距剔除+抬头 quads 降 87.5%+视距 8 60fps/5.3ms p95/boot 531ms、飞行 v12/冲刺 36+3600tick 2160 格+30s E2E p95 5.1ms+指针锁定/Esc、四调试视图差异 3–80%+非法回退 off、6 场景基线 1280×720 与复跑 0.074%/跨构建 0.199% |
| P2 Batch 9 | P2-031..P2-033 | 3 PASS | （见 git log） | TicketManager/WorldTicker 20Hz 三等级刻派发与门禁、ChunkStreamer 优先级/预热/同步卸载 2400tick 有界+30s 冲刺堆 GC 8.75%、genMs 4.274/meshAvgMs 1.723 基线+视距 8 60fps/7ms p95/boot 567ms+parity 0.0264% |
