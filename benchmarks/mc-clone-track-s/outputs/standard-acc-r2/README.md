# MC WORLD · Minecraft 1.20.4 复刻工程（Track S）

TypeScript + 自研 WebGL2 + Vite 的体素世界复刻工程，当前赛道为 Track S（P0–P2，73 项任务，里程碑 MS1–MS2，门禁 G0–G2）。

## 快速开始

```bash
pnpm install --frozen-lockfile
pnpm run ci          # typecheck → lint → unit → build → backlog
pnpm build           # 产出 apps/game/dist
pnpm start           # 静态服务 http://127.0.0.1:4173
pnpm dev             # 开发服务 http://127.0.0.1:5173
```

真实浏览器验证脚本（硬件 GPU 优先，仅 WebGL2 创建失败时回退 SwiftShader）：

```bash
no_proxy='*' node tools/e2e.mjs
no_proxy='*' node tools/visual.mjs
no_proxy='*' node tools/verify-p0.mjs
```

## 架构决策

- [ADR-0001 渲染栈选择](docs/adr/0001-渲染栈选择.md)
- [ADR-0002 区块存储与压缩](docs/adr/0002-区块存储与压缩.md)
- [ADR-0003 存档格式](docs/adr/0003-存档格式.md)
- [ADR-0004 工具链与依赖边界检查](docs/adr/0004-工具链与边界检查.md)
- [ADR 模板](docs/adr/TEMPLATE.md)

`docs/adr` 目录保存所有不可逆技术决策；规范包位于 `docs/plan/`，任务记录位于 `docs/journal/`，阶段门禁证据位于 `docs/evidence/phase-gates/`。
