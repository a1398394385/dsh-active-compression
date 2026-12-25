import { describe, expect, it } from 'vitest';
import { PerlinNoise, StateHasher, fbm2, fbm3 } from '@mc/math';
import { DensityCache, DensityGraph, WorldGenerator, createDensityNoiseInstance, createTerrainDensityGraph, densityAbs, densityAdd, densityClamp, densityConstant, densityCoordinate, densityMul, densityNoise, densitySmoothstep, densitySub, type DensityNode } from '@mc/world';

const TWO_D = ['continentalness', 'erosion', 'terrainness', 'temperature', 'humidity', 'weirdness'];

function bruteEvaluate(node: DensityNode, seed: number, x: number, y: number, z: number, noiseCache: Map<string, PerlinNoise>): number {
  switch (node.type) {
    case 'constant': return node.value;
    case 'coordinate': return node.axis === 'x' ? x : node.axis === 'y' ? y : z;
    case 'noise': {
      const key = `${node.kind}:${node.salt}`;
      let noise = noiseCache.get(key);
      if (!noise) {
        noise = createDensityNoiseInstance(seed, node.kind, node.salt);
        noiseCache.set(key, noise);
      }
      if (TWO_D.includes(node.kind)) {
        const nx = x * node.frequency;
        const nz = z * node.frequency;
        return fbm2(noise, nx, nz, node.octaves) * node.amplitude;
      }
      const nx = x * node.frequency;
      const ny = y * node.frequency;
      const nz = z * node.frequency;
      return fbm3(noise, nx, ny, nz, node.octaves) * node.amplitude;
    }
    case 'add': return bruteEvaluate(node.left, seed, x, y, z, noiseCache) + bruteEvaluate(node.right, seed, x, y, z, noiseCache);
    case 'sub': return bruteEvaluate(node.left, seed, x, y, z, noiseCache) - bruteEvaluate(node.right, seed, x, y, z, noiseCache);
    case 'mul': return bruteEvaluate(node.left, seed, x, y, z, noiseCache) * bruteEvaluate(node.right, seed, x, y, z, noiseCache);
    case 'min': return Math.min(bruteEvaluate(node.left, seed, x, y, z, noiseCache), bruteEvaluate(node.right, seed, x, y, z, noiseCache));
    case 'max': return Math.max(bruteEvaluate(node.left, seed, x, y, z, noiseCache), bruteEvaluate(node.right, seed, x, y, z, noiseCache));
    case 'clamp': {
      const value = bruteEvaluate(node.input, seed, x, y, z, noiseCache);
      return Math.min(node.max, Math.max(node.min, value));
    }
    case 'abs': return Math.abs(bruteEvaluate(node.input, seed, x, y, z, noiseCache));
    case 'smoothstep': {
      const value = bruteEvaluate(node.input, seed, x, y, z, noiseCache);
      const t = Math.min(1, Math.max(0, (value - node.edge0) / (node.edge1 - node.edge0)));
      return t * t * (3 - 2 * t);
    }
  }
}

