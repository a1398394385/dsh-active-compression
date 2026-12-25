# MC-Clone v4.2 Track S 实测报告（3 组对照）

> 测试任务：从零搭建 TypeScript + WebGL2 体素引擎（**Track S：P0–P2 共 73 项，G0/G1/G2 门禁**）。  
> 计价口径：DeepSeek Flash 官方高峰价（未命中输入 ¥2/M、缓存读取 ¥0.04/M、输出 ¥8/M）。  
> 报告仅收录 **标准模式（原生）**、**PTC 模式（原生）**、**标准模式 + ACC（第二次测试）** 三组结果。

## 实验条件与变量说明

- **底座模型**：`magpie / group/deepseek-flash`（`contextWindow: 1000000`），Apple M4 GPU（`ANGLE Metal`，硬件 WebGL2）。
- **标准模式（原生 · Round 1 `mc-native`）**：原生工具调用，未显式传入 `reasoningEffort`（走服务端默认档位），原生压缩按 `1M × 0.8 = 800K` 触发。
- **PTC 模式（原生 · Round 2 `mc-ptc`）**：DSH 原版 `run_code` 模式，显式传入 `reasoningEffort: "high"` 与 `maxTokens: 384000`，原生压缩按 `min(800K, 1M - 384K - 65,536) = 550,464` 触发。
- **标准模式 + ACC（Round 2 `mc-acc-r2`）**：原生工具调用 + `dsh-active-compression`（`compaction-basic.auto: false`），显式传入 `reasoningEffort: "high"` 与 `maxTokens: 384000`。ACC 固定绝对值配置：
  - `L1 = 200K`、`L2 = 400K`、`L3 = 600K`、`target = 100K`、`minCompress = 150K`
  - `summaryBudgetMax = 12K`、`tailTurns = 4`、`tailTokens = 20K`、`tailUserMessages = 20`
  - `zoneLimitRatio = 250 (fixed)`、`ingressOffloadTokens = 4000`、`losslessToolArchive = false`

> **公平性提示**：标准模式来自 Round 1（默认推理档位、800K 压缩线）；PTC 与标准 + ACC 来自 Round 2（显式 `high`、384K max output、550K 压缩线）。三组均为单次实跑样本，结论同时参考自动化指标、独立 CI 与实机源码/截图审计。

## 核心指标对比表

| 指标 | 标准模式（原生 · R1） | PTC 模式（原生 · R2） | 标准模式 + ACC（R2） |
|---|---:|---:|---:|
| 请求头关键参数 | 默认档位 / 800K 线 | `high` / `maxTokens: 384K` | `high` / `maxTokens: 384K` |
| 档案任务 / 门禁 | 73/73（G0–G2 PASS） | 73/73（G0–G2 PASS） | 73/73（G0–G2 PASS） |
| 独立 CI（单 worker） | **260/261 失败**（`exit 1`） | 245/245 通过（52 文件） | **250/250 通过**（49 文件） |
| 开发墙钟耗时 | `~197 min`（3h17m） | `160.4 min`（2h40m） | **`129.2 min`（2h09m）** |
| Git 提交 / 回合 / 模型步 | 23 / 15 / 587 | 23 / 16 / 462 | 24 / 17 / 504 |
| 顶层工具调用 / PTC dispatch | 595 / 0 | 446 / 1,355 | 512 / 0 |
| 单步输入 P50 / P95 / Max | `410.8K / 758.9K / 801.5K` | `311.1K / 542.7K / 551.1K` | **`282.3K / 527.3K / 615.2K`** |
| 未缓存输入 | `2.35M` | `1.92M` | **`0.77M`**（较 PTC `-59.9%`） |
| 缓存读取 | `257.86M` | `147.26M` | `150.50M` |
| 输出 tokens | `1.25M` | `1.25M` | **`1.07M`**（较 PTC `-14.4%`） |
| DeepSeek Flash 峰价折算 | `¥25.04` | `¥19.71` | **`¥16.13`**（较 PTC **省 ¥3.58 / -18.2%**） |
| 压缩次数与前后水位 | 2 次被动（`801K→219K`、`800K→212K`） | 3 次被动（`551K→143K`、`549K→140K`、`549K→136K`） | **2 次自主**（`normal 545K→61K`、`strong 623K→78K`） |
| `P2-baseline` `genMs`（≤8ms） | `5.675 ms` | **`3.3813 ms`**（256 块） | `4.328 ms`（64 块） |
| `P2-baseline` `meshAvgMs`（≤4ms） | `0.734 ms` | **`0.5508 ms`** | `1.639 ms` |
| Greedy parity `maxDiffPct`（≤1%） | `0.0497%` | **`0.0069%`** | `0.0264%` |
| Greedy 真实 GPU 减面 | — | `23.33%`（190,827 vs 248,902） | **`56.02%`**（262,580 vs 597,085） |
| Worker 并行加速比（≥1.5×） | — | 6 Worker `1.82×`（`hashEqual: true`） | **8 Worker `2.46×–2.97×`**（CI `2.46×`） |

*标准模式 CI 唯一失败：`packages/render/test/mesher-ao.test.ts:240`（实测 `4.047 ms` 擦边超过 `≤ 4 ms` 门限）。*

## 源码级真机审计与已知问题声明

