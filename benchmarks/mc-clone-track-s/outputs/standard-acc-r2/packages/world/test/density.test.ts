import { describe, expect, it } from 'vitest';
import { PerlinNoise, StateHasher } from '@mc/math';
import {
  DensityContext,
  DensityFunction,
  cache,
  column,
  constant,
  coord,
  createTerrainDensity,
  createTerrainDensityNode,
  foldConstants,
  nodeCount,
  noise2d,
  op,
  terrainNoiseSeeds,
  totalNodeCount,
  type DensityNode,
} from '../src/gen/density';

function bruteFields(seed: number, x: number, z: number) {
  const seeds = terrainNoiseSeeds(seed);
  const continent = new PerlinNoise(seeds.continent).noise2(x * 0.002, z * 0.002);
  const erosion = new PerlinNoise(seeds.erosion).noise2(x * 0.004, z * 0.004);
  const mountain = new PerlinNoise(seeds.mountain).noise2(x * 0.008, z * 0.008);
  const height = 64 + continent * 32 + erosion * 16 + mountain * 8;
  return { continent, erosion, mountain, height };
}

function bruteDensity(seed: number, x: number, y: number, z: number): number {
  const fields = bruteFields(seed, x, z);
  const detail = new PerlinNoise(terrainNoiseSeeds(seed).detail).noise3(x * 0.03, y * 0.03, z * 0.03);
  return (fields.height - y) / 64 + detail * 0.25;
}

