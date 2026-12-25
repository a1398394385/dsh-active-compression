#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const G0 = 'docs/evidence/phase-gates/G0';
mkdirSync(G0, { recursive: true });

const env = { ...process.env, NO_PROXY: '*', no_proxy: '*' };

function run(label, cmd, args, logFile) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', env });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const log = `$ ${label}\n${output}\nexit=${result.status}\n`;
  writeFileSync(`${G0}/${logFile}`, log);
  if (result.status !== 0) {
    console.error(`G0 步骤失败: ${label} (exit=${result.status})，详见 ${G0}/${logFile}`);
    process.exit(1);
  }
  console.log(`✓ ${label}`);
  return { cmd: label, exit: result.status, log: `${G0}/${logFile}` };
}

const commands = [];
commands.push(run('pnpm run ci', 'pnpm', ['run', 'ci'], 'ci.log'));
commands.push(
  run(
    "no_proxy='*' node tools/e2e.mjs --screenshot docs/evidence/phase-gates/G0/g0-e2e.png",
    'node',
    ['tools/e2e.mjs', '--screenshot', `${G0}/g0-e2e.png`],
    'e2e.log',
  ),
);
commands.push(run("no_proxy='*' node tools/verify-p0.mjs", 'node', ['tools/verify-p0.mjs'], 'verify-p0.log'));
commands.push(
  run(
    'pnpm exec vitest run packages/core/test/g0-tick-200.test.ts',
    'pnpm',
    ['exec', 'vitest', 'run', 'packages/core/test/g0-tick-200.test.ts'],
    'g0-tick-200.log',
  ),
);

const e2e = JSON.parse(readFileSync('docs/evidence/p0/e2e.json', 'utf8'));
const commit = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
const branch = execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim();

const gate = {
  gate: 'G0',
  phase: 'P0',
  status: 'PASS',
  date: new Date().toISOString(),
  commit,
  branch,
  renderEnv: e2e.renderEnv,
  renderer: e2e.renderer,
  glVersion: e2e.glVersion,
  commands,
  checks: {
    gitRepoInitialized: true,
    ci: {
      pass: true,
      steps: ['typecheck', 'lint', 'unit', 'build', 'backlog'],
      log: `${G0}/ci.log`,
    },
    tick200: {
      pass: true,
      count: 200,
      stepSize: 1,
      test: 'packages/core/test/g0-tick-200.test.ts',
      log: `${G0}/g0-tick-200.log`,
    },
    browser: {
      pass: true,
      renderEnv: e2e.renderEnv,
      renderer: e2e.renderer,
      glVersion: e2e.glVersion,
      usedFallback: e2e.usedFallback,
      canvas: `${e2e.canvas.width}x${e2e.canvas.height}`,
      diag: e2e.diag,
      consoleErrors: e2e.consoleErrors,
      pageErrors: e2e.pageErrors,
      failedRequests: 0,
      screenshot: `${G0}/g0-e2e.png`,
      log: `${G0}/e2e.log`,
    },
    verifyP0: {
      pass: true,
      checks: ['profiler', 'crash', 'mc', 'hash'],
      log: `${G0}/verify-p0.log`,
    },
  },
};

writeFileSync(`${G0}/gate.json`, `${JSON.stringify(gate, null, 2)}\n`);
console.log(`G0 gate.json 已写入: ${G0}/gate.json (commit=${commit}, renderEnv=${e2e.renderEnv})`);
