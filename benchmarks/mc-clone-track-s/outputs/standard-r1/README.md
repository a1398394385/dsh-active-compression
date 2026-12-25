# MC Clone（TypeScript + 自研 WebGL2 + Vite）

本项目以 Java Edition 1.20.4 行为口径为参考，从零实现浏览器体素沙盒。当前赛道为 **Track S（P0–P2，73 项任务）**：工程基座、核心数据与 WebGL2 垂直切片。

## 环境与安装

- Node.js ≥ 20（本机验证 v26.15.1）、pnpm（验证 12.30.1）
- 安装依赖：`pnpm install --frozen-lockfile`（所有依赖写入当前仓库内，未修改全局 git 身份）

## 构建与启动

```bash
pnpm build
node tools/serve.mjs apps/game/dist 4173
# 打开 http://127.0.0.1:4173/
```

开发模式：

```bash
pnpm dev
# 打开 http://127.0.0.1:5173/
```

调试入口：

- `http://127.0.0.1:4173/?diag=1&workers=4`：2.5s 后页面标题写入 `DIAG {...}`（gl 版本、err、center、drawCalls、quads）。
- `http://127.0.0.1:4173/?ui=profiler`：左下角 3 行性能面板（fps / 帧时 / p95 / 采样帧数 / 区块数 / 实体数 / 网格队列 / 内存 MB）。
- 浏览器控制台 `window.mc`：`state()`、`hash(2)`、`getBlock(x,y,z)`、`setBlock(x,y,z,"mc:stone")`、`time()`、`teleport()`、`fly()`、`gen()`、`chunkHash()` 等。

## 质量与测试

```bash
node tools/lint.mjs --self-test   # 依赖边界规则自测
node tools/lint.mjs               # 0 违规边界/确定性检查
pnpm test                         # 单 worker vitest（不带 coverage）
pnpm test:coverage                # 产出 coverage/coverage-summary.json
pnpm run ci                       # typecheck → lint → unit → build → backlog
```

真实浏览器验收（先启动静态服务）：

```bash
node tools/visual.mjs --url http://127.0.0.1:4173
node tools/e2e.mjs --url http://127.0.0.1:4173
```

浏览器启动脚本 `tools/browser.mjs` 默认先探测硬件 GPU WebGL2，仅在 `getContext("webgl2")` 返回 `null` 时才回退软件渲染；严禁默认强制 SwiftShader。

## 架构决策记录（ADR）

ADR 目录：[docs/adr](docs/adr/README.md)

- [0001 渲染栈选择](docs/adr/0001-渲染栈选择.md)
- [0002 区块存储与压缩](docs/adr/0002-区块存储与压缩.md)
- [0003 存档格式](docs/adr/0003-存档格式.md)
- [0004 工具链与边界检查](docs/adr/0004-工具链与边界检查.md)

## 规范与状态

- 进度真源：[STATUS.md](STATUS.md)
- 任务日志：[docs/journal](docs/journal)
- 阶段门禁证据：[docs/evidence/phase-gates](docs/evidence/phase-gates)
- 规范包：[docs/plan](docs/plan/README.md)