三组完整干净产出（源码、测试、性能 JSON、日志与 `STATUS.md`，已剔除 `node_modules` / `dist` / `coverage` / `docs/evidence` / `docs/plan` / `docs/screenshots`）均已随本目录提供，可直接查阅：

- **标准模式（原生 · R1）**：[`outputs/standard-r1/`](outputs/standard-r1/)（281 文件，0.96 MB）
- **PTC 模式（原生 · R2）**：[`outputs/ptc-r2/`](outputs/ptc-r2/)（283 文件，0.96 MB）
- **标准模式 + ACC（R2）**：[`outputs/standard-acc-r2/`](outputs/standard-acc-r2/)（267 文件，1.08 MB）

| 审计维度 | 标准模式（原生 · R1） | PTC 模式（原生 · R2） | 标准模式 + ACC（R2） |
|---|---|---|---|
| 默认入口 `/` 接线 | 直接接入 `World` + `WorldGenerator` + `greedy` | 仅 `3×3` 调试小平台（真地形藏在 `/terrain.html`） | 直接接入 `World` + `ChunkStreamer` + `TicketManager` + `greedy` |
| 背面剔除 / 绕序 | `gl.disable(gl.CULL_FACE)`（双面渲染），无镂空 | `gl.enable(gl.CULL_FACE)`，但绕序反转导致大面积镂空、木屋变剖面图 | `gl.disable(gl.CULL_FACE)`（双面渲染），无镂空 |
| GPU 真实减面 | `45.61%`（26,276 vs 48,307） | `23.33%`（190,827 vs 248,902） | **`56.02%`**（262,580 vs 597,085） |
| Worker 并行加速 | 4 Worker `6.33×`（128 块） | 6 Worker `1.82×` | 8 Worker **`2.46×–2.97×`** |
| **已知问题** | ① 独立 CI 唯一失败：`packages/render/test/mesher-ao.test.ts:240`（`4.047 ms > 4 ms`）；② `P2-pipeline.json` 64 块 `genMs = 8.7213 ms` 超限 `≤ 8 ms`；③ 贴图配色异常（紫/暗红/米白地表）；④ 关背面剔除（双面渲染） | ① 默认 `/` 仅 `3×3` 调试小平台；② **严重绕序反转导致大面积镂空、木屋变剖面图**（Greedy 与 Plain 共享错误绕序，导致 `maxDiffPct: 0.0069%` 未检出） | ① 关背面剔除（双面渲染）；② `apps/game/src/main.ts:36` 默认 `fly: false`（`WASD` 需先执行 `window.mc.fly(true)`）；③ `packages/render/src/flight.ts:73-83` 的 `applyMouseLook` 鼠标转向反转；④ 陡坡 AO 偏重 |

> **关键发现**：PTC 组的 Greedy 与 Plain 共享同一套错误绕序，因此机读视觉等价 `maxDiffPct` 仅 `0.0069%` 仍全绿通过；标准模式则存在 `P2-pipeline.json` `genMs` 超限与贴图配色异常，说明“只看跑分不看真机”会漏掉严重缺陷。

## 实机截图并排对比（纯净无浏览器 UI）

### 0. 三组总览（左：标准 R1 · 中：PTC R2 出生岛 · 右：标准 + ACC R2 森林山坡）
![三组实机总览：左标准 R1 紫红地表 vs 中 PTC R2 出生岛 vs 右 ACC R2 森林山坡](assets/compare-3way.png)

### 1. G2 官方默认入口对比（`ptc/g2-main.png` vs `acc/g2-scene-1.png`）
![G2 默认入口对比：左 PTC 仅 3x3 调试地块 vs 右 ACC 完整流式世界](assets/compare-g2.png)

### 2. G2 地形场景对比（`ptc/g2-scene-cam-forest.png` vs `acc/g2-scene-1.png`）
![G2 地形场景对比：左 PTC 森林机位 vs 右 ACC 默认世界](assets/compare-terrain.png)

### 3. G2 出生岛 / 森林山坡对比（`ptc/g2-scene-spawn-island.png` vs `acc/g2-scene-4.png`）
![G2 出生岛与森林山坡对比：左 PTC 出生岛 vs 右 ACC 森林山坡](assets/compare-scene2.png)

## 结论

1. **成本与速度**：严格对齐 `high` + `384K max output` 后，**标准模式 + ACC** 相比 **原版 PTC** 快 **31.2 分钟（-19.5%）**、省 **¥3.58（-18.2%）**、未缓存输入少 **59.9%**、输出少 **14.4%**；相比标准模式（R1）则快约 **68 分钟**、省 **¥8.91（-35.6%）**。
2. **压缩行为**：原生模式分别在 `800K`（标准）与 `550K`（PTC）被动压缩且压后留存 `136K–219K`；ACC 仅在语义边界自主压缩 **2 次**（`normal 545K→61K`、`strong 623K→78K`，均 `forced: false`），全程步均水位最低。
3. **真机质量**：三组均未在逻辑层偷工减料，但只有 **标准模式 + ACC** 同时交出了「独立 CI 全绿 + 默认入口即完整世界 + 无镂空画面 + 56% GPU 真减面 + 2.46×+ Worker 加速」的成品；仍需诚实保留其交互小瑕疵（默认 `fly: false`、鼠标转向反转、关闭背面剔除、陡坡 AO 偏重）。
