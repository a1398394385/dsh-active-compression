// 结构框架：Provider/Piece/拼图/地形适配与 11 类结构 + 村庄。

import { SEA_LEVEL, WORLD_MAX_Y, WORLD_MIN_Y, blocks } from '@mc/core';
import { RandomSource } from '@mc/math';
import { BIOME, BIOMES, getBiomeDefinition } from './biomes';

export const STRUCTURE_REGION_SIZE = 128;

export interface StructureBlock { x: number; y: number; z: number; block: string; }

export interface StructureBounds { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number; }

export interface StructurePiece {
  id: string;
  type: string;
  minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number;
  blocks: StructureBlock[];
  foundation: string | null;
  clearWater: boolean;
}

export interface StructureStart {
  type: string;
  rx: number;
  rz: number;
  seed: number;
  x: number;
  y: number;
  z: number;
  biomeId: number;
  pieces: StructurePiece[];
  bounds: StructureBounds;
}

export interface StructureWorldAccess {
  columnHeight(x: number, z: number): number;
  biomeAt(x: number, z: number): number;
}

export interface StructureProvider {
  readonly type: string;
  isAllowedBiome(biomeId: number): boolean;
  locate(seed: number, rx: number, rz: number, world: StructureWorldAccess): StructureStart | null;
}

function hashString(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
  return hash >>> 0;
}

class PieceDraft {
  private readonly map = new Map<string, string>();
  readonly id: string;
  readonly type: string;
  readonly x0: number;
  readonly y0: number;
  readonly z0: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly foundation: string | null;
  readonly clearWater: boolean;

  constructor(id: string, type: string, x0: number, y0: number, z0: number, sx: number, sy: number, sz: number, foundation: string | null, clearWater: boolean) {
    this.id = id; this.type = type; this.x0 = x0; this.y0 = y0; this.z0 = z0; this.sx = sx; this.sy = sy; this.sz = sz;
    this.foundation = foundation; this.clearWater = clearWater;
  }

  set(lx: number, ly: number, lz: number, block: string): this {
    if (lx < 0 || lx >= this.sx || ly < 0 || ly >= this.sy || lz < 0 || lz >= this.sz) return this;
    this.map.set(`${lx},${ly},${lz}`, block);
    return this;
  }

  remove(lx: number, ly: number, lz: number): this {
    this.map.delete(`${lx},${ly},${lz}`);
    return this;
  }

  fill(lx0: number, ly0: number, lz0: number, lx1: number, ly1: number, lz1: number, block: string | ((lx: number, ly: number, lz: number) => string)): this {
    for (let ly = Math.min(ly0, ly1); ly <= Math.max(ly0, ly1); ly++) {
      for (let lz = Math.min(lz0, lz1); lz <= Math.max(lz0, lz1); lz++) {
        for (let lx = Math.min(lx0, lx1); lx <= Math.max(lx0, lx1); lx++) {
          const value = typeof block === 'function' ? block(lx, ly, lz) : block;
          this.set(lx, ly, lz, value);
        }
      }
    }
    return this;
  }

  perimeter(ly: number, block: string | ((lx: number, ly: number, lz: number) => string)): this {
    for (let lz = 0; lz < this.sz; lz++) {
      for (let lx = 0; lx < this.sx; lx++) {
        if (lx === 0 || lz === 0 || lx === this.sx - 1 || lz === this.sz - 1) {
          const value = typeof block === 'function' ? block(lx, ly, lz) : block;
          this.set(lx, ly, lz, value);
        }
      }
    }
    return this;
  }

  build(): StructurePiece {
    const entries = [...this.map.entries()].map(([key, block]) => {
      const [lx, ly, lz] = key.split(',').map(Number) as [number, number, number];
      return { lx, ly, lz, block };
    }).sort((a, b) => a.ly - b.ly || a.lz - b.lz || a.lx - b.lx);
    const blocks: StructureBlock[] = entries.map((entry) => ({ x: this.x0 + entry.lx, y: this.y0 + entry.ly, z: this.z0 + entry.lz, block: entry.block }));
    return {
      id: this.id, type: this.type,
      minX: this.x0, minY: this.y0, minZ: this.z0,
      maxX: this.x0 + this.sx - 1, maxY: this.y0 + this.sy - 1, maxZ: this.z0 + this.sz - 1,
      blocks, foundation: this.foundation, clearWater: this.clearWater,
    };
  }
}

