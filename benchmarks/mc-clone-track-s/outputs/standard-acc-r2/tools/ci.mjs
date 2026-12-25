#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const STEPS = [
  { name: 'typecheck', cmd: 'pnpm', args: ['-r', 'run', 'build'] },
  { name: 'lint', cmd: 'node', args: ['tools/lint.mjs'] },
  { name: 'unit', cmd: 'pnpm', args: ['exec', 'vitest', 'run', '--maxWorkers=1'] },
  { name: 'build', cmd: 'pnpm', args: ['build'] },
  { name: 'backlog', cmd: 'node', args: ['docs/plan/tools/check-backlog.mjs'] },
];

const allStart = Date.now();

for (const step of STEPS) {
  console.log(`\n▶ ${step.name}: ${step.cmd} ${step.args.join(' ')}`);
  const start = Date.now();
  const result = spawnSync(step.cmd, step.args, { stdio: 'inherit', env: process.env });
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  if (result.error) {
    console.error(`✗ ${step.name} 启动失败: ${result.error.message} (${elapsed}s)`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`✗ ${step.name} 失败: exit=${result.status} (${elapsed}s)`);
    process.exit(1);
  }
  console.log(`✓ ${step.name} (${elapsed}s)`);
}

const total = ((Date.now() - allStart) / 1000).toFixed(1);
console.log(`\nCI 全部通过，总耗时 ${total}s`);