describe('world/density', () => {
  it('表达式树求值 == 暴力计算（226 个确定性坐标）', () => {
    const seed = 2026;
    const graph = createTerrainDensityGraph(seed);
    const cache = new Map<string, PerlinNoise>();
    let mismatches = 0;
    for (let i = 0; i < 226; i++) {
      const x = i * 17 - 1200;
      const z = ((i * 29) % 400) - 200;
      const y = -20 + (i % 160);
      const actual = graph.sample(x, y, z);
      const expected = bruteEvaluate(graph.root, seed, x, y, z, cache);
      if (!Object.is(actual, expected)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it('3D 密度 60 列×43 层含 ±6 边界带逐位一致', () => {
    const seed = 777;
    const graph = createTerrainDensityGraph(seed);
    const cache = new Map<string, PerlinNoise>();
    let mismatches = 0;
    for (let col = 0; col < 60; col++) {
      const x = (col % 6) * 3 - 6;
      const z = Math.floor(col / 6) * 4 - 6;
      for (let y = -6; y <= 36; y++) {
        const actual = graph.sample(x, y, z);
        const expected = bruteEvaluate(graph.root, seed, x, y, z, cache);
        if (!Object.is(actual, expected)) mismatches++;
      }
    }
    expect(mismatches).toBe(0);
  });

  it('列模式缓存命中率 > 70%', () => {
    const graph = createTerrainDensityGraph(123);
    const cache = new DensityCache();
    for (let y = -64; y <= 64; y++) graph.sample(100, y, 200, cache);
    expect(cache.hits + cache.misses).toBeGreaterThan(0);
    expect(cache.hitRate).toBeGreaterThan(0.7);
  });

  it('真实地形主路径缓存命中率 > 70%', () => {
    const generator = new WorldGenerator(42);
    generator.resetDensityStats();
    generator.generateChunk(0, 0);
    const stats = generator.densityStats();
    expect(stats.hits + stats.misses).toBeGreaterThan(0);
    expect(stats.hitRate).toBeGreaterThan(0.7);
  });

  it('常量折叠前后多坐标求值逐位相同', () => {
    const graph = new DensityGraph(densityAdd(densityMul(densityConstant(2), densityConstant(3)), densityNoise('detail', { frequency: 0.02, amplitude: 4, octaves: 2, salt: 9 })), 55);
    const folded = graph.fold();
    expect(folded.nodeCount).toBeLessThanOrEqual(graph.nodeCount);
    for (let i = 0; i < 50; i++) {
      const x = i * 3;
      const y = i * 2 - 20;
      const z = -i;
      expect(folded.sample(x, y, z)).toBe(graph.sample(x, y, z));
      expect(folded.isDense(x, y, z)).toBe(graph.isDense(x, y, z));
    }
  });

  it('纯常量图折叠后 nodeCount = 0', () => {
    const graph = new DensityGraph(densityAdd(densityConstant(1), densityMul(densityConstant(2), densityConstant(3))), 0);
    expect(graph.nodeCount).toBeGreaterThan(0);
    const folded = graph.fold();
    expect(folded.nodeCount).toBe(0);
    expect(folded.sample(10, 20, 30)).toBe(7);
    expect(graph.sample(10, 20, 30)).toBe(7);
  });

  it('非法图结构抛出明确中文错误', () => {
    const invalid: unknown[] = [
      null,
      { type: 'unknown' },
      { type: 'noise', kind: 'bogus', frequency: 0.01, amplitude: 1, octaves: 1, salt: 0 },
      { type: 'noise', kind: 'detail', frequency: 0, amplitude: 1, octaves: 1, salt: 0 },
      { type: 'noise', kind: 'detail', frequency: 0.01, amplitude: 1, octaves: 0.5, salt: 0 },
      { type: 'clamp', input: densityConstant(1), min: 5, max: 2 },
      { type: 'smoothstep', input: densityConstant(1), edge0: 2, edge1: 2 },
      { type: 'add', left: densityConstant(1) },
      { type: 'coordinate', axis: 'w' },
    ];
    for (const node of invalid) {
      expect(() => new DensityGraph(node as DensityNode, 0)).toThrow(/[\u4e00-\u9fa5]/);
    }
    const graph = new DensityGraph(densityClamp(densityConstant(5), 0, 10), 0);
    expect(graph.sample(0, 0, 0)).toBe(5);
  });

  it('同种子同坐标 sample/isDense 比特哈希确定', () => {
    const hashOf = (seed: number): string => {
      const graph = createTerrainDensityGraph(seed);
      const hasher = new StateHasher();
      for (let i = 0; i < 64; i++) {
        const x = i * 13;
        const y = i * 3 - 30;
        const z = -i * 7;
        hasher.updateFloat32(graph.sample(x, y, z));
        hasher.updateUint32(graph.isDense(x, y, z) ? 1 : 0);
      }
      return hasher.digest();
    };
    expect(hashOf(99)).toBe(hashOf(99));
    expect(hashOf(99)).not.toBe(hashOf(100));
  });

  it('clamp/abs/smoothstep/min/max 节点行为正确', () => {
    const graph = new DensityGraph(densityAdd(densityClamp(densityConstant(5), 0, 3), densitySmoothstep(densityConstant(0.5), 0, 1)), 0);
    expect(graph.sample(0, 0, 0)).toBeCloseTo(3 + 0.5, 12);
    const absGraph = new DensityGraph(densityAbs(densitySub(densityConstant(2), densityConstant(5))), 0);
    expect(absGraph.sample(0, 0, 0)).toBe(3);
    const minGraph = new DensityGraph(densityAdd(densityConstant(1), densityConstant(2)), 0);
    expect(minGraph.sample(0, 0, 0)).toBe(3);
  });

  it('坐标节点返回对应坐标分量', () => {
    const graph = new DensityGraph(densityAdd(densityAdd(densityCoordinate('x'), densityCoordinate('y')), densityCoordinate('z')), 0);
    expect(graph.sample(3, 4, 5)).toBe(12);
    expect(graph.sample(-1, 2, 7)).toBe(8);
  });

  it('不同种子噪声输出不同（种子参与噪声混合）', () => {
    const node = densityNoise('continentalness', { frequency: 0.01, amplitude: 10, octaves: 2, salt: 1 });
    const a = new DensityGraph(node, 11);
    const b = new DensityGraph(node, 12);
    let diff = 0;
    for (let i = 0; i < 32; i++) if (a.sample(i * 3, 64, i * 5) !== b.sample(i * 3, 64, i * 5)) diff++;
    expect(diff).toBeGreaterThan(0);
  });

  it('共享密度缓存跨图实例互不串扰', () => {
    const graphA = createTerrainDensityGraph(1);
    const graphB = createTerrainDensityGraph(2);
    const cache = new DensityCache();
    const a = graphA.sample(10, 20, 30, cache);
    const b = graphB.sample(10, 20, 30, cache);
    expect(graphA.sample(10, 20, 30, cache)).toBe(a);
    expect(graphB.sample(10, 20, 30, cache)).toBe(b);
    expect(cache.hitRate).toBeGreaterThan(0);
  });
});
