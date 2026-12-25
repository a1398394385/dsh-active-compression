import { describe, expect, it } from 'vitest';
import { OCEAN_STRUCTURE_PROVIDERS, STRUCTURE_PROVIDERS, WorldGenerator, placeLayout, type StructureProvider, type StructureWorldAccess } from '@mc/world';
import { floorDiv } from '@mc/math';

function countWritesInBounds(generator: WorldGenerator, provider: StructureProvider, seed: number, minX: number, maxX: number, minZ: number, maxZ: number): number {
  const world: StructureWorldAccess = { columnHeight: (x, z) => generator.columnHeight(x, z), biomeAt: (x, z) => generator.biomeAt(x, z) };
  const margin = 64;
  const minRx = floorDiv(minX - margin, 128); const maxRx = floorDiv(maxX + margin, 128);
  const minRz = floorDiv(minZ - margin, 128); const maxRz = floorDiv(maxZ + margin, 128);
  let count = 0;
  for (let rz = minRz; rz <= maxRz; rz++) {
    for (let rx = minRx; rx <= maxRx; rx++) {
      const start = provider.locate(seed, rx, rz, world);
      if (!start) continue;
      const writes = placeLayout(start, world);
      for (const write of writes) {
        if (write.block === 'air') continue;
        if (write.x >= minX && write.x <= maxX && write.z >= minZ && write.z <= maxZ) count++;
      }
    }
  }
  return count;
}

describe('world/structures in world', () => {
  it('4 个种子在 ±256/17×17 区块范围内全部结构类型放置数 >0', () => {
    const generator = new WorldGenerator(20261225);
    const minX = -128; const maxX = 143; const minZ = -128; const maxZ = 143;
    const providers = [...STRUCTURE_PROVIDERS, ...OCEAN_STRUCTURE_PROVIDERS];
    expect(providers).toHaveLength(11);
    for (const seed of [777, 12345, 2024, 99]) {
      for (const provider of providers) {
        const count = countWritesInBounds(generator, provider, seed, minX, maxX, minZ, maxZ);
        expect(count, `${seed}:${provider.type}`).toBeGreaterThan(0);
      }
    }
  }, 60000);

  it('越界区域 200,200 起始点为空且写入 0 方块', () => {
    const generator = new WorldGenerator(20261225);
    const world: StructureWorldAccess = { columnHeight: (x, z) => generator.columnHeight(x, z), biomeAt: (x, z) => generator.biomeAt(x, z) };
    for (const provider of [...STRUCTURE_PROVIDERS, ...OCEAN_STRUCTURE_PROVIDERS]) {
      const start = provider.locate(20261225, 200, 200, world);
      expect(start, provider.type).toBeNull();
      const writes = start ? placeLayout(start, world) : [];
      expect(writes).toHaveLength(0);
    }
  });
});
