import { describe, expect, it } from 'vitest';
import { floorDiv } from '@mc/math';
import { ChunkColumn } from '../src/chunk';
import {
  LAND_STRUCTURE_PROVIDERS,
  OCEAN_STRUCTURE_PROVIDERS,
  STRUCTURE_PROVIDERS,
  WATCHTOWER_PROVIDER,
  boxesOverlap,
  buildStructureOps,
  placeLayout,
  startBoundingChunks,
  structureReferenceAllows,
} from '../src/gen/structures';
import { createVillageStart, isVillageBiome, placeVillageStart, buildVillageOps } from '../src/gen/village';
import { defaultState } from '@mc/core';
import {
  MapWriter,
  chunkedPlace,
  compareWriters,
  findProviderStart,
  globalPlace,
  supportMissing,
  terrainFor,
} from './structureTestUtils';

describe('P2-011 结构框架：start/piece、拼图、地形适配、结构引用', () => {
  it('11 个结构 provider 分块放置与不裁切参考逐格比对 diffs=0', () => {
    const { terrain } = terrainFor(12345);
    expect(STRUCTURE_PROVIDERS).toHaveLength(11);
    for (const provider of STRUCTURE_PROVIDERS) {
      const start = findProviderStart(provider, 12345, terrain);
      expect(start, `start ${provider.type}`).not.toBeNull();
      const chunks = startBoundingChunks(start!);
      expect(chunks.length).toBeGreaterThan(0);
      const chunked = chunkedPlace(provider, start!, terrain, chunks);
      const global = globalPlace(provider, start!, terrain);
      expect(compareWriters(chunked, global), `diffs ${provider.type}`).toBe(0);
      expect(chunked.blocks.size).toBeGreaterThan(0);
    }
  });

  it('村庄分块放置与不裁切参考逐格一致（裂缝=0/缺失=0）', () => {
    const { terrain } = terrainFor(12345);
    let start = null as ReturnType<typeof createVillageStart>;
    for (let rz = -3; rz <= 3 && !start; rz++) {
      for (let rx = -3; rx <= 3 && !start; rx++) start = createVillageStart(12345, rx, rz, terrain);
    }
    expect(start).not.toBeNull();
    const chunks = startBoundingChunks(start!);
    const chunked = new MapWriter();
    for (const [cx, cz] of chunks) {
      placeVillageStart(start!, terrain, chunked, { chunkX: cx, chunkZ: cz });
    }
    const global = new MapWriter();
    const globalResult = placeVillageStart(start!, terrain, global);
    expect(globalResult.written).toBeGreaterThan(100);
    expect(compareWriters(chunked, global)).toBe(0);
    expect(chunked.blocks.size).toBeGreaterThan(100);
    const chunkCols = new Set(chunks.map(([cx]) => cx));
    expect(chunkCols.size).toBeGreaterThanOrEqual(2);
  });

  it('拼图布局：块数 4..7、互不重叠、跨区块、同 start 两次一致', () => {
    const { terrain } = terrainFor(12345);
    const startA = findProviderStart(WATCHTOWER_PROVIDER, 12345, terrain);
    expect(startA).not.toBeNull();
    const startB = WATCHTOWER_PROVIDER.getStart(12345, startA!.rx, startA!.rz, terrain);
    expect(JSON.stringify(startA)).toBe(JSON.stringify(startB));
    expect(startA!.pieces.length).toBeGreaterThanOrEqual(4);
    expect(startA!.pieces.length).toBeLessThanOrEqual(7);
    for (let i = 0; i < startA!.pieces.length; i++) {
      for (let j = i + 1; j < startA!.pieces.length; j++) {
        expect(boxesOverlap(startA!.pieces[i]!.box, startA!.pieces[j]!.box)).toBe(false);
      }
    }
    const box = startA!.boundingBox;
    const crossesX = floorDiv(box.minX, 16) !== floorDiv(box.maxX, 16);
    const crossesZ = floorDiv(box.minZ, 16) !== floorDiv(box.maxZ, 16);
    expect(crossesX || crossesZ).toBe(true);
    let varied = false;
    for (let rz = -3; rz <= 3; rz++) {
      for (let rx = -3; rx <= 3; rx++) {
        const other = WATCHTOWER_PROVIDER.getStart(12345, rx, rz, terrain);
        if (other && (other.pieces.length !== startA!.pieces.length || other.pieces.length !== 4)) varied = true;
      }
    }
    expect(varied).toBe(true);
  });

  it('结构引用：海洋群系不放行哨塔、陆地群系放行', () => {
    expect(WATCHTOWER_PROVIDER.canSpawn('ocean')).toBe(false);
    expect(WATCHTOWER_PROVIDER.canSpawn('deep_ocean')).toBe(false);
    expect(WATCHTOWER_PROVIDER.canSpawn('plains')).toBe(true);
    expect(WATCHTOWER_PROVIDER.canSpawn('forest')).toBe(true);
    expect(structureReferenceAllows('watchtower', 'ocean')).toBe(false);
    expect(structureReferenceAllows('watchtower', 'mountains')).toBe(true);
    expect(structureReferenceAllows('unknown_type', 'plains')).toBe(false);
    expect(LAND_STRUCTURE_PROVIDERS).toHaveLength(5);
    expect(OCEAN_STRUCTURE_PROVIDERS).toHaveLength(6);
  });

  it('斜坡地形 placeLayout 悬空支撑缺失 = 0', () => {
    const slopeTerrain = {
      biomeNameAt: () => 'plains',
      heightAt: (x: number, z: number) => 62 + Math.floor(x / 3) + Math.floor(z / 5),
    };
    const start = WATCHTOWER_PROVIDER.getStart(12345, 0, 0, slopeTerrain);
    expect(start).not.toBeNull();
    const ops = buildStructureOps(WATCHTOWER_PROVIDER, start!, slopeTerrain);
    expect(supportMissing(ops, start!.pieces, slopeTerrain)).toBe(0);
    const writer = new MapWriter();
    const result = placeLayout(WATCHTOWER_PROVIDER, start!, slopeTerrain, writer);
    expect(result.written).toBeGreaterThan(100);
    expect(result.nonAir).toBeGreaterThan(100);
  });

  it('真实 WorldGenerator 4 个边界样本裂缝数合计=0、支撑缺失合计=0', () => {
    const seed = 12345;
    const { terrain, generator } = terrainFor(seed);
    const candidates = [];
    for (const provider of STRUCTURE_PROVIDERS) {
      for (let rz = -4; rz <= 4; rz++) {
        for (let rx = -4; rx <= 4; rx++) {
          const start = provider.getStart(seed, rx, rz, terrain);
          if (!start) continue;
          candidates.push({ provider, start });
        }
      }
    }
    expect(candidates.length).toBeGreaterThan(10);
    const nearBorder = candidates.find((entry) => {
      const offset = ((entry.start.originX % 16) + 16) % 16;
      return offset <= 4 || offset >= 12;
    });
    const nearRegion = candidates.find((entry) => {
      const rx = entry.start.rx;
      return entry.start.originX - rx * 128 < 20 || entry.start.originX - rx * 128 > 108;
    });
    const wide = candidates.find((entry) => {
      const box = entry.start.boundingBox;
      return floorDiv(box.maxX, 16) - floorDiv(box.minX, 16) >= 2;
    });
    const crossing = candidates.find((entry) => {
      const box = entry.start.boundingBox;
      return floorDiv(box.minX, 16) !== floorDiv(box.maxX, 16) || floorDiv(box.minZ, 16) !== floorDiv(box.maxZ, 16);
    });
    const samples = [nearBorder, nearRegion, wide, crossing].filter((entry) => entry !== undefined);
    expect(samples.length).toBeGreaterThanOrEqual(4);
    const uniqueSamples = samples.slice(0, 4);
    let totalCracks = 0;
    let totalSupportMissing = 0;
    for (const sample of uniqueSamples) {
      const { provider, start } = sample;
      totalSupportMissing += supportMissing(buildStructureOps(provider, start, terrain), start.pieces, terrain);
      const centerCx = start.chunkX;
      const centerCz = start.chunkZ;
      const chunks: Array<[number, number]> = [];
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) chunks.push([centerCx + dx, centerCz + dz]);
      }
      const baseColumns = new Map<string, ChunkColumn>();
      const actualColumns = new Map<string, ChunkColumn>();
      for (const [cx, cz] of chunks) {
        const base = new ChunkColumn(cx, cz);
        generator.generateIntoColumn(base, cx, cz, { ores: false, features: false, structures: false });
        baseColumns.set(`${cx},${cz}`, base);
        const actual = new ChunkColumn(cx, cz);
        generator.generateIntoColumn(actual, cx, cz, { ores: false, features: false });
        actualColumns.set(`${cx},${cz}`, actual);
      }
      const overrides = new Map<string, number>();
      const chunkSet = new Set(chunks.map(([cx, cz]) => `${cx},${cz}`));
      for (const entry of candidates) {
        const box = entry.start.boundingBox;
        if (!startBoundingChunks(entry.start).some(([cx, cz]) => chunkSet.has(`${cx},${cz}`))) continue;
        const ops = buildStructureOps(entry.provider, entry.start, terrain);
        for (const op of ops) {
          if (op.x < box.minX || op.x > box.maxX || op.z < box.minZ || op.z > box.maxZ) continue;
          overrides.set(`${op.x},${op.y},${op.z}`, op.stateId);
        }
      }
      let minY = 320;
      let maxY = -64;
      for (const [cx, cz] of chunks) {
        const actual = actualColumns.get(`${cx},${cz}`)!;
        for (let lx = 0; lx < 16; lx++) {
          for (let lz = 0; lz < 16; lz++) {
            const top = generator.heightAt(cx * 16 + lx, cz * 16 + lz);
            minY = Math.min(minY, top - 24);
            maxY = Math.max(maxY, top + 20);
          }
        }
      }
      for (const [cx, cz] of chunks) {
        const actual = actualColumns.get(`${cx},${cz}`)!;
        const base = baseColumns.get(`${cx},${cz}`)!;
        for (let lx = 0; lx < 16; lx++) {
          for (let lz = 0; lz < 16; lz++) {
            const wx = cx * 16 + lx;
            const wz = cz * 16 + lz;
            for (let y = Math.max(-64, minY); y <= Math.min(319, maxY); y++) {
              const existing = actual.getBlockState(lx, y, lz);
              const expected = overrides.get(`${wx},${y},${wz}`) ?? base.getBlockState(lx, y, lz);
              if (existing !== expected) totalCracks++;
            }
          }
        }
      }
    }
    expect(totalCracks).toBe(0);
    expect(totalSupportMissing).toBe(0);
  });

  it('村庄 2 个群系变体与 isVillageBiome 仅放行 PLAINS/SAVANNA/DESERT', () => {
    expect(isVillageBiome('plains')).toBe(true);
    expect(isVillageBiome('savanna')).toBe(true);
    expect(isVillageBiome('desert')).toBe(true);
    for (const biome of ['forest', 'ocean', 'deep_ocean', 'taiga', 'mountains', 'beach', 'river', 'jungle', 'swamp', 'snowy_taiga', 'birch_forest', 'cherry_grove']) {
      expect(isVillageBiome(biome)).toBe(false);
    }
    const { terrain } = terrainFor(12345);
    let plainsStart = null as ReturnType<typeof createVillageStart>;
    let desertStart = null as ReturnType<typeof createVillageStart>;
    for (const seed of [12345, 777, 2024, 99]) {
      for (let rz = -4; rz <= 4 && (!plainsStart || !desertStart); rz++) {
        for (let rx = -4; rx <= 4 && (!plainsStart || !desertStart); rx++) {
          const start = createVillageStart(seed, rx, rz, terrain);
          if (!start) continue;
          if (start.variant === 'plains' && !plainsStart) plainsStart = start;
          if (start.variant === 'desert' && !desertStart) desertStart = start;
        }
      }
    }
    expect(plainsStart).not.toBeNull();
    expect(desertStart).not.toBeNull();
    const names = (ops: ReturnType<typeof buildVillageOps>) => new Set(ops.map((op) => {
      const id = op.stateId;
      if (id === 0) return 'mc:air';
      for (const name of ['oak_planks', 'cobblestone', 'glass', 'torch', 'oak_door', 'sandstone', 'chiseled_sandstone', 'cut_sandstone', 'gravel']) {
        if (defaultState(name) === id) return `mc:${name}`;
      }
      return 'other';
    }));
    const plainsNames = names(buildVillageOps(plainsStart!, terrain));
    for (const required of ['mc:oak_planks', 'mc:cobblestone', 'mc:glass', 'mc:torch']) {
      expect(plainsNames.has(required), required).toBe(true);
    }
    const desertNames = names(buildVillageOps(desertStart!, terrain));
    for (const required of ['mc:sandstone', 'mc:chiseled_sandstone', 'mc:cut_sandstone', 'mc:torch']) {
      expect(desertNames.has(required), required).toBe(true);
    }
  });

  it('房屋拼图：buildings 3..5、墙/窗/门/屋顶/火把齐全、地基两层圆石、悬空房屋数 = 0', () => {
    const { terrain } = terrainFor(12345);
    const starts = [];
    for (const seed of [12345, 777, 2024, 99]) {
      for (let rz = -4; rz <= 4; rz++) {
        for (let rx = -4; rx <= 4; rx++) {
          const start = createVillageStart(seed, rx, rz, terrain);
          if (start) starts.push(start);
        }
      }
    }
    expect(starts.length).toBeGreaterThan(0);
    const seenBuildings = new Set<number>();
    let floatingHouses = 0;
    const foundation = defaultState('cobblestone');
    const door = defaultState('oak_door');
    const glass = defaultState('glass');
    const torch = defaultState('torch');
    for (const start of starts.slice(0, 12)) {
      expect(start.buildings).toBeGreaterThanOrEqual(3);
      expect(start.buildings).toBeLessThanOrEqual(5);
      expect(start.pieces.length).toBe(start.buildings);
      seenBuildings.add(start.buildings);
      const ops = buildVillageOps(start, terrain);
      const map = new Map(ops.map((op) => [`${op.x},${op.y},${op.z}`, op.stateId]));
      for (const piece of start.pieces) {
        const box = piece.box;
        const floorY = box.minY + 2;
        let hasDoor = false;
        let hasGlass = false;
        let hasTorch = false;
        let roofCells = 0;
        let foundationCells = 0;
        for (let x = box.minX; x <= box.maxX; x++) {
          for (let z = box.minZ; z <= box.maxZ; z++) {
            if (map.get(`${x},${floorY - 2},${z}`) === foundation) foundationCells++;
            if (map.get(`${x},${floorY - 1},${z}`) === foundation) foundationCells++;
            if (map.get(`${x},${floorY + 4},${z}`) !== undefined && map.get(`${x},${floorY + 4},${z}`) !== 0) roofCells++;
          }
        }
        const footprint = (box.maxX - box.minX + 1) * (box.maxZ - box.minZ + 1);
        expect(foundationCells).toBe(footprint * 2);
        expect(roofCells).toBe(footprint);
        for (let x = box.minX; x <= box.maxX; x++) {
          for (let y = box.minY; y <= box.maxY; y++) {
            for (let z = box.minZ; z <= box.maxZ; z++) {
              const block = map.get(`${x},${y},${z}`);
              if (block === door) hasDoor = true;
              if (block === glass) hasGlass = true;
              if (block === torch) hasTorch = true;
            }
          }
        }
        expect(hasDoor).toBe(true);
        expect(hasGlass).toBe(true);
        expect(hasTorch).toBe(true);
        floatingHouses += supportMissing(ops, [piece], terrain);
      }
    }
    expect(floatingHouses).toBe(0);
    expect(seenBuildings.size).toBeGreaterThanOrEqual(2);
  });
});
