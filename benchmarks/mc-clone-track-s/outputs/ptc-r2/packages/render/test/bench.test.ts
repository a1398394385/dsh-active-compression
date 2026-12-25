import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('render/bench baseline', () => {
  it('P2-baseline.json 字段完整且满足硬上限与重复性/确定性', () => {
    const baseline = JSON.parse(readFileSync('docs/perf/P2-baseline.json', 'utf8')) as Record<string, unknown>;
    for (const field of ['genMs', 'lightMs', 'meshAvgMs', 'surfaceMeshMs', 'mergeRatio', 'sampleFaces', 'sampleQuads', 'sections', 'sampleChunks', 'renderEnv']) {
      expect(baseline[field], field).not.toBeUndefined();
    }
    expect(baseline.genMs as number).toBeGreaterThan(0);
    expect(baseline.genMs as number).toBeLessThanOrEqual(8);
    expect(baseline.meshAvgMs as number).toBeGreaterThan(0);
    expect(baseline.meshAvgMs as number).toBeLessThanOrEqual(4);
    expect(baseline.sampleChunks as number).toBeGreaterThanOrEqual(64);
    expect(baseline.sections as number).toBeGreaterThanOrEqual(64);
    expect(baseline.sampleQuads as number).toBeLessThan(baseline.sampleFaces as number);
    const repeat = baseline.repeat as { diffPct: number };
    expect(repeat.diffPct).toBeLessThan(5);
    const deterministic = baseline.deterministic as { stable: boolean; seedSensitive: boolean };
    expect(deterministic.stable).toBe(true);
    expect(deterministic.seedSensitive).toBe(true);
  });
});
