import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WorldGenerator } from "@mc/world";

interface Baseline {
  genMs: number;
  lightMs: number;
  meshAvgMs: number;
  surfaceMeshMs: number;
  mergeRatio: number;
  sampleFaces: number;
  sampleQuads: number;
  sections: number;
  sampleChunks: number;
  renderEnv: string;
  chunkHash: string;
  sameSeedHashMatch: boolean;
  repeatability: { genDiffPct: number; meshDiffPct: number; limitPct: number };
}

function loadBaseline(): Baseline {
  return JSON.parse(readFileSync("docs/perf/P2-baseline.json", "utf8")) as Baseline;
}

describe("P2-017 生成性能基线", () => {
  it("P2-baseline.json 字段完整且 genMs≤8、meshAvgMs≤4、sampleChunks≥64", () => {
    const baseline = loadBaseline();
    expect(typeof baseline.genMs).toBe("number");
    expect(typeof baseline.lightMs).toBe("number");
    expect(typeof baseline.meshAvgMs).toBe("number");
    expect(typeof baseline.surfaceMeshMs).toBe("number");
    expect(typeof baseline.mergeRatio).toBe("number");
    expect(typeof baseline.sampleFaces).toBe("number");
    expect(typeof baseline.sampleQuads).toBe("number");
    expect(typeof baseline.sections).toBe("number");
    expect(typeof baseline.sampleChunks).toBe("number");
    expect(typeof baseline.renderEnv).toBe("string");
    expect(baseline.genMs).toBeLessThanOrEqual(8);
    expect(baseline.genMs).toBeGreaterThan(0);
    expect(baseline.meshAvgMs).toBeLessThanOrEqual(4);
    expect(baseline.meshAvgMs).toBeGreaterThan(0);
    expect(baseline.lightMs).toBeGreaterThanOrEqual(0);
    expect(baseline.surfaceMeshMs).toBeGreaterThanOrEqual(0);
    expect(baseline.mergeRatio).toBeGreaterThan(0);
    expect(baseline.sampleFaces).toBeGreaterThan(0);
    expect(baseline.sampleQuads).toBeGreaterThan(0);
    expect(baseline.sections).toBeGreaterThanOrEqual(64);
    expect(baseline.sampleChunks).toBeGreaterThanOrEqual(64);
    expect(baseline.sampleQuads).toBeLessThanOrEqual(baseline.sampleFaces);
    expect(baseline.mergeRatio).toBeCloseTo(baseline.sampleQuads / baseline.sampleFaces, 4);
    expect(baseline.sameSeedHashMatch).toBe(true);
  });

  it("基准可重复（两次预热差异 <5%）且同种子 chunkHash 确定、异种子不同", () => {
    const baseline = loadBaseline();
    expect(baseline.repeatability.genDiffPct).toBeLessThan(5);
    expect(baseline.repeatability.meshDiffPct).toBeLessThan(5);
    expect(baseline.repeatability.limitPct).toBe(5);
    const genA = new WorldGenerator(12345, {});
    const genB = new WorldGenerator(12345, {});
    const hashA = genA.chunkHash(0, 0);
    const hashB = genB.chunkHash(0, 0);
    expect(hashA).toBe(hashB);
    expect(hashA).toBe(baseline.chunkHash);
    expect(hashA).toMatch(/^[0-9a-f]{16}$/);
    const genC = new WorldGenerator(12346, {});
    expect(genC.chunkHash(0, 0)).not.toBe(hashA);
  });
});

