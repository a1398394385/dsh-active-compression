import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { SimplexNoise } from '../src/noise';

describe('噪声性能基准', () => {
  it('noise2 单次采样耗时 < 200ns（≥10 万次采样）', () => {
    const noise = new SimplexNoise(123);
    let sink = 0;
    for (let i = 0; i < 50000; i++) sink += noise.noise2(i * 0.01, i * 0.013);
    const samples = 200000;
    const started = performance.now();
    for (let i = 0; i < samples; i++) sink += noise.noise2(i * 0.01, i * 0.013);
    const elapsedMs = performance.now() - started;
    const nsPerSample = (elapsedMs * 1e6) / samples;
    const result = {
      task: 'P1-008',
      benchmark: 'SimplexNoise.noise2',
      samples,
      warmupSamples: 50000,
      elapsedMs: Number(elapsedMs.toFixed(3)),
      nsPerSample: Number(nsPerSample.toFixed(2)),
      thresholdNs: 200,
      pass: nsPerSample < 200,
      node: process.version,
      cpu: cpus()[0]?.model ?? 'unknown',
      date: new Date().toISOString(),
    };
    mkdirSync('docs/perf', { recursive: true });
    writeFileSync('docs/perf/P1-008-noise.json', `${JSON.stringify(result, null, 2)}\n`);
    writeFileSync(
      'docs/perf/P1-008-noise.md',
      [
        '# P1-008 噪声确定性与性能基准',
        '',
        `- 基准：${result.benchmark}，采样 ${result.samples} 次（预热 ${result.warmupSamples} 次）`,
        `- 实测：${result.elapsedMs}ms / ${result.samples} = ${result.nsPerSample}ns/次（阈值 < 200ns）`,
        `- 环境：Node ${result.node} / ${result.cpu}`,
        `- 结论：${result.pass ? 'PASS' : 'FAIL'}`,
        '',
        '复测命令：`pnpm exec vitest run packages/math/test/noise-perf.test.ts --maxWorkers=1`',
      ].join('\n') + '\n',
    );
    expect(Number.isFinite(sink)).toBe(true);
    expect(nsPerSample).toBeLessThan(200);
  }, 30000);
});
