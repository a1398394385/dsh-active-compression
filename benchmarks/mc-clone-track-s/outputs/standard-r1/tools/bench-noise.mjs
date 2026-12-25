#!/usr/bin/env node
// P1-008 噪声性能基准：独立无 coverage 进程，记录 ≥10 万次 noise2 采样单次耗时。
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import { PerlinNoise, SimplexNoise } from "../packages/math/src/noise.ts";

const ROUNDS = 5;
const SAMPLES = 200000;
const thresholdNs = 200;

function bench(label, noise) {
  for (let i = 0; i < 20000; i++) noise.noise2(i * 0.01, i * 0.013);
  let totalNs = 0;
  let minNs = Infinity;
  for (let round = 0; round < ROUNDS; round++) {
    let checksum = 0;
    const start = process.hrtime.bigint();
    for (let i = 0; i < SAMPLES; i++) {
      checksum += noise.noise2(i * 0.01, i * 0.013);
    }
    const elapsedNs = Number(process.hrtime.bigint() - start);
    totalNs += elapsedNs;
    minNs = Math.min(minNs, elapsedNs);
    if (!Number.isFinite(checksum)) throw new Error(`${label} 采样产生非有限值`);
  }
  const meanNs = totalNs / (ROUNDS * SAMPLES);
  const bestNs = minNs / SAMPLES;
  console.log(
    `${label} noise2: ${SAMPLES} samples × ${ROUNDS} rounds, mean=${meanNs.toFixed(2)}ns/sample, best=${bestNs.toFixed(2)}ns/sample`,
  );
  return { meanNs: Number(meanNs.toFixed(2)), bestNs: Number(bestNs.toFixed(2)) };
}

const cpu = os.cpus()[0]?.model ?? "unknown";
console.log(`node=${process.version} cpu=${cpu}`);
const perlin = bench("PerlinNoise(1234)", new PerlinNoise(1234));
const simplex = bench("SimplexNoise(99)", new SimplexNoise(99));
const worstNs = Math.max(perlin.meanNs, simplex.meanNs);
const result = {
  task: "P1-008",
  metric: "noise2 ns/sample",
  samplesPerRound: SAMPLES,
  rounds: ROUNDS,
  thresholdNs,
  perlinNsPerSample: perlin.meanNs,
  simplexNsPerSample: simplex.meanNs,
  perlinBestNs: perlin.bestNs,
  simplexBestNs: simplex.bestNs,
  worstMeanNs: worstNs,
  pass: worstNs < thresholdNs,
  node: process.version,
  cpu,
  command: "node tools/bench-noise.mjs",
};
mkdirSync("docs/perf", { recursive: true });
writeFileSync("docs/perf/P1-008-noise.json", JSON.stringify(result, null, 2) + "\n");
console.log(`P1-008 noise bench ${result.pass ? "PASS" : "FAIL"}: worstMeanNs=${worstNs} (<${thresholdNs})`);
if (!result.pass) process.exit(1);