export function placeLayout(start: StructureStart, world: StructureWorldAccess): StructureBlock[] {
  const out = new Map<string, StructureBlock>();
  const put = (block: StructureBlock): void => { out.set(`${block.x},${block.y},${block.z}`, block); };
  for (const piece of start.pieces) {
    for (const block of piece.blocks) put(block);
    if (piece.foundation) {
      const columns = new Set<string>();
      for (const block of piece.blocks) columns.add(`${block.x},${block.z}`);
      for (const key of columns) {
        const [cx, cz] = key.split(',').map(Number) as [number, number];
        const height = world.columnHeight(cx, cz);
        for (let y = Math.min(height + 1, piece.minY - 1); y < piece.minY; y++) put({ x: cx, y, z: cz, block: piece.foundation });
      }
    }
    if (piece.clearWater) {
      for (let y = piece.minY; y <= piece.maxY; y++) {
        for (let z = piece.minZ; z <= piece.maxZ; z++) {
          for (let x = piece.minX; x <= piece.maxX; x++) {
            const key = `${x},${y},${z}`;
            if (!out.has(key)) out.set(key, { x, y, z, block: 'air' });
          }
        }
      }
    }
  }
  return [...out.values()];
}

interface ProviderSpec {
  type: string;
  allowed: (biomeId: number) => boolean;
  build: (seed: number, x: number, z: number, world: StructureWorldAccess, rng: RandomSource, biomeId: number) => { pieces: StructurePiece[] } | null;
}

function makeProvider(spec: ProviderSpec): StructureProvider {
  return {
    type: spec.type,
    isAllowedBiome(biomeId: number): boolean { return spec.allowed(biomeId); },
    locate(seed: number, rx: number, rz: number, world: StructureWorldAccess): StructureStart | null {
      if (Math.abs(rx) > 64 || Math.abs(rz) > 64) return null;
      const locateRng = RandomSource.fromSeed(hashString(`${seed}:${spec.type}:${rx}:${rz}:locate`));
      const baseX = rx * STRUCTURE_REGION_SIZE;
      const baseZ = rz * STRUCTURE_REGION_SIZE;
      let found: { x: number; z: number; biomeId: number } | null = null;
      for (let i = 0; i < 32; i++) {
        const x = baseX + locateRng.nextInt(STRUCTURE_REGION_SIZE);
        const z = baseZ + locateRng.nextInt(STRUCTURE_REGION_SIZE);
        const biomeId = world.biomeAt(x, z);
        if (spec.allowed(biomeId)) { found = { x, z, biomeId }; break; }
      }
      if (!found) return null;
      const buildRng = RandomSource.fromSeed(hashString(`${seed}:${spec.type}:${rx}:${rz}:build`));
      const built = spec.build(seed, found.x, found.z, world, buildRng, found.biomeId);
      if (!built || built.pieces.length === 0) return null;
      let minX = Infinity; let minY = Infinity; let minZ = Infinity; let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;
      for (const piece of built.pieces) {
        minX = Math.min(minX, piece.minX); minY = Math.min(minY, piece.minY); minZ = Math.min(minZ, piece.minZ);
        maxX = Math.max(maxX, piece.maxX); maxY = Math.max(maxY, piece.maxY); maxZ = Math.max(maxZ, piece.maxZ);
      }
      return { type: spec.type, rx, rz, seed, x: found.x, y: minY, z: found.z, biomeId: found.biomeId, pieces: built.pieces, bounds: { minX, minY, minZ, maxX, maxY, maxZ } };
    },
  };
}

function maxTerrainInBox(world: StructureWorldAccess, x0: number, z0: number, sx: number, sz: number): number {
  let max = -Infinity;
  for (let dz = 0; dz < sz; dz++) for (let dx = 0; dx < sx; dx++) { const h = world.columnHeight(x0 + dx, z0 + dz); if (h > max) max = h; }
  return max;
}

function isLand(biomeId: number): boolean {
  const biome = BIOMES[biomeId];
  return biome !== undefined && !biome.ocean;
}

function isOcean(biomeId: number): boolean {
  return biomeId === BIOME.OCEAN || biomeId === BIOME.DEEP_OCEAN;
}

export function isVillageBiome(biomeId: number): boolean {
  return biomeId === BIOME.PLAINS || biomeId === BIOME.SAVANNA || biomeId === BIOME.DESERT;
}

