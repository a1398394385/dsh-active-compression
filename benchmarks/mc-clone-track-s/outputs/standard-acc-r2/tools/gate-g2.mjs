#!/usr/bin/env node
import { spawnSync, execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const G2 = 'docs/evidence/phase-gates/G2';
mkdirSync(G2, { recursive: true });
const env = { ...process.env, NO_PROXY: '*', no_proxy: '*' };

function run(label, cmd, args, logFile) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', env });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  writeFileSync(`${G2}/${logFile}`, `$ ${label}\n${output}\nexit=${result.status}\n`);
  if (result.status !== 0) {
    console.error(`G2 步骤失败: ${label} (exit=${result.status})，详见 ${G2}/${logFile}`);
    process.exit(1);
  }
  console.log(`✓ ${label}`);
  return { cmd: label, exit: result.status, log: `${G2}/${logFile}`, output };
}

const commands = [];
const steps = [
  ['pnpm run ci', 'pnpm', ['run', 'ci'], 'ci.log'],
  ['no_proxy=\'*\' node tools/parity.mjs', 'node', ['tools/parity.mjs'], 'parity.log'],
  ['no_proxy=\'*\' node tools/visual.mjs', 'node', ['tools/visual.mjs'], 'visual.log'],
  ['no_proxy=\'*\' node tools/view8-check.mjs', 'node', ['tools/view8-check.mjs'], 'view8.log'],
  ['no_proxy=\'*\' node tools/g2-evidence.mjs', 'node', ['tools/g2-evidence.mjs'], 'gl-webgl.log'],
  ['node tools/p2-report.mjs', 'node', ['tools/p2-report.mjs'], 'p2-report.log'],
];
for (const [label, cmd, args, logFile] of steps) {
  const r = run(label, cmd, args, logFile);
  commands.push({ cmd: label, exit: r.exit, log: r.log });
}

const baseline = JSON.parse(readFileSync('docs/perf/P2-baseline.json', 'utf8'));
const parity = JSON.parse(readFileSync('docs/perf/P2-022-greedy-parity.json', 'utf8'));
const gl = JSON.parse(readFileSync(`${G2}/gl-evidence.json`, 'utf8'));
const perf = JSON.parse(readFileSync('docs/perf/P2-033.json', 'utf8'));
const commit = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();

const pass =
  baseline.pass === true &&
  baseline.genMs <= 8 &&
  baseline.meshAvgMs <= 4 &&
  baseline.sampleChunks >= 64 &&
  parity.pass === true &&
  parity.maxDiffPct <= 1.0 &&
  parity.greedyQuads < parity.plainQuads &&
  gl.pass === true &&
  gl.glErrorInit === 0 &&
  gl.glErrorAfterScenes === 0 &&
  gl.shaderErrors === 0 &&
  gl.sceneRerunMaxDiffPct < 0.5 &&
  perf.pass === true &&
  (gl.renderEnv === 'gpu' ? gl.fps >= 59.5 && gl.bootMs < 3000 : gl.frameMs < 500 && gl.bootMs < 5000);

const gate = {
  gate: 'G2',
  phase: 'P2',
  status: pass ? 'PASS' : 'FAIL',
  date: new Date().toISOString(),
  commit,
  renderEnv: gl.renderEnv,
  renderer: gl.renderer,
  resolution: gl.resolution,
  genMs: baseline.genMs,
  meshAvgMs: baseline.meshAvgMs,
  sampleChunks: baseline.sampleChunks,
  maxDiffPct: parity.maxDiffPct,
  greedyQuads: parity.greedyQuads,
  plainQuads: parity.plainQuads,
  fps: gl.fps,
  bootMs: gl.bootMs,
  p95Ms: gl.p95Ms,
  webgl2: gl.webgl2,
  glVersion: gl.glVersion,
  shaderErrors: gl.shaderErrors,
  glError: gl.glErrorInit,
  sceneRerunMaxDiffPct: gl.sceneRerunMaxDiffPct,
  screenshots: gl.screenshots,
  metrics: {
    genMs: baseline.genMs,
    meshAvgMs: baseline.meshAvgMs,
    sampleChunks: baseline.sampleChunks,
    fps: gl.fps,
    bootMs: gl.bootMs,
    p95Ms: gl.p95Ms,
    maxDiffPct: parity.maxDiffPct,
  },
  commands,
  checks: {
    ci: { pass: true, log: `${G2}/ci.log` },
    parity: {
      pass: parity.pass === true,
      maxDiffPct: parity.maxDiffPct,
      greedyQuads: parity.greedyQuads,
      plainQuads: parity.plainQuads,
      cameras: Array.isArray(parity.cameras) ? parity.cameras.length : parity.cameras,
      report: 'docs/perf/P2-022-greedy-parity.json',
      log: `${G2}/parity.log`,
    },
    visual: { pass: true, log: `${G2}/visual.log` },
    view8: { pass: perf.view8?.pass === true, report: 'docs/evidence/p2/p2-033-view8.json', log: `${G2}/view8.log` },
    webgl: {
      pass: gl.pass === true,
      webgl2: gl.webgl2,
      glVersion: gl.glVersion,
      glError: gl.glErrorInit,
      glErrorAfterScenes: gl.glErrorAfterScenes,
      shaderErrors: gl.shaderErrors,
      renderEnv: gl.renderEnv,
      renderer: gl.renderer,
      fps: gl.fps,
      bootMs: gl.bootMs,
      p95Ms: gl.p95Ms,
      sixSceneRerunMaxDiffPct: gl.sceneRerunMaxDiffPct,
      evidence: `${G2}/gl-evidence.json`,
      log: `${G2}/gl-webgl.log`,
    },
    performance: {
      pass: perf.pass === true,
      report: 'docs/perf/P2-033.json',
      baseline: 'docs/perf/P2-baseline.json',
      md: 'docs/perf/P2.md',
      log: `${G2}/p2-report.log`,
    },
  },
};
writeFileSync(`${G2}/gate.json`, `${JSON.stringify(gate, null, 2)}\n`);
console.log(`G2 gate.json 已写入: ${G2}/gate.json (status=${gate.status}, commit=${commit})`);
if (!pass) process.exit(1);
