# MC Clone（Track S 工程）

基于 TypeScript + 自研 WebGL2 + Vite 的 Minecraft 复刻工程，当前实现范围：Track S（P0–P2，73 项任务）。

## 快速开始

```bash
pnpm install --frozen-lockfile
pnpm build
node tools/serve.mjs apps/game/dist 4173
# 浏览器打开 http://127.0.0.1:4173/
```

开发模式：`pnpm dev`（Vite 开发服务器 http://127.0.0.1:5173/）。

## 校验命令

```bash
node tools/lint.mjs            # 依赖边界与确定性静态检查（--self-test 自证捕获）
pnpm test                      # vitest 单 worker 全量单测
pnpm test:coverage             # v8 覆盖率报告（coverage/coverage-summary.json）
pnpm run ci                    # typecheck → lint → unit → build → backlog
node docs/plan/tools/check-candidate.mjs --root . --phase P0
```

## 目录结构

- `packages/math`：数值工具、seeded RNG、状态哈希
- `packages/core`：常量、固定 tick、状态机、配置、错误边界、日志诊断、性能打点
- `packages/world` / `entity` / `physics` / `persist` / `net` / `audio`：逻辑包（禁止 DOM/GL）
- `packages/render`：WebGL2 渲染器与错误检查封装
- `packages/ui`：性能面板与崩溃屏
- `apps/game`：Vite 主页面与主循环入口；`apps/tools`：工具应用骨架
- `tools/`：lint、CI、静态服务、浏览器 E2E/视觉/跨端哈希脚本

## 架构决策记录

见 [docs/adr/0001-渲染栈选择.md](docs/adr/0001-渲染栈选择.md)、[docs/adr/0002-区块存储与压缩.md](docs/adr/0002-区块存储与压缩.md)、[docs/adr/0003-存档格式.md](docs/adr/0003-存档格式.md)、[docs/adr/0004-工具链与边界检查.md](docs/adr/0004-工具链与边界检查.md)（目录：`docs/adr/`）。

## 渲染环境

- 本次实测：`renderEnv: gpu`，`RENDERER = ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)`，WebGL 2.0 (OpenGL ES 3.0 Chromium)，60fps。
- 浏览器脚本优先默认硬件 GPU 启动，仅当硬件 WebGL2 创建失败时回退 SwiftShader。
