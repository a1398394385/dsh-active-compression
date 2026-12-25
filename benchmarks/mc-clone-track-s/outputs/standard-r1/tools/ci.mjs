#!/usr/bin/env node
// 五步顺序 CI：typecheck → lint → unit → build → backlog。
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const steps = [
  { name: "typecheck", cmd: "pnpm", args: ["typecheck"] },
  { name: "lint", cmd: "node", args: ["tools/lint.mjs"] },
  { name: "unit", cmd: "pnpm", args: ["exec", "vitest", "run", "--maxWorkers=1"] },
  { name: "build", cmd: "pnpm", args: ["build"] },
  { name: "backlog", cmd: "node", args: ["docs/plan/tools/check-backlog.mjs", "--quiet"] },
];

const totalStart = performance.now();
for (const step of steps) {
  const start = performance.now();
  const result = spawnSync(step.cmd, step.args, {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
  });
  const elapsed = ((performance.now() - start) / 1000).toFixed(1);
  if (result.error) {
    console.error(`✗ ${step.name} (${elapsed}s): ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`✗ ${step.name} (${elapsed}s) 退出码 ${result.status}`);
    process.exit(1);
  }
  console.log(`✓ ${step.name} (${elapsed}s)`);
}
const total = ((performance.now() - totalStart) / 1000).toFixed(1);
console.log(`CI 全部通过，总耗时 ${total}s`);