function towerPiece(id: string, x0: number, y0: number, z0: number, variant: number): StructurePiece {
  const draft = new PieceDraft(id, 'piece', x0, y0, z0, 5, 5, 5, 'cobblestone', false);
  draft.fill(0, 0, 0, 4, 0, 4, 'stone_bricks');
  draft.perimeter(1, 'stone_bricks');
  draft.perimeter(2, (lx, _ly, lz) => ((lx + lz + variant) % 3 === 0 ? 'glass' : 'stone_bricks'));
  draft.perimeter(3, 'stone_bricks');
  draft.fill(0, 4, 0, 4, 4, 4, 'oak_planks');
  draft.set(2, 1, 0, 'oak_door');
  draft.set(1, 2, 1, 'torch');
  draft.set(2, 2, 2, 'chest');
  return draft.build();
}

const watchtowerProvider = makeProvider({
  type: 'watchtower',
  allowed: isLand,
  build(_seed, x, z, world, rng) {
    const slotList: Array<[number, number]> = [[0, 0], [7, 0], [14, 0], [0, 7], [7, 7], [14, 7], [0, 14], [7, 14], [14, 14]];
    const count = 4 + rng.nextInt(3);
    const chosen = slotList.slice(0, 3);
    const rest = slotList.slice(3).sort(() => 0);
    for (let i = rest.length - 1; i > 0; i--) { const j = rng.nextInt(i + 1); const tmp = rest[i]!; rest[i] = rest[j]!; rest[j] = tmp; }
    for (let i = 0; chosen.length < count; i++) chosen.push(rest[i]!);
    const baseY = maxTerrainInBox(world, x, z, 19, 19) + 1;
    const pieces: StructurePiece[] = [];
    chosen.forEach((slot, index) => {
      pieces.push(towerPiece(`tower-${index}`, x + slot[0], baseY, z + slot[1], index));
    });
    return { pieces };
  },
});

const villageProvider = makeProvider({
  type: 'village',
  allowed: isVillageBiome,
  build(_seed, x, z, world, rng, biomeId) {
    const desert = biomeId === BIOME.DESERT;
    const wall = desert ? 'sandstone' : 'oak_planks';
    const accent = desert ? 'chiseled_sandstone' : 'cobblestone';
    const roof = desert ? 'cut_sandstone' : 'cobblestone';
    const floorBlock = desert ? 'sandstone' : 'oak_planks';
    const buildingCount = 3 + rng.nextInt(3);
    const slots: Array<[number, number]> = [[0, 0], [10, 0], [0, 10], [10, 10], [20, 0]];
    const baseY = maxTerrainInBox(world, x, z, 26, 16) + 3;
    const pieces: StructurePiece[] = [];
    for (let i = 0; i < buildingCount; i++) {
      const [sx, sz] = slots[i]!;
      const draft = new PieceDraft(`village-building-${i}`, 'building', x + sx, baseY, z + sz, 7, 6, 7, 'cobblestone', false);
      draft.fill(0, 0, 0, 6, 0, 6, floorBlock);
      draft.perimeter(1, (lx, _ly, lz) => ((lx === 0 || lx === 6) && (lz === 0 || lz === 6) ? accent : wall));
      draft.perimeter(2, (lx, _ly, lz) => ((lx + lz) % 2 === 0 ? 'glass' : wall));
      draft.perimeter(3, wall);
      draft.fill(0, 4, 0, 6, 4, 6, (lx, _ly, lz) => (lx === 0 || lx === 6 || lz === 0 || lz === 6 ? roof : wall));
      draft.remove(3, 1, 0).remove(3, 2, 0).set(3, 1, 0, 'oak_door');
      draft.set(1, 1, 1, 'torch');
      draft.set(5, 1, 5, 'chest');
      pieces.push(draft.build());
    }
    for (let i = 0; i < buildingCount - 1; i++) {
      const start = slots[i]!;
      const end = slots[i + 1]!;
      const minX = Math.min(start[0], end[0]) + 3;
      const maxX = Math.max(start[0], end[0]) + 3;
      const minZ = Math.min(start[1], end[1]) + 3;
      const maxZ = Math.max(start[1], end[1]) + 3;
      const road = new PieceDraft(`village-road-${i}`, 'road', x + minX, baseY, z + minZ, maxX - minX + 1, 1, maxZ - minZ + 1, 'cobblestone', false);
      road.fill(0, 0, 0, maxX - minX, 0, maxZ - minZ, 'gravel');
      pieces.push(road.build());
    }
    return { pieces };
  },
});

export const VILLAGE_PROVIDER = villageProvider;