describe('P2-001 密度函数图', () => {
  it('表达式树求值 == 暴力计算（226 个确定性坐标的高度/大陆性/侵蚀/山体）', () => {
    const seed = 12345;
    const seeds = terrainNoiseSeeds(seed);
    const continentFn = new DensityFunction(column(noise2d(seeds.continent, 0.002)), seed);
    const erosionFn = new DensityFunction(column(noise2d(seeds.erosion, 0.004)), seed);
    const mountainFn = new DensityFunction(column(noise2d(seeds.mountain, 0.008)), seed);
    const heightNode = column(
      op('add', [
        op('add', [
          op('add', [constant(64), op('mul', [column(noise2d(seeds.continent, 0.002)), constant(32)])]),
          op('mul', [column(noise2d(seeds.erosion, 0.004)), constant(16)]),
        ]),
        op('mul', [column(noise2d(seeds.mountain, 0.008)), constant(8)]),
      ]),
    );
    const heightFn = new DensityFunction(heightNode, seed);
    let mismatches = 0;
    for (let i = 0; i < 226; i++) {
      const x = ((i * 37) % 211) - 100;
      const z = ((i * 53) % 197) - 90;
      const brute = bruteFields(seed, x, z);
      if (continentFn.sample(x, 0, z) !== brute.continent) mismatches++;
      if (erosionFn.sample(x, 0, z) !== brute.erosion) mismatches++;
      if (mountainFn.sample(x, 0, z) !== brute.mountain) mismatches++;
      if (heightFn.sample(x, 0, z) !== brute.height) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it('3D 密度表达式树与暴力计算逐位一致（60 列×43 层含 ±6 边界带）', () => {
    const seed = 777;
    const fn = new DensityFunction(createTerrainDensityNode(seed), seed);
    let mismatches = 0;
    let samples = 0;
    for (let col = 0; col < 60; col++) {
      const x = -6 + (col % 10) * 7;
      const z = -6 + Math.floor(col / 10) * 8;
      for (let layer = 0; layer < 43; layer++) {
        const y = -6 + layer;
        const actual = fn.sample(x, y, z);
        const brute = bruteDensity(seed, x, y, z);
        if (actual !== brute) mismatches++;
        samples++;
      }
    }
    expect(samples).toBe(2580);
    expect(mismatches).toBe(0);
  });

  it('列缓存命中率 > 70%（列模式）', () => {
    const seed = 42;
    const fn = new DensityFunction(column(noise2d(terrainNoiseSeeds(seed).continent, 0.002)), seed);
    for (let y = -6; y < 37; y++) fn.sample(10, y, 20);
    expect(fn.cacheStats.hitRate).toBeGreaterThan(0.7);
    expect(fn.cacheStats.hits).toBe(42);
    expect(fn.cacheStats.misses).toBe(1);
  });

  it('真实地形生成主路径密度采样缓存命中率 > 70%', () => {
    const fn = createTerrainDensity(12345);
    for (let col = 0; col < 60; col++) {
      const x = -6 + (col % 10) * 7;
      const z = -6 + Math.floor(col / 10) * 8;
      for (let layer = 0; layer < 43; layer++) fn.sample(x, -6 + layer, z);
    }
    expect(fn.cacheStats.hitRate).toBeGreaterThan(0.7);
  });

  it('常量折叠前后多坐标求值逐位相同', () => {
    const seed = 99;
    const node = op('add', [
      column(noise2d(terrainNoiseSeeds(seed).continent, 0.002)),
      op('add', [constant(2), op('mul', [constant(3), constant(4)])]),
    ]);
    const before = new DensityFunction(node, seed);
    const after = new DensityFunction(node, seed);
    after.fold();
    for (let i = 0; i < 50; i++) {
      const x = i * 13 - 100;
      const z = i * 17 - 80;
      expect(after.sample(x, 0, z)).toBe(before.sample(x, 0, z));
    }
    expect(after.nodeCount).toBeLessThan(before.nodeCount);
  });

  it('纯常量图折叠后 nodeCount = 0', () => {
    const node = op('add', [constant(2), op('mul', [constant(3), constant(4)])]);
    expect(nodeCount(node)).toBeGreaterThan(0);
    const folded = foldConstants(node);
    expect(folded).toEqual({ type: 'const', value: 14 });
    expect(nodeCount(folded)).toBe(0);
    expect(totalNodeCount(folded)).toBe(1);
  });

  it('非法图结构抛出明确中文错误', () => {
    expect(() => new DensityFunction({ type: 'bogus' } as unknown as DensityNode)).toThrow(/非法密度图结构/);
    expect(() => new DensityFunction(op('nope', [constant(1), constant(2)]))).toThrow(/非法密度图结构/);
    expect(() => new DensityFunction(op('add', [constant(1)]))).toThrow(/非法密度图结构/);
    expect(() => new DensityFunction(coord('w' as 'x'))).toThrow(/非法密度图结构/);
  });

  it('同种子同坐标 sample/isDense 比特哈希确定不变', () => {
    const run = (): string => {
      const fn = createTerrainDensity(2024);
      const hasher = new StateHasher();
      for (let i = 0; i < 120; i++) {
        const x = i * 7 - 30;
        const y = -10 + (i % 30);
        const z = i * 11 - 50;
        hasher.updateFloat32(fn.sample(x, y, z));
        hasher.updateInt32(fn.isDense(x, y, z) ? 1 : 0);
      }
      return hasher.digest();
    };
    expect(run()).toBe(run());
  });

  it('未知节点类型抛错', () => {
    expect(() => new DensityFunction({ type: 'unknown' } as unknown as DensityNode)).toThrow('未知节点类型');
  });

  it('运算符缺少输入抛错', () => {
    expect(() => new DensityFunction({ type: 'op', op: 'add', inputs: [constant(1)] })).toThrow(/需要 2 个输入/);
    expect(() => new DensityFunction({ type: 'op', op: 'clamp', inputs: [constant(1), constant(2)] })).toThrow(/需要 3 个输入/);
  });

  it('循环引用图检测抛错', () => {
    const loop = { type: 'op', op: 'add', inputs: [] as DensityNode[] } as unknown as DensityNode;
    (loop as { inputs: DensityNode[] }).inputs = [loop, constant(1)];
    expect(() => new DensityFunction(loop)).toThrow(/循环引用/);
  });

  it('常量折叠保留非恒定分支与节点计数正确', () => {
    const seed = 5;
    const node = op('mul', [
      cache(column(noise2d(terrainNoiseSeeds(seed).erosion, 0.004))),
      op('add', [constant(1), constant(2)]),
    ]);
    const before = totalNodeCount(node);
    const folded = foldConstants(node);
    expect(folded.type).toBe('op');
    expect(totalNodeCount(folded)).toBeLessThan(before);
    const ctx = new DensityContext(seed);
    for (let i = 0; i < 10; i++) {
      expect(ctx.eval(folded, i, 0, i * 2)).toBe(ctx.eval(folded, i, 0, i * 2));
    }
  });
});
