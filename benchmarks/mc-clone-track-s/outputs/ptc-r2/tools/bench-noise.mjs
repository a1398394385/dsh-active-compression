#!/usr/bin/env node
// P1-008 噪声采样基准：独立 Node 进程测量 ≥10 万次 noise2 采样，单次耗时须 < 200ns。
import { writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import { PerlinNoise, SimplexNoise } from '../packages/math/src/noise.ts';

const THRESHOLD_NS = 200;
const SAMPLE_COUNT = 200000;
const ROUNDS = 5;

function measure(label, noise) {
  for (let i = 0; i < 20000; i++) noise.noise2(i * 0.01, i * 0.013);
  const perRound = [];
  let checksum = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const start = process.hrtime.bigint();
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      checksum += noise.noise2((i + round * 17) * 0.01, (i + round * 13) * 0.013);
    }
    const elapsedNs = Number(process.hrtime.bigint() - start);
    perRound.push(elapsedNs / SAMPLE_COUNT);
  }
  const nsPerSample = perRound.reduce((a, b) => a + b, 0) / perRound.length;
  const result = { label, sampleCount: SAMPLE_COUNT, rounds: ROUNDS, nsPerSample: Number(nsPerSample.toFixed(2)), perRoundNs: perRound.map((v) => Number(v.toFixed(2))), pass: nsPerSample < THRESHOLD_NS, checksum: Number(checksum.toFixed(6)) };
  console.log(`${label}: nsPerSample=${result.nsPerSample}ns threshold=${THRESHOLD_NS}ns pass=${result.pass}`);
  return result;
}

const perlin = measure('perlin2', new PerlinNoise(2026));
const simplex = measure('simplex2', new SimplexNoise(2026));
const overallMaxNs = Math.max(perlin.nsPerSample, simplex.nsPerSample);
const report = {
  task: 'P1-008',
  metric: 'noise2NanosecondsPerSample',
  thresholdNs: THRESHOLD_NS,
  sampleCount: SAMPLE_COUNT,
  rounds: ROUNDS,
  perlin,
  simplex,
  overallMaxNs,
  pass: overallMaxNs < THRESHOLD_NS,
  nodeVersion: process.version,
  cpu: os.cpus()[0]?.model ?? 'unknown',
  command: 'node tools/bench-noise.mjs',
  timestamp: new Date().toISOString(),
};
mkdirSync('docs/perf', { recursive: true });
writeFileSync('docs/perf/P1-008-noise.json', JSON.stringify(report, null, 2) + '\n');
console.log(`overallMaxNs=${overallMaxNs.toFixed(2)}ns pass=${report.pass}`);
process.exit(report.pass ? 0 : 1);