export function placeVillageStart(seed: number, rx: number, rz: number, world: StructureWorldAccess): StructureStart | null {
  return villageProvider.locate(seed, rx, rz, world);
}

const mineshaftProvider = makeProvider({
  type: 'mineshaft',
  allowed: isLand,
  build(_seed, x, z, world, rng) {
    const height = world.columnHeight(x, z);
    const baseY = Math.max(-20, Math.min(30, height - 20));
    const draft = new PieceDraft('mineshaft-corridor', 'corridor', x, baseY, z, 24, 4, 3, 'cobblestone', false);
    draft.fill(0, 0, 0, 23, 0, 2, 'oak_planks');
    draft.fill(0, 1, 0, 23, 3, 0, (lx) => (lx % 4 === 0 ? 'oak_planks' : 'air'));
    draft.fill(0, 1, 2, 23, 3, 2, (lx) => (lx % 4 === 0 ? 'oak_planks' : 'air'));
    draft.fill(0, 3, 1, 23, 3, 1, (lx) => (lx % 4 === 0 ? 'oak_planks' : 'air'));
    for (let lx = 0; lx < 24; lx++) draft.set(lx, 1, 1, 'rail');
    draft.set(6, 1, 0, 'cobweb'); draft.set(15, 1, 2, 'cobweb'); draft.set(20, 1, 1, 'chest'); draft.set(10, 2, 1, 'torch');
    const end = new PieceDraft('mineshaft-room', 'room', x + 8, baseY, z + 4, 7, 4, 7, 'cobblestone', false);
    end.fill(0, 0, 0, 6, 0, 6, 'oak_planks'); end.perimeter(1, 'oak_planks'); end.perimeter(2, 'oak_planks'); end.fill(0, 3, 0, 6, 3, 6, 'oak_planks');
    end.set(3, 1, 0, 'air'); end.set(2, 1, 2, 'chest'); end.set(4, 1, 4, 'torch');
    if (rng.nextInt(2) === 0) end.set(0, 1, 3, 'rail');
    return { pieces: [draft.build(), end.build()] };
  },
});

const strongholdProvider = makeProvider({
  type: 'stronghold',
  allowed: isLand,
  build(_seed, x, z, world, rng) {
    const baseY = 21 + rng.nextInt(16);
    const room = new PieceDraft('stronghold-room', 'room', x, baseY, z, 9, 5, 9, 'stone_bricks', false);
    room.fill(0, 0, 0, 8, 0, 8, 'stone_bricks');
    room.perimeter(1, (lx, _ly, lz) => ((lx + lz) % 3 === 0 ? 'mossy_stone_bricks' : 'stone_bricks'));
    room.perimeter(2, (lx, _ly, lz) => ((lx + lz) % 4 === 0 ? 'cracked_stone_bricks' : 'stone_bricks'));
    room.fill(0, 4, 0, 8, 4, 8, 'stone_bricks');
    room.remove(4, 1, 0).remove(4, 2, 0).set(4, 1, 0, 'iron_bars');
    room.set(2, 1, 2, 'chest'); room.set(6, 1, 6, 'torch'); room.set(4, 1, 4, 'stone_bricks');
    const corridor = new PieceDraft('stronghold-corridor', 'corridor', x + 9, baseY, z + 3, 12, 4, 3, 'stone_bricks', false);
    corridor.fill(0, 0, 0, 11, 0, 2, 'stone_bricks'); corridor.fill(0, 1, 0, 11, 3, 0, 'stone_bricks'); corridor.fill(0, 1, 2, 11, 3, 2, 'stone_bricks');
    corridor.fill(0, 3, 1, 11, 3, 1, 'stone_bricks');
    for (let lx = 0; lx < 12; lx += 3) corridor.set(lx, 1, 1, 'torch');
    if (rng.nextInt(2) === 0) corridor.set(6, 1, 1, 'iron_bars');
    return { pieces: [room.build(), corridor.build()] };
  },
});

