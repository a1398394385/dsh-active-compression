import { describe, expect, it } from "vitest";
import { SEA_LEVEL } from "@mc/core";
import { PerlinNoise, SimplexNoise, StateHasher } from "@mc/math";
import {
  DensityGraph,
  TERRAIN_FORMULA,
  TerrainDensitySampler,
  cacheHitRate,
  countNodes,
  createEvalContext,
  evaluateDensity,
  resetEvalContext,
  terrainNoiseSeed,
  validateDensityNode,
  type DensityNode,
  WorldGenerator,
} from "@mc/world";

const SEED = 12345;
const f = TERRAIN_FORMULA;

function noise2(x: number, z: number, salt: number, frequency: number): number {
  return new PerlinNoise(terrainNoiseSeed(SEED, salt)).noise2(x * frequency, z * frequency);
}

function bruteFactors(x: number, z: number): {
  continentalness: number;
  erosion: number;
  mountain: number;
  height: number;
} {
  const continentalness =
    noise2(x, z, f.contSaltA, f.contFreqA) * f.contAmpA +
    noise2(x, z, f.contSaltB, f.contFreqB) * f.contAmpB;
  const erosion = noise2(x, z, f.erosionSalt, f.erosionFreq) * f.erosionAmp + f.erosionOffset;
  const mountain = Math.max(
    0,
    noise2(x, z, f.mountainSaltA, f.mountainFreqA) * f.mountainAmpA +
      noise2(x, z, f.mountainSaltB, f.mountainFreqB) * f.mountainAmpB,
  );
  const base = SEA_LEVEL + continentalness * f.heightContAmp;
  const withErosion = base + erosion * f.heightErosionAmp;
  const withMountain =
    mountain * f.heightMountainAmp + noise2(x, z, f.fineSalt, f.fineFreq) * f.fineAmp;
  const height = withErosion + withMountain;
  return { continentalness, erosion, mountain, height };
}

function bruteDensity(x: number, y: number, z: number): number {
  const { height } = bruteFactors(x, z);
  const n3 = new SimplexNoise(terrainNoiseSeed(SEED, f.densitySalt)).noise3(
    x * f.densityFreq,
    y * f.densityFreq,
    z * f.densityFreq,
  );
  return height - y + n3 * f.densityAmp;
}

function graphFor(seed: number): TerrainDensitySampler {
  return new TerrainDensitySampler(seed);
}

