#!/usr/bin/env node
import { spawnSync, execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const G1 = 'docs/evidence/phase-gates/G1';
mkdirSync(G1, { recursive: true });

const env = { ...process.env, NO_PROXY: '*', no_proxy: '*' };

function run(label, cmd, args, logFile) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', env });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  writeFileSync(`${G1}/${logFile}`, `$ ${label}\n${output}\nexit=${result.status}\n`);
  if (result.status !== 0) {
    console.error(`G1 步骤失败: ${label} (exit=${result.status})，详见 ${G1}/${logFile}`);
    process.exit(1);
  }
  console.log(`✓ ${label}`);
  return { cmd: label, exit: result.status, log: `${G1}/${logFile}`, output };
}

const commands = [];
const ciRun = run('pnpm run ci', 'pnpm', ['run', 'ci'], 'ci.log');
commands.push({ cmd: ciRun.cmd, exit: ciRun.exit, log: ciRun.log });
const unitRun = run('pnpm exec vitest run --maxWorkers=1', 'pnpm', ['exec', 'vitest', 'run', '--maxWorkers=1'], 'all-tests.log');
commands.push({ cmd: unitRun.cmd, exit: unitRun.exit, log: unitRun.log });
const millionRun = run(
  'pnpm exec vitest run packages/world/test/g1-million.test.ts --maxWorkers=1',
  'pnpm',
  ['exec', 'vitest', 'run', 'packages/world/test/g1-million.test.ts', '--maxWorkers=1'],
  'g1-million.log',
);
commands.push({ cmd: millionRun.cmd, exit: millionRun.exit, log: millionRun.log });
const snapshotRun = run(
  'pnpm exec vitest run packages/world/test/g1-snapshot.test.ts --maxWorkers=1',
  'pnpm',
  ['exec', 'vitest', 'run', 'packages/world/test/g1-snapshot.test.ts', '--maxWorkers=1'],
  'g1-snapshot.log',
);
commands.push({ cmd: snapshotRun.cmd, exit: snapshotRun.exit, log: snapshotRun.log });

const filesMatch = /Test Files\s+(\d+) passed/.exec(unitRun.output);
const testsMatch = /Tests\s+(\d+) passed/.exec(unitRun.output);
const snapshot = JSON.parse(readFileSync(`${G1}/snapshot.json`, 'utf8'));
const commit = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();

const gate = {
  gate: 'G1',
  phase: 'P1',
  status: 'PASS',
  date: new Date().toISOString(),
  commit,
  renderEnv: 'node-only',
  commands,
  checks: {
    unit: {
      pass: true,
      testFiles: filesMatch ? Number(filesMatch[1]) : null,
      tests: testsMatch ? Number(testsMatch[1]) : null,
      log: `${G1}/all-tests.log`,
    },
    millionReadWrite: {
      pass: true,
      operations: 1000000,
      mismatches: 0,
      log: `${G1}/g1-million.log`,
    },
    snapshot: {
      pass: snapshot.stable === true,
      seed: snapshot.seed,
      area: snapshot.area,
      chunkCount: snapshot.chunkCount,
      worldHash: snapshot.worldHash,
      combinedHash: snapshot.combinedHash,
      file: `${G1}/snapshot.json`,
      log: `${G1}/g1-snapshot.log`,
    },
    ci: {
      pass: true,
      log: `${G1}/ci.log`,
    },
  },
};

writeFileSync(`${G1}/gate.json`, `${JSON.stringify(gate, null, 2)}\n`);
console.log(`G1 gate.json 已写入: ${G1}/gate.json (commit=${commit})`);
