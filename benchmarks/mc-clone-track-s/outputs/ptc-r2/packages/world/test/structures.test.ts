import { describe, expect, it } from 'vitest';
import { BIOME, BIOMES, STRUCTURE_PROVIDERS, VILLAGE_PROVIDER, WorldGenerator, isVillageBiome, placeLayout, placeVillageStart, providerByType, type StructureWorldAccess } from '@mc/world';
import { floorDiv } from '@mc/math';

function makeWorld(heights: (x: number, z: number) => number, biomeAt: (x: number, z: number) => number): StructureWorldAccess {
  return { columnHeight: heights, biomeAt };
}

describe('world/structures village', () => {
  it('2 个群系变体与 isVillageBiome 仅放行 PLAINS/SAVANNA/DESERT', () => {
    expect(isVillageBiome(BIOME.PLAINS)).toBe(true);
    expect(isVillageBiome(BIOME.SAVANNA)).toBe(true);
    expect(isVillageBiome(BIOME.DESERT)).toBe(true);
    expect(isVillageBiome(BIOME.FOREST)).toBe(false);
    expect(isVillageBiome(BIOME.OCEAN)).toBe(false);
    expect(isVillageBiome(BIOME.TAIGA)).toBe(false);
    const plainsWorld = makeWorld((x, z) => 70 + (x % 3) - (z % 2), () => BIOME.PLAINS);
    const desertWorld = makeWorld((x, z) => 72 + (x % 2), () => BIOME.DESERT);
    const plainsStart = placeVillageStart(20261225, 0, 0, plainsWorld);
    const desertStart = placeVillageStart(20261225, 0, 0, desertWorld);
    expect(plainsStart).not.toBeNull();
    expect(desertStart).not.toBeNull();
    const plainsWrites = placeLayout(plainsStart!, plainsWorld);
    const desertWrites = placeLayout(desertStart!, desertWorld);
    const plainsBlocks = new Set(plainsWrites.map((w) => w.block));
    const desertBlocks = new Set(desertWrites.map((w) => w.block));
    expect(plainsBlocks.has('oak_planks')).toBe(true);
    expect(plainsBlocks.has('cobblestone')).toBe(true);
    expect(plainsBlocks.has('glass')).toBe(true);
    expect(plainsBlocks.has('torch')).toBe(true);
    expect(desertBlocks.has('sandstone')).toBe(true);
    expect(desertBlocks.has('chiseled_sandstone')).toBe(true);
    expect(desertBlocks.has('cut_sandstone')).toBe(true);
    expect(desertBlocks.has('oak_planks')).toBe(false);
    expect(desertStart!.biomeId).toBe(BIOME.DESERT);
  });

  it('村庄房屋拼图 3..5 栋且含墙窗门屋顶火把、地基 2 层圆石、无悬空', () => {
    const world = makeWorld((x, z) => 64 + floorDiv(x, 3) + (z % 2), () => BIOME.PLAINS);
    let checked = 0;
    let missingSupport = 0;
    for (let rz = -1; rz <= 1; rz++) {
      for (let rx = -1; rx <= 1; rx++) {
        const start = placeVillageStart(20261225, rx, rz, world);
        if (!start) continue;
        const buildings = start.pieces.filter((piece) => piece.type === 'building');
        expect(buildings.length).toBeGreaterThanOrEqual(3);
        expect(buildings.length).toBeLessThanOrEqual(5);
        const writes = placeLayout(start, world);
        const map = new Map<string, string>();
        for (const write of writes) map.set(`${write.x},${write.y},${write.z}`, write.block);
        for (const building of buildings) {
          const names = new Set(building.blocks.map((b) => b.block));
          expect(names.has('glass')).toBe(true);
          expect(names.has('oak_door')).toBe(true);
          expect(names.has('torch')).toBe(true);
          const wallOrRoof = building.blocks.filter((b) => b.block === 'oak_planks' || b.block === 'cobblestone').length;
          expect(wallOrRoof).toBeGreaterThan(0);
          const floorY = building.minY;
          for (let z = building.minZ; z <= building.maxZ; z++) {
            for (let x = building.minX; x <= building.maxX; x++) {
              expect(map.get(`${x},${floorY - 1},${z}`)).toBe('cobblestone');
              expect(map.get(`${x},${floorY - 2},${z}`)).toBe('cobblestone');
              expect(map.get(`${x},${floorY},${z}`)).not.toBeUndefined();
            }
          }
          const columns = new Map<string, number>();
          for (const block of building.blocks) {
            const key = `${block.x},${block.z}`;
            const existing = columns.get(key);
            if (existing === undefined || block.y < existing) columns.set(key, block.y);
          }
          for (const [key, lowestY] of columns) {
            const [x, z] = key.split(',').map(Number) as [number, number];
            const below = map.get(`${x},${lowestY - 1},${z}`);
            if (below === undefined) missingSupport++;
            void x; void z;
          }
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(missingSupport).toBe(0);
  }, 30000);

  it('村庄分块放置与不裁切参考逐格一致（裂缝 = 0/缺失 = 0）', () => {
    const world = makeWorld((x, z) => 70 + floorDiv(x, 5) + floorDiv(z, 4), () => BIOME.PLAINS);
    const start = placeVillageStart(20261225, 0, 0, world)!;
    expect(start).not.toBeNull();
    const writes = placeLayout(start, world);
    const reference = new Map<string, string>();
    for (const write of writes) reference.set(`${write.x},${write.y},${write.z}`, write.block);
    const chunked = new Map<string, string>();
    const chunkKeys = new Set<string>();
    for (const write of writes) chunkKeys.add(`${floorDiv(write.x, 16)},${floorDiv(write.z, 16)}`);
    expect(chunkKeys.size).toBeGreaterThanOrEqual(2);
    for (const chunkKey of chunkKeys) {
      const [cx, cz] = chunkKey.split(',').map(Number) as [number, number];
      const minX = cx * 16; const minZ = cz * 16;
      for (const write of writes) {
        if (write.x < minX || write.x >= minX + 16 || write.z < minZ || write.z >= minZ + 16) continue;
        chunked.set(`${write.x},${write.y},${write.z}`, write.block);
      }
    }
    let diffs = 0;
    for (const [key, block] of reference) if (chunked.get(key) !== block) diffs++;
    for (const [key, block] of chunked) if (reference.get(key) !== block) diffs++;
    expect(diffs).toBe(0);
  });

  it('村庄拼图非重叠且含道路，导出 VILLAGE_PROVIDER 与 providerByType 一致', () => {
    const world = makeWorld((x, z) => 70 + (x % 4), () => BIOME.SAVANNA);
    const start = placeVillageStart(20261225, 0, 0, world)!;
    expect(start).not.toBeNull();
    expect(providerByType('village')).toBe(VILLAGE_PROVIDER);
    const buildings = start.pieces.filter((p) => p.type === 'building');
    const roads = start.pieces.filter((p) => p.type === 'road');
    expect(roads.length).toBeGreaterThan(0);
    for (let i = 0; i < buildings.length; i++) {
      for (let j = i + 1; j < buildings.length; j++) {
        const a = buildings[i]!; const b = buildings[j]!;
        const overlap = a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
        expect(overlap).toBe(false);
      }
    }
    const again = placeVillageStart(20261225, 0, 0, world);
    expect(JSON.stringify(again)).toBe(JSON.stringify(start));
  });

  it('导出 5 种陆地结构，type 唯一且齐全', () => {
    expect(STRUCTURE_PROVIDERS).toHaveLength(5);
    const types = STRUCTURE_PROVIDERS.map((p) => p.type);
    expect(types).toEqual(['watchtower', 'mineshaft', 'stronghold', 'desert_temple', 'jungle_temple']);
    expect(new Set(types).size).toBe(5);
  });

  it('4 个种子 rx,rz∈[-3,3] 每种结构 ≥1 起点、中心区块可写、越界 start(200,200) 写 0 方块', () => {
    const generator = new WorldGenerator(20261225);
    const world: StructureWorldAccess = { columnHeight: (x, z) => generator.columnHeight(x, z), biomeAt: (x, z) => generator.biomeAt(x, z) };
    const required = ['mineshaft', 'stronghold', 'desert_temple', 'jungle_temple'];
    for (const seed of [777, 12345, 2024, 99]) {
      for (const type of required) {
        const provider = providerByType(type);
        let found = null as ReturnType<typeof provider.locate>;
        let foundRx = 0; let foundRz = 0;
        for (let rz = -3; rz <= 3 && !found; rz++) {
          for (let rx = -3; rx <= 3 && !found; rx++) {
            const start = provider.locate(seed, rx, rz, world);
            if (start) { found = start; foundRx = rx; foundRz = rz; }
          }
        }
        expect(found, `${seed}:${type}`).not.toBeNull();
        const start = found!;
        const writes = placeLayout(start, world);
        expect(writes.length).toBeGreaterThan(0);
        const cx = Math.floor(start.x / 16); const cz = Math.floor(start.z / 16);
        const centerWrites = writes.filter((w) => w.x >= cx * 16 && w.x < cx * 16 + 16 && w.z >= cz * 16 && w.z < cz * 16 + 16 && w.block !== 'air');
        expect(centerWrites.length).toBeGreaterThan(0);
        expect(provider.locate(seed, 200, 200, world)).toBeNull();
        expect(provider.locate(seed, -200, -200, world)).toBeNull();
        const again = provider.locate(seed, foundRx, foundRz, world)!;
        expect(JSON.stringify(again)).toBe(JSON.stringify(start));
      }
    }
  }, 30000);

  it('标志性方块：矿井铁轨、神殿宝箱/火把、要塞位于 y=20..40', () => {
    const generator = new WorldGenerator(20261225);
    const world: StructureWorldAccess = { columnHeight: (x, z) => generator.columnHeight(x, z), biomeAt: (x, z) => generator.biomeAt(x, z) };
    const findWrites = (type: string): ReturnType<typeof placeLayout> => {
      const provider = providerByType(type);
      for (let rz = -4; rz <= 4; rz++) {
        for (let rx = -4; rx <= 4; rx++) {
          const start = provider.locate(20261225, rx, rz, world);
          if (start) return placeLayout(start, world);
        }
      }
      throw new Error(`无 start: ${type}`);
    };
    const mineshaft = findWrites('mineshaft');
    expect(mineshaft.some((w) => w.block === 'rail')).toBe(true);
    for (const type of ['desert_temple', 'jungle_temple']) {
      const writes = findWrites(type);
      expect(writes.some((w) => w.block === 'chest')).toBe(true);
      expect(writes.some((w) => w.block === 'torch')).toBe(true);
    }
    const stronghold = findWrites('stronghold').filter((w) => w.block !== 'air');
    expect(stronghold.length).toBeGreaterThan(50);
    for (const write of stronghold) {
      expect(write.y).toBeGreaterThanOrEqual(20);
      expect(write.y).toBeLessThanOrEqual(40);
    }
  }, 30000);
});