describe("P2-001 密度函数图", () => {
  it("表达式树与暴力计算逐位一致（2D 226 坐标）", () => {
    const sampler = graphFor(SEED);
    const graphs = {
      continentalness: new DensityGraph(sampler.factors.continentalness),
      erosion: new DensityGraph(sampler.factors.erosion),
      mountain: new DensityGraph(sampler.factors.mountain),
      height: sampler.heightGraph,
    };
    const ctx = createEvalContext();
    let mismatches = 0;
    for (let i = 0; i < 226; i++) {
      const x = ((i * 73 + 17) % 193) - 96;
      const z = ((i * 131 + 29) % 181) - 90;
      const brute = bruteFactors(x, z);
      if (!Object.is(graphs.continentalness.sample(x, 0, z, ctx), brute.continentalness)) mismatches++;
      if (!Object.is(graphs.erosion.sample(x, 0, z, ctx), brute.erosion)) mismatches++;
      if (!Object.is(graphs.mountain.sample(x, 0, z, ctx), brute.mountain)) mismatches++;
      if (!Object.is(graphs.height.sample(x, 0, z, ctx), brute.height)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("3D 密度 60 列×43 层含 ±6 边界带逐位一致", () => {
    const sampler = graphFor(SEED);
    const ctx = createEvalContext();
    const columns: Array<[number, number]> = [];
    for (let i = 0; i < 60; i++) {
      columns.push([(i % 12) - 6, Math.floor(i / 12) * 3 - 6]);
    }
    const ys: number[] = [];
    for (let i = 0; i < 43; i++) ys.push(-12 + i * 3);
    let mismatches = 0;
    let checked = 0;
    for (const [x, z] of columns) {
      for (const y of ys) {
        const actual = sampler.densityGraph.sample(x, y, z, ctx);
        const brute = bruteDensity(x, y, z);
        checked++;
        if (!Object.is(actual, brute)) mismatches++;
      }
    }
    expect(checked).toBe(60 * 43);
    expect(mismatches).toBe(0);
  });

  it("列模式缓存命中率 > 70%", () => {
    const sampler = graphFor(SEED);
    const ctx = createEvalContext();
    for (let y = 0; y < 128; y++) {
      sampler.sampleHeight(12, -7, ctx);
    }
    const rate = cacheHitRate(ctx);
    expect(ctx.hits).toBeGreaterThan(0);
    expect(rate).toBeGreaterThan(0.7);
  });

  it("真实地形生成主路径缓存命中率 > 70%", () => {
    const generator = new WorldGenerator(SEED);
    generator.generateChunk(0, 0);
    const stats = generator.lastCacheStats();
    expect(stats.hits).toBeGreaterThan(0);
    expect(stats.hitRate).toBeGreaterThan(0.7);
  });

  it("常量折叠前后多坐标求值逐位相同", () => {
    const sampler = graphFor(SEED);
    const raw = new DensityGraph(sampler.factors.height, { fold: false });
    const folded = new DensityGraph(sampler.factors.height, { fold: true });
    expect(raw.nodeCount).toBeGreaterThan(0);
    expect(folded.nodeCount).toBeLessThanOrEqual(raw.nodeCount);
    for (let i = 0; i < 64; i++) {
      const x = i * 3 - 90;
      const z = i * 5 - 120;
      expect(Object.is(folded.sample(x, 0, z), raw.sample(x, 0, z))).toBe(true);
    }
  });

  it("纯常量图折叠后 nodeCount = 0", () => {
    const pure: DensityNode = {
      type: "add",
      left: { type: "mul", left: { type: "constant", value: 2 }, right: { type: "constant", value: 3 } },
      right: { type: "constant", value: 4 },
    };
    expect(countNodes(pure)).toBe(2);
    const raw = new DensityGraph(pure, { fold: false });
    const folded = new DensityGraph(pure, { fold: true });
    expect(raw.nodeCount).toBe(2);
    expect(folded.nodeCount).toBe(0);
    for (let i = 0; i < 5; i++) {
      expect(folded.sample(i, -i, i * 2)).toBe(10);
      expect(raw.sample(i, -i, i * 2)).toBe(10);
    }
  });

  it("非法密度图抛明确中文错误", () => {
    const cyclic: Record<string, unknown> = { type: "add" };
    cyclic.left = cyclic;
    cyclic.right = { type: "constant", value: 1 };
    const bad: unknown[] = [
      null,
      {},
      { type: "constant", value: Number.NaN },
      { type: "constant", value: Number.POSITIVE_INFINITY },
      { type: "coord", axis: "w" },
      { type: "noise2d", seed: 1, frequency: 0 },
      { type: "noise2d", seed: 1.5, frequency: 0.1 },
      { type: "add", left: { type: "constant", value: 1 } },
      { type: "clamp", input: { type: "constant", value: 1 }, min: 3, max: 2 },
      { type: "unknown-op" },
      cyclic,
    ];
    for (const node of bad) {
      expect(() => validateDensityNode(node)).toThrow(/非法密度图/);
      expect(() => new DensityGraph(node as DensityNode)).toThrow(/非法密度图/);
    }
  });

  it("同种子同坐标 sample/isDense 比特哈希确定不变", () => {
    const run = (seed: number): string => {
      const sampler = graphFor(seed);
      const hasher = new StateHasher();
      for (let i = 0; i < 40; i++) {
        const x = i * 7 - 130;
        const y = -40 + i * 4;
        const z = i * 11 - 210;
        const ctx = createEvalContext();
        hasher.updateFloat32(sampler.sampleHeight(x, z, ctx));
        hasher.updateFloat32(sampler.sampleDensity(x, y, z, ctx));
        hasher.updateUint32(sampler.isDense(x, y, z, ctx) ? 1 : 0);
      }
      return hasher.digest();
    };
    const a1 = run(SEED);
    const a2 = run(SEED);
    const b = run(SEED + 1);
    expect(a1).toBe(a2);
    expect(a1).toHaveLength(16);
    expect(a1).not.toBe(b);
  });

  it("evaluateDensity 缓存开关结果逐位一致", () => {
    const sampler = graphFor(SEED);
    const shared = createEvalContext();
    for (let i = 0; i < 20; i++) {
      const x = i * 5;
      const y = -20 + i * 3;
      const z = -i * 4;
      const withCache = evaluateDensity(sampler.factors.density3d, shared, x, y, z);
      const fresh = evaluateDensity(sampler.factors.density3d, createEvalContext(), x, y, z);
      expect(Object.is(withCache, fresh)).toBe(true);
    }
  });

  it("clamp/min/max 节点求值正确", () => {
    const graph = new DensityGraph({
      type: "add",
      left: { type: "clamp", input: { type: "coord", axis: "x" }, min: 0, max: 10 },
      right: {
        type: "max",
        left: { type: "min", left: { type: "coord", axis: "z" }, right: { type: "constant", value: 2 } },
        right: { type: "constant", value: -1 },
      },
    });
    expect(graph.sample(-5, 0, 7)).toBe(2);
    expect(graph.sample(20, 0, 1)).toBe(11);
    expect(graph.sample(5, 0, -3)).toBe(4);
  });

  it("resetEvalContext 清空缓存与计数", () => {
    const sampler = graphFor(SEED);
    const ctx = createEvalContext();
    sampler.sampleHeight(1, 2, ctx);
    sampler.sampleHeight(1, 2, ctx);
    expect(ctx.hits).toBeGreaterThan(0);
    expect(ctx.cache.size).toBeGreaterThan(0);
    resetEvalContext(ctx);
    expect(ctx.hits).toBe(0);
    expect(ctx.misses).toBe(0);
    expect(ctx.cache.size).toBe(0);
  });

  it("不同种子改变地形密度输出", () => {
    const a = graphFor(SEED);
    const b = graphFor(SEED + 99);
    const ca = createEvalContext();
    const cb = createEvalContext();
    let differences = 0;
    for (let i = 0; i < 30; i++) {
      const x = i * 13;
      const z = i * 17;
      if (!Object.is(a.sampleDensity(x, 20, z, ca), b.sampleDensity(x, 20, z, cb))) differences++;
    }
    expect(differences).toBeGreaterThan(20);
  });
});
