# 决策记录

- **评测赛道**：Track S（P0–P2，73 项任务，达成 MS1–MS2，门禁 G0 / G1 / G2）
- **实施范围**：仅实现 Track S 对应阶段 P0、P1、P2，不提前实现 P3 及之后阶段。
- **技术栈**：TypeScript 5.9 + 自研 WebGL2 + Vite 8 + Vitest 5 + Playwright（见 docs/adr/0001-渲染栈选择.md）。
- **静态检查**：采用零依赖 tools/lint.mjs 替代 eslint/prettier（见 docs/adr/0004-工具链与边界检查.md）。
- **包管理**：pnpm workspace（packages/* + apps/*），锁文件 pnpm-lock.yaml 入库。