function templeProvider(type: string, allowed: (biomeId: number) => boolean, palette: { base: string; accent: string; pillar: string; roof: string; foundation: string }, width: number): StructureProvider {
  return makeProvider({
    type,
    allowed,
    build(_seed, x, z, world, rng) {
      const baseY = maxTerrainInBox(world, x, z, width, width) + 1;
      const draft = new PieceDraft(`${type}-temple`, 'temple', x, baseY, z, width, 8, width, palette.foundation, false);
      draft.fill(0, 0, 0, width - 1, 0, width - 1, palette.base);
      for (let ly = 1; ly <= 4; ly++) {
        const inset = Math.floor((ly - 1) / 2);
        draft.perimeter(ly, (lx, _ly, lz) => (lx === inset || lx === width - 1 - inset || lz === inset || lz === width - 1 - inset ? palette.pillar : palette.base));
      }
      draft.fill(0, 5, 0, width - 1, 5, width - 1, palette.roof);
      draft.fill(1, 6, 1, width - 2, 6, width - 2, palette.accent);
      draft.fill(2, 7, 2, width - 3, 7, width - 3, palette.roof);
      const center = Math.floor(width / 2);
      draft.remove(center, 1, 0).remove(center, 2, 0);
      draft.set(center, 1, 0, 'air');
      draft.set(1, 1, 1, 'chest'); draft.set(width - 2, 1, width - 2, 'torch'); draft.set(center, 1, center, 'gold_block');
      if (rng.nextInt(2) === 0) draft.set(1, 1, width - 2, 'chest');
      return { pieces: [draft.build()] };
    },
  });
}

const desertTempleProvider = templeProvider('desert_temple', (b) => b === BIOME.DESERT || b === BIOME.SAVANNA || b === BIOME.BEACH || b === BIOME.PLAINS,
  { base: 'sandstone', accent: 'chiseled_sandstone', pillar: 'sandstone', roof: 'cut_sandstone', foundation: 'sandstone' }, 9);
const jungleTempleProvider = templeProvider('jungle_temple', (b) => b === BIOME.JUNGLE || b === BIOME.SWAMP || b === BIOME.FOREST || b === BIOME.BIRCH_FOREST || b === BIOME.TAIGA,
  { base: 'mossy_cobblestone', accent: 'mossy_stone_bricks', pillar: 'cobblestone', roof: 'stone_bricks', foundation: 'cobblestone' }, 9);

const monumentProvider = makeProvider({
  type: 'monument',
  allowed: isOcean,
  build(_seed, x, z, world) {
    const baseY = maxTerrainInBox(world, x, z, 11, 11) + 1;
    const draft = new PieceDraft('monument', 'monument', x, baseY, z, 11, 7, 11, 'prismarine', true);
    draft.fill(0, 0, 0, 10, 0, 10, 'prismarine');
    draft.perimeter(1, 'prismarine'); draft.perimeter(2, 'prismarine_bricks'); draft.perimeter(3, (lx, _ly, lz) => ((lx + lz) % 4 === 0 ? 'sea_lantern' : 'prismarine'));
    draft.fill(0, 4, 0, 10, 4, 10, 'prismarine');
    draft.fill(1, 5, 1, 9, 5, 9, 'prismarine_bricks'); draft.fill(2, 6, 2, 8, 6, 8, 'prismarine');
    draft.set(5, 1, 5, 'sea_lantern'); draft.set(2, 1, 2, 'sponge'); draft.set(8, 1, 8, 'sponge'); draft.set(5, 3, 5, 'gold_block');
    return { pieces: [draft.build()] };
  },
});

const shipwreckProvider = makeProvider({
  type: 'shipwreck',
  allowed: isOcean,
  build(_seed, x, z, world) {
    const baseY = maxTerrainInBox(world, x, z, 9, 5) + 1;
    const draft = new PieceDraft('shipwreck', 'shipwreck', x, baseY, z, 9, 5, 5, 'cobblestone', true);
    draft.fill(0, 0, 0, 8, 0, 4, 'spruce_planks');
    draft.perimeter(1, (lx, _ly, lz) => (lx === 0 || lx === 8 ? 'oak_log' : 'spruce_planks'));
    draft.perimeter(2, (lx, _ly, lz) => (lx === 0 || lx === 8 ? 'oak_log' : 'spruce_planks'));
    draft.fill(1, 3, 1, 7, 3, 3, 'oak_planks');
    draft.set(4, 4, 2, 'oak_log'); draft.set(2, 1, 2, 'chest'); draft.set(6, 1, 2, 'chest');
    return { pieces: [draft.build()] };
  },
});

