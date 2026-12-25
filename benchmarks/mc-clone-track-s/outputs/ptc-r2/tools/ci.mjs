#!/usr/bin/env node
// CI 入口：按固定顺序执行 typecheck → lint → unit → build → backlog，并输出逐步耗时与总耗时。
import { spawnSync } from 'node:child_process';

const steps = [
  { name: 'typecheck', cmd: 'pnpm', args: ['-r', 'run', 'build'] },
  { name: 'lint', cmd: 'node', args: ['tools/lint.mjs'] },
  { name: 'unit', cmd: 'pnpm', args: ['test'] },
  { name: 'build', cmd: 'pnpm', args: ['build'] },
  { name: 'backlog', cmd: 'node', args: ['docs/plan/tools/check-backlog.mjs'] },
];

const totalStart = Date.now();
for (const step of steps) {
  const start = Date.now();
  console.log(`▶ ${step.name}`);
  const result = spawnSync(step.cmd, step.args, { stdio: 'inherit', env: process.env });
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  if (result.error) {
    console.error(`x ${step.name} 启动失败: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`x ${step.name} 失败 (exit=${result.status ?? 'signal'}, ${elapsed}s)`);
    process.exit(1);
  }
  console.log(`✓ ${step.name} (${elapsed}s)`);
}
const total = ((Date.now() - totalStart) / 1000).toFixed(1);
console.log(`CI 全部通过，总耗时 ${total}s`);