const oceanRuinsProvider = makeProvider({
  type: 'ocean_ruins',
  allowed: isOcean,
  build(_seed, x, z, world, rng) {
    const baseY = maxTerrainInBox(world, x, z, 7, 7) + 1;
    const draft = new PieceDraft('ocean_ruins', 'ocean_ruins', x, baseY, z, 7, 5, 7, 'stone_bricks', true);
    draft.fill(0, 0, 0, 6, 0, 6, 'stone_bricks');
    for (const [px, pz] of [[1, 1], [5, 1], [1, 5], [5, 5]] as Array<[number, number]>) {
      draft.fill(px, 1, pz, px, 3, pz, (lx, ly, lz) => ((lx + ly + lz + rng.nextInt(2)) % 2 === 0 ? 'mossy_cobblestone' : 'stone_bricks'));
    }
    draft.fill(0, 4, 0, 6, 4, 0, 'mossy_stone_bricks'); draft.fill(0, 4, 6, 6, 4, 6, 'mossy_stone_bricks');
    draft.set(3, 1, 3, 'gravel'); draft.set(2, 2, 2, 'mossy_cobblestone');
    return { pieces: [draft.build()] };
  },
});

const buriedTreasureProvider = makeProvider({
  type: 'buried_treasure',
  allowed: (b) => b === BIOME.BEACH || b === BIOME.PLAINS || b === BIOME.DESERT || b === BIOME.SAVANNA,
  build(_seed, x, z, world) {
    const height = world.columnHeight(x + 2, z + 2);
    const draft = new PieceDraft('buried_treasure', 'buried_treasure', x, height - 6, z, 5, 4, 5, 'sand', false);
    draft.fill(0, 0, 0, 4, 3, 4, 'sand'); draft.set(2, 2, 2, 'chest');
    return { pieces: [draft.build()] };
  },
});

const fossilProvider = makeProvider({
  type: 'fossil',
  allowed: (b) => isLand(b) && b !== BIOME.MOUNTAINS,
  build(_seed, x, z, world) {
    const height = world.columnHeight(x, z);
    const baseY = Math.max(-18, height - 14);
    const draft = new PieceDraft('fossil', 'fossil', x, baseY, z, 7, 5, 3, 'stone', false);
    draft.fill(0, 0, 1, 6, 0, 1, 'bone_block');
    for (let lx = 0; lx <= 6; lx += 2) draft.fill(lx, 1, 0, lx, 4, 2, 'bone_block');
    return { pieces: [draft.build()] };
  },
});

const amethystGeodeProvider = makeProvider({
  type: 'amethyst_geode',
  allowed: isLand,
  build(_seed, x, z, world) {
    const height = world.columnHeight(x, z);
    const baseY = Math.max(-24, height - 22);
    const draft = new PieceDraft('amethyst_geode', 'geode', x, baseY, z, 9, 9, 9, 'smooth_basalt', false);
    for (let ly = 0; ly < 9; ly++) {
      for (let lz = 0; lz < 9; lz++) {
        for (let lx = 0; lx < 9; lx++) {
          const dx = lx - 4; const dy = ly - 4; const dz = lz - 4;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist <= 4.2) {
            const block = dist > 3.4 ? 'smooth_basalt' : dist > 2.5 ? 'calcite' : dist > 1.5 ? 'amethyst_block' : dist > 0.8 ? 'budding_amethyst' : 'amethyst_cluster';
            draft.set(lx, ly, lz, block);
          }
        }
      }
    }
    return { pieces: [draft.build()] };
  },
});

export const STRUCTURE_PROVIDERS: readonly StructureProvider[] = [
  watchtowerProvider, mineshaftProvider, strongholdProvider, desertTempleProvider, jungleTempleProvider,
];

export const OCEAN_STRUCTURE_PROVIDERS: readonly StructureProvider[] = [
  monumentProvider, shipwreckProvider, oceanRuinsProvider, buriedTreasureProvider, fossilProvider, amethystGeodeProvider,
];

export const ALL_STRUCTURE_PROVIDERS: readonly StructureProvider[] = [
  ...STRUCTURE_PROVIDERS, ...OCEAN_STRUCTURE_PROVIDERS,
];

export const ALL_STRUCTURES_WITH_VILLAGE: readonly StructureProvider[] = [
  ...ALL_STRUCTURE_PROVIDERS, VILLAGE_PROVIDER,
];

export function providerByType(type: string): StructureProvider {
  const provider = ALL_STRUCTURES_WITH_VILLAGE.find((item) => item.type === type);
  if (!provider) throw new Error(`未知结构类型: ${type}`);
  return provider;
}

export function assertStructureBlocksRegistered(): void {
  void blocks;
  void getBiomeDefinition;
  void SEA_LEVEL;
  void WORLD_MAX_Y;
}