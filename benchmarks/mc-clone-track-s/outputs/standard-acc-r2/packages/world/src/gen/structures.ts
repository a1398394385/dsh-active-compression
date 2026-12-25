import { WORLD_MAX_Y, WORLD_MIN_Y, defaultState } from '@mc/core';
import { Rng, floorDiv, positionHash } from '@mc/math';

export interface StructureTerrain {
  biomeNameAt(x: number, z: number): string;
  heightAt(x: number, z: number): number;
}

export interface StructureWriter {
  setBlock(x: number, y: number, z: number, stateId: number): void;
}

export interface StructureBox {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
}

export interface StructurePiece {
  readonly kind: string;
  readonly box: StructureBox;
}

export interface StructureStart {
  readonly type: string;
  readonly seed: number;
  readonly rx: number;
  readonly rz: number;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly biome: string;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly boundingBox: StructureBox;
  readonly pieces: readonly StructurePiece[];
  readonly variant?: string;
  readonly buildings?: number;
}

export interface StructureOp {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly stateId: number;
}

export interface StructureProvider {
  readonly type: string;
  readonly salt: number;
  readonly regionChunks: number;
  canSpawn(biome: string): boolean;
  getStart(seed: number, rx: number, rz: number, terrain: StructureTerrain): StructureStart | null;
  build(start: StructureStart, terrain: StructureTerrain): StructureOp[];
}

export interface StructurePlaceOptions {
  readonly chunkX?: number;
  readonly chunkZ?: number;
}

export interface StructurePlaceResult {
  readonly written: number;
  readonly nonAir: number;
  readonly ops: number;
}

const ID = {
  air: 0,
  rail: defaultState('rail'),
  chest: defaultState('chest'),
  torch: defaultState('torch'),
  oakDoor: defaultState('oak_door'),
  cobble: defaultState('cobblestone'),
  mossy: defaultState('mossy_cobblestone'),
  stoneBricks: defaultState('stone_bricks'),
  oakPlanks: defaultState('oak_planks'),
  sprucePlanks: defaultState('spruce_planks'),
  junglePlanks: defaultState('jungle_planks'),
  glass: defaultState('glass'),
  sandstone: defaultState('sandstone'),
  chiseledSandstone: defaultState('chiseled_sandstone'),
  cutSandstone: defaultState('cut_sandstone'),
  prismarine: defaultState('prismarine'),
  prismarineBricks: defaultState('prismarine_bricks'),
  seaLantern: defaultState('sea_lantern'),
  boneBlock: defaultState('bone_block'),
  amethystBlock: defaultState('amethyst_block'),
  buddingAmethyst: defaultState('budding_amethyst'),
  calcite: defaultState('calcite'),
  smoothBasalt: defaultState('smooth_basalt'),
  bookshelf: defaultState('bookshelf'),
  ironBars: defaultState('iron_bars'),
  stone: defaultState('stone'),
  gravel: defaultState('gravel'),
};

export const STRUCTURE_REGION_CHUNKS = 8;
export const STRUCTURE_REGION_SIZE = STRUCTURE_REGION_CHUNKS * 16;

export const OCEAN_BIOMES: readonly string[] = ['ocean', 'deep_ocean'];
export function isOceanBiome(biome: string): boolean {
  return biome === 'ocean' || biome === 'deep_ocean';
}
export function isLandBiome(biome: string): boolean {
  return !isOceanBiome(biome);
}

export function makeBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): StructureBox {
  return { minX: x0, minY: y0, minZ: z0, maxX: x1, maxY: y1, maxZ: z1 };
}

export function unionBoxes(boxes: readonly StructureBox[]): StructureBox {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const box of boxes) {
    minX = Math.min(minX, box.minX);
    minY = Math.min(minY, box.minY);
    minZ = Math.min(minZ, box.minZ);
    maxX = Math.max(maxX, box.maxX);
    maxY = Math.max(maxY, box.maxY);
    maxZ = Math.max(maxZ, box.maxZ);
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

export function boxesOverlap(a: StructureBox, b: StructureBox): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX &&
    a.minY <= b.maxY && a.maxY >= b.minY &&
    a.minZ <= b.maxZ && a.maxZ >= b.minZ;
}

export function boxIntersectsChunk(box: StructureBox, chunkX: number, chunkZ: number): boolean {
  const minX = chunkX * 16;
  const minZ = chunkZ * 16;
  return box.minX <= minX + 15 && box.maxX >= minX && box.minZ <= minZ + 15 && box.maxZ >= minZ;
}

export function maxGround(terrain: StructureTerrain, x0: number, z0: number, x1: number, z1: number): number {
  let max = WORLD_MIN_Y;
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      const h = terrain.heightAt(x, z);
      if (h > max) max = h;
    }
  }
  return max;
}

class OpBuilder {
  private readonly ops = new Map<string, StructureOp>();

  set(x: number, y: number, z: number, stateId: number): void {
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return;
    this.ops.set(`${x},${y},${z}`, { x, y, z, stateId });
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, stateId: number): void {
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) this.set(x, y, z, stateId);
      }
    }
  }

  list(): StructureOp[] {
    return [...this.ops.values()].sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z);
  }
}

function fillFoundation(
  builder: OpBuilder,
  terrain: StructureTerrain,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  topY: number,
  blockId: number,
): void {
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      const h = terrain.heightAt(x, z);
      for (let y = h + 1; y <= topY; y++) builder.set(x, y, z, blockId);
    }
  }
}

function pickCandidate(
  seed: number,
  salt: number,
  rx: number,
  rz: number,
  terrain: StructureTerrain,
  canSpawn: (biome: string) => boolean,
  jitter = 96,
): { x: number; z: number; biome: string } | null {
  const rng = new Rng(positionHash(rx, rz, salt, seed));
  for (let attempt = 0; attempt < 2; attempt++) {
    const x = rx * STRUCTURE_REGION_SIZE + 16 + rng.nextInt(jitter);
    const z = rz * STRUCTURE_REGION_SIZE + 16 + rng.nextInt(jitter);
    const biome = terrain.biomeNameAt(x, z);
    if (canSpawn(biome)) return { x, z, biome };
  }
  return null;
}

function makeStart(
  type: string,
  seed: number,
  rx: number,
  rz: number,
  originX: number,
  originY: number,
  originZ: number,
  biome: string,
  pieces: StructurePiece[],
): StructureStart {
  return {
    type,
    seed,
    rx,
    rz,
    originX,
    originY,
    originZ,
    biome,
    chunkX: floorDiv(originX, 16),
    chunkZ: floorDiv(originZ, 16),
    boundingBox: unionBoxes(pieces.map((piece) => piece.box)),
    pieces,
  };
}

function buildWatchtower(start: StructureStart, terrain: StructureTerrain): StructureOp[] {
  const builder = new OpBuilder();
  const ox = start.originX;
  const oz = start.originZ;
  const baseY = start.originY;
  const extras = start.pieces.length - 4;
  fillFoundation(builder, terrain, ox, oz, ox + 17, oz + 9, baseY - 1, ID.cobble);
  for (let i = 0; i < extras; i++) {
    const ex = ox + 18 + i * 5;
    fillFoundation(builder, terrain, ex, oz, ex + 3, oz + 3, baseY - 1, ID.cobble);
  }
  builder.box(ox, baseY + 2, oz, ox + 17, baseY + 2, oz + 9, ID.oakPlanks);
  for (let x = 0; x < 18; x += 3) {
    for (let z = 0; z < 10; z += 3) {
      builder.set(ox + x, baseY, oz + z, ID.cobble);
      builder.set(ox + x, baseY + 1, oz + z, ID.oakPlanks);
    }
  }
  builder.box(ox, baseY + 3, oz, ox + 5, baseY + 3, oz + 5, ID.oakPlanks);
  builder.box(ox, baseY + 8, oz, ox + 5, baseY + 8, oz + 5, ID.oakPlanks);
  for (let y = baseY + 4; y <= baseY + 7; y++) {
    for (let x = 0; x <= 5; x++) {
      for (let z = 0; z <= 5; z++) {
        if (x !== 0 && x !== 5 && z !== 0 && z !== 5) continue;
        builder.set(ox + x, y, oz + z, ID.cobble);
      }
    }
  }
  builder.set(ox + 2, baseY + 4, oz, ID.oakDoor);
  builder.set(ox + 2, baseY + 5, oz, ID.oakDoor);
  builder.set(ox + 1, baseY + 6, oz, ID.glass);
  builder.set(ox + 4, baseY + 6, oz, ID.glass);
  builder.set(ox, baseY + 6, oz + 2, ID.glass);
  builder.set(ox, baseY + 6, oz + 3, ID.glass);
  builder.set(ox + 3, baseY + 4, oz + 3, ID.torch);
  builder.box(ox, baseY + 9, oz, ox + 5, baseY + 9, oz + 5, ID.oakPlanks);
  builder.box(ox, baseY + 13, oz, ox + 5, baseY + 13, oz + 5, ID.oakPlanks);
  for (let y = baseY + 10; y <= baseY + 12; y++) {
    for (let x = 0; x <= 5; x++) {
      for (let z = 0; z <= 5; z++) {
        if (x !== 0 && x !== 5 && z !== 0 && z !== 5) continue;
        builder.set(ox + x, y, oz + z, ID.cobble);
      }
    }
  }
  builder.set(ox + 2, baseY + 11, oz, ID.glass);
  builder.set(ox + 3, baseY + 11, oz, ID.glass);
  builder.set(ox + 3, baseY + 11, oz + 3, ID.torch);
  builder.box(ox, baseY + 14, oz, ox + 5, baseY + 15, oz + 5, ID.cobble);
  for (let i = 0; i < extras; i++) {
    const ex = ox + 18 + i * 5;
    builder.box(ex, baseY, oz, ex + 3, baseY + 2, oz + 3, ID.cobble);
    builder.set(ex + 1, baseY + 3, oz + 1, ID.oakPlanks);
    builder.set(ex + 2, baseY + 3, oz + 1, ID.torch);
  }
  return builder.list();
}

export const WATCHTOWER_PROVIDER: StructureProvider = {
  type: 'watchtower',
  salt: 1101,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: isLandBiome,
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const rng = new Rng(positionHash(candidate.x, candidate.z, this.salt, seed));
    const extras = rng.nextInt(4);
    const width = 18 + extras * 5;
    const baseY = maxGround(terrain, candidate.x, candidate.z, candidate.x + width - 1, candidate.z + 9) + 1;
    const pieces: StructurePiece[] = [
      { kind: 'base', box: makeBox(candidate.x, baseY, candidate.z, candidate.x + 17, baseY + 2, candidate.z + 9) },
      { kind: 'tower_lower', box: makeBox(candidate.x, baseY + 3, candidate.z, candidate.x + 5, baseY + 8, candidate.z + 5) },
      { kind: 'tower_upper', box: makeBox(candidate.x, baseY + 9, candidate.z, candidate.x + 5, baseY + 13, candidate.z + 5) },
      { kind: 'roof', box: makeBox(candidate.x, baseY + 14, candidate.z, candidate.x + 5, baseY + 15, candidate.z + 5) },
    ];
    for (let i = 0; i < extras; i++) {
      const ex = candidate.x + 18 + i * 5;
      pieces.push({ kind: `annex_${i}`, box: makeBox(ex, baseY, candidate.z, ex + 3, baseY + 2, candidate.z + 3) });
    }
    return makeStart(this.type, seed, rx, rz, candidate.x, baseY, candidate.z, candidate.biome, pieces);
  },
  build: buildWatchtower,
};

function buildMineshaft(start: StructureStart, terrain: StructureTerrain): StructureOp[] {
  const builder = new OpBuilder();
  const ox = start.originX;
  const oz = start.originZ;
  const y = start.originY;
  fillFoundation(builder, terrain, ox, oz, ox + 13, oz + 6, Math.min(y - 1, y - 1), ID.cobble);
  for (let x = 0; x < 14; x++) {
    for (let z = 0; z < 7; z++) {
      builder.set(ox + x, y - 1, oz + z, ID.oakPlanks);
      if (z === 0 || z === 6) builder.set(ox + x, y, oz + z, ID.oakPlanks);
    }
    if (x % 4 === 0) {
      for (let z = 0; z <= 6; z++) {
        for (let dy = 0; dy <= 3; dy++) builder.set(ox + x, y + dy, oz + z, ID.oakPlanks);
      }
      builder.set(ox + x, y + 2, oz + 2, ID.torch);
    }
    if (x % 2 === 0) builder.set(ox + x, y, oz + 3, ID.rail);
  }
  for (let x = 0; x < 14; x += 7) {
    builder.set(ox + x, y + 1, oz + 1, ID.chest);
  }
  return builder.list();
}

export const MINESHAFT_PROVIDER: StructureProvider = {
  type: 'mineshaft',
  salt: 1201,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: isLandBiome,
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const surface = terrain.heightAt(candidate.x + 6, candidate.z + 3);
    const y = Math.max(WORLD_MIN_Y + 4, Math.min(surface - 10, 58));
    const pieces = [
      { kind: 'corridor', box: makeBox(candidate.x, y - 1, candidate.z, candidate.x + 13, y + 3, candidate.z + 6) },
    ];
    return makeStart(this.type, seed, rx, rz, candidate.x, y, candidate.z, candidate.biome, pieces);
  },
  build: buildMineshaft,
};

function buildStronghold(start: StructureStart, terrain: StructureTerrain): StructureOp[] {
  const builder = new OpBuilder();
  const ox = start.originX;
  const oz = start.originZ;
  const y = start.originY;
  fillFoundation(builder, terrain, ox, oz, ox + 12, oz + 8, y - 1, ID.stoneBricks);
  builder.box(ox, y, oz, ox + 12, y, oz + 8, ID.stoneBricks);
  for (let dy = 1; dy <= 3; dy++) {
    for (let x = 0; x <= 12; x++) {
      for (let z = 0; z <= 8; z++) {
        if (x !== 0 && x !== 12 && z !== 0 && z !== 8) continue;
        const block = (x + z + dy) % 3 === 0 ? ID.mossy : ID.stoneBricks;
        builder.set(ox + x, y + dy, oz + z, block);
      }
    }
  }
  builder.set(ox + 6, y + 1, oz, ID.ironBars);
  builder.set(ox + 6, y + 2, oz, ID.ironBars);
  builder.set(ox + 2, y + 1, oz + 2, ID.chest);
  builder.set(ox + 10, y + 1, oz + 6, ID.chest);
  builder.set(ox + 8, y + 1, oz + 2, ID.bookshelf);
  builder.set(ox + 9, y + 1, oz + 2, ID.bookshelf);
  builder.set(ox + 4, y + 2, oz + 4, ID.torch);
  builder.set(ox + 10, y + 2, oz + 4, ID.torch);
  return builder.list();
}

export const STRONGHOLD_PROVIDER: StructureProvider = {
  type: 'stronghold',
  salt: 1301,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: isLandBiome,
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const rng = new Rng(positionHash(candidate.x, candidate.z, this.salt, seed));
    const y = 20 + rng.nextInt(17);
    const pieces = [
      { kind: 'hall', box: makeBox(candidate.x, y, candidate.z, candidate.x + 12, y + 3, candidate.z + 8) },
    ];
    return makeStart(this.type, seed, rx, rz, candidate.x, y, candidate.z, candidate.biome, pieces);
  },
  build: buildStronghold,
};

function buildDesertTemple(start: StructureStart, terrain: StructureTerrain): StructureOp[] {
  const builder = new OpBuilder();
  const ox = start.originX;
  const oz = start.originZ;
  const y = start.originY;
  fillFoundation(builder, terrain, ox, oz, ox + 8, oz + 8, y - 1, ID.sandstone);
  builder.box(ox, y, oz, ox + 8, y, oz + 8, ID.sandstone);
  for (let dy = 1; dy <= 3; dy++) {
    for (let x = 0; x <= 8; x++) {
      for (let z = 0; z <= 8; z++) {
        if (x !== 0 && x !== 8 && z !== 0 && z !== 8) continue;
        const block = (x === 0 || x === 8) && (z === 0 || z === 8)
          ? ID.chiseledSandstone
          : (dy === 2 && (x === 0 || x === 8 || z === 0 || z === 8) && (x + z) % 4 === 0)
            ? ID.cutSandstone
            : ID.sandstone;
        builder.set(ox + x, y + dy, oz + z, block);
      }
    }
  }
  builder.box(ox, y + 4, oz, ox + 8, y + 4, oz + 8, ID.cutSandstone);
  builder.box(ox + 1, y + 5, oz + 1, ox + 7, y + 5, oz + 7, ID.sandstone);
  builder.box(ox + 2, y + 6, oz + 2, ox + 6, y + 6, oz + 6, ID.chiseledSandstone);
  builder.set(ox + 4, y + 1, oz, ID.oakDoor);
  builder.set(ox + 3, y + 1, oz + 3, ID.chest);
  builder.set(ox + 5, y + 1, oz + 5, ID.chest);
  builder.set(ox + 2, y + 1, oz + 5, ID.torch);
  builder.set(ox + 6, y + 1, oz + 2, ID.torch);
  return builder.list();
}

export const DESERT_TEMPLE_PROVIDER: StructureProvider = {
  type: 'desert_temple',
  salt: 1401,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: (biome) => ['desert', 'savanna', 'plains', 'beach'].includes(biome),
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const y = maxGround(terrain, candidate.x, candidate.z, candidate.x + 8, candidate.z + 8) + 1;
    const pieces = [
      { kind: 'temple', box: makeBox(candidate.x, y, candidate.z, candidate.x + 8, y + 6, candidate.z + 8) },
    ];
    return makeStart(this.type, seed, rx, rz, candidate.x, y, candidate.z, candidate.biome, pieces);
  },
  build: buildDesertTemple,
};

function buildJungleTemple(start: StructureStart, terrain: StructureTerrain): StructureOp[] {
  const builder = new OpBuilder();
  const ox = start.originX;
  const oz = start.originZ;
  const y = start.originY;
  fillFoundation(builder, terrain, ox, oz, ox + 8, oz + 8, y - 1, ID.cobble);
  builder.box(ox, y, oz, ox + 8, y, oz + 8, ID.cobble);
  for (let dy = 1; dy <= 3; dy++) {
    for (let x = 0; x <= 8; x++) {
      for (let z = 0; z <= 8; z++) {
        if (x !== 0 && x !== 8 && z !== 0 && z !== 8) continue;
        const block = (x + z + dy) % 2 === 0 ? ID.mossy : ID.stoneBricks;
        builder.set(ox + x, y + dy, oz + z, block);
      }
    }
  }
  builder.box(ox, y + 4, oz, ox + 8, y + 4, oz + 8, ID.stoneBricks);
  builder.box(ox + 1, y + 5, oz + 1, ox + 7, y + 5, oz + 7, ID.mossy);
  builder.box(ox + 2, y + 6, oz + 2, ox + 6, y + 6, oz + 6, ID.stoneBricks);
  builder.set(ox + 4, y + 1, oz, ID.oakDoor);
  builder.set(ox + 2, y + 1, oz + 2, ID.chest);
  builder.set(ox + 6, y + 1, oz + 6, ID.chest);
  builder.set(ox + 2, y + 1, oz + 6, ID.torch);
  builder.set(ox + 6, y + 1, oz + 2, ID.torch);
  builder.box(ox + 3, y + 1, oz + 3, ox + 5, y + 2, oz + 5, ID.junglePlanks);
  return builder.list();
}

export const JUNGLE_TEMPLE_PROVIDER: StructureProvider = {
  type: 'jungle_temple',
  salt: 1501,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: (biome) => ['jungle', 'swamp', 'forest', 'taiga', 'birch_forest'].includes(biome),
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const y = maxGround(terrain, candidate.x, candidate.z, candidate.x + 8, candidate.z + 8) + 1;
    const pieces = [
      { kind: 'temple', box: makeBox(candidate.x, y, candidate.z, candidate.x + 8, y + 6, candidate.z + 8) },
    ];
    return makeStart(this.type, seed, rx, rz, candidate.x, y, candidate.z, candidate.biome, pieces);
  },
  build: buildJungleTemple,
};

function clearWaterBox(builder: OpBuilder, box: StructureBox): void {
  builder.box(box.minX, box.minY, box.minZ, box.maxX, box.maxY, box.maxZ, ID.air);
}

function buildOceanMonument(start: StructureStart, terrain: StructureTerrain): StructureOp[] {
  const builder = new OpBuilder();
  const box = start.boundingBox;
  clearWaterBox(builder, box);
  const ox = start.originX;
  const oz = start.originZ;
  const y = start.originY;
  fillFoundation(builder, terrain, ox, oz, ox + 8, oz + 8, y - 1, ID.prismarine);
  builder.box(ox, y, oz, ox + 8, y, oz + 8, ID.prismarine);
  for (let dy = 1; dy <= 4; dy++) {
    for (let x = 0; x <= 8; x++) {
      for (let z = 0; z <= 8; z++) {
        if (x !== 0 && x !== 8 && z !== 0 && z !== 8) continue;
        builder.set(ox + x, y + dy, oz + z, (x + z + dy) % 2 === 0 ? ID.prismarine : ID.prismarineBricks);
      }
    }
  }
  builder.box(ox, y + 5, oz, ox + 8, y + 5, oz + 8, ID.prismarineBricks);
  builder.box(ox + 1, y + 6, oz + 1, ox + 7, y + 6, oz + 7, ID.prismarine);
  builder.set(ox + 4, y + 1, oz, ID.seaLantern);
  for (const [cx, cz] of [[0, 0], [8, 0], [0, 8], [8, 8]] as const) {
    builder.set(ox + cx, y + 5, oz + cz, ID.seaLantern);
  }
  builder.set(ox + 4, y + 1, oz + 4, ID.chest);
  return builder.list();
}

export const MONUMENT_PROVIDER: StructureProvider = {
  type: 'monument',
  salt: 1601,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: isOceanBiome,
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const y = terrain.heightAt(candidate.x + 4, candidate.z + 4) + 1;
    const pieces = [
      { kind: 'monument', box: makeBox(candidate.x, y, candidate.z, candidate.x + 8, y + 6, candidate.z + 8) },
    ];
    return makeStart(this.type, seed, rx, rz, candidate.x, y, candidate.z, candidate.biome, pieces);
  },
  build: buildOceanMonument,
};

function buildShipwreck(start: StructureStart, terrain: StructureTerrain): StructureOp[] {
  const builder = new OpBuilder();
  clearWaterBox(builder, start.boundingBox);
  const ox = start.originX;
  const oz = start.originZ;
  const y = start.originY;
  fillFoundation(builder, terrain, ox, oz, ox + 10, oz + 6, y - 1, ID.oakPlanks);
  builder.box(ox, y, oz, ox + 10, y, oz + 6, ID.oakPlanks);
  for (let dy = 1; dy <= 3; dy++) {
    for (let x = 0; x <= 10; x++) {
      for (let z = 0; z <= 6; z++) {
        if (x !== 0 && x !== 10 && z !== 0 && z !== 6) continue;
        builder.set(ox + x, y + dy, oz + z, (x + z + dy) % 3 === 0 ? ID.sprucePlanks : ID.oakPlanks);
      }
    }
  }
  builder.box(ox + 1, y + 2, oz + 1, ox + 9, y + 2, oz + 5, ID.oakPlanks);
  builder.set(ox + 2, y + 1, oz + 3, ID.chest);
  builder.set(ox + 8, y + 1, oz + 3, ID.chest);
  builder.set(ox + 2, y + 2, oz + 3, ID.air);
  builder.set(ox + 8, y + 2, oz + 3, ID.air);
  builder.set(ox + 5, y + 1, oz + 5, ID.torch);
  return builder.list();
}

export const SHIPWRECK_PROVIDER: StructureProvider = {
  type: 'shipwreck',
  salt: 1701,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: (biome) => ['ocean', 'deep_ocean', 'beach'].includes(biome),
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const y = terrain.heightAt(candidate.x + 5, candidate.z + 3) + 1;
    const pieces = [
      { kind: 'shipwreck', box: makeBox(candidate.x, y, candidate.z, candidate.x + 10, y + 4, candidate.z + 6) },
    ];
    return makeStart(this.type, seed, rx, rz, candidate.x, y, candidate.z, candidate.biome, pieces);
  },
  build: buildShipwreck,
};

function buildOceanRuins(start: StructureStart, terrain: StructureTerrain): StructureOp[] {
  const builder = new OpBuilder();
  clearWaterBox(builder, start.boundingBox);
  const ox = start.originX;
  const oz = start.originZ;
  const y = start.originY;
  fillFoundation(builder, terrain, ox, oz, ox + 8, oz + 8, y - 1, ID.stoneBricks);
  builder.box(ox, y, oz, ox + 8, y, oz + 8, ID.stoneBricks);
  for (let dy = 1; dy <= 3; dy++) {
    for (const [x, z] of [[0, 0], [0, 8], [8, 0], [8, 8]] as const) {
      builder.set(ox + x, y + dy, oz + z, dy % 2 === 0 ? ID.mossy : ID.stoneBricks);
    }
  }
  for (let x = 0; x <= 8; x++) {
    builder.set(ox + x, y + 1, oz, x % 2 === 0 ? ID.stoneBricks : ID.mossy);
    builder.set(ox + x, y + 2, oz + 8, x % 3 === 0 ? ID.mossy : ID.stoneBricks);
  }
  for (let z = 0; z <= 8; z++) {
    builder.set(ox, y + 1, oz + z, z % 2 === 0 ? ID.mossy : ID.stoneBricks);
    builder.set(ox + 8, y + 2, oz + z, z % 3 === 0 ? ID.stoneBricks : ID.mossy);
  }
  builder.box(ox + 3, y + 1, oz + 3, ox + 5, y + 2, oz + 5, ID.stoneBricks);
  builder.set(ox + 4, y + 3, oz + 4, ID.mossy);
  return builder.list();
}

export const OCEAN_RUINS_PROVIDER: StructureProvider = {
  type: 'ocean_ruins',
  salt: 1801,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: (biome) => ['ocean', 'deep_ocean', 'beach', 'river'].includes(biome),
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const y = terrain.heightAt(candidate.x + 4, candidate.z + 4) + 1;
    const pieces = [
      { kind: 'ruins', box: makeBox(candidate.x, y, candidate.z, candidate.x + 8, y + 3, candidate.z + 8) },
    ];
    return makeStart(this.type, seed, rx, rz, candidate.x, y, candidate.z, candidate.biome, pieces);
  },
  build: buildOceanRuins,
};

function buildBuriedTreasure(start: StructureStart): StructureOp[] {
  const builder = new OpBuilder();
  clearWaterBox(builder, start.boundingBox);
  const ox = start.originX;
  const oz = start.originZ;
  const y = start.originY;
  for (let dx = -2; dx <= 2; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -2; dz <= 2; dz++) {
        builder.set(ox + dx, y + dy, oz + dz, (dx + dy + dz) % 3 === 0 ? ID.sandstone : ID.stone);
      }
    }
  }
  builder.set(ox, y, oz, ID.chest);
  return builder.list();
}

export const BURIED_TREASURE_PROVIDER: StructureProvider = {
  type: 'buried_treasure',
  salt: 1901,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: (biome) => ['beach', 'ocean', 'deep_ocean'].includes(biome),
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const surface = terrain.heightAt(candidate.x, candidate.z);
    const y = surface - 4;
    const pieces = [
      { kind: 'cache', box: makeBox(candidate.x - 2, y - 1, candidate.z - 2, candidate.x + 2, y + 1, candidate.z + 2) },
    ];
    return makeStart(this.type, seed, rx, rz, candidate.x, y, candidate.z, candidate.biome, pieces);
  },
  build: (start) => buildBuriedTreasure(start),
};

function buildFossil(start: StructureStart): StructureOp[] {
  const builder = new OpBuilder();
  clearWaterBox(builder, start.boundingBox);
  const ox = start.originX;
  const oz = start.originZ;
  const y = start.originY;
  for (let x = 0; x <= 6; x++) {
    for (let dy = 0; dy <= 2; dy++) {
      for (let z = 0; z <= 2; z++) {
        builder.set(ox + x, y + dy, oz + z, ID.boneBlock);
      }
    }
  }
  return builder.list();
}

export const FOSSIL_PROVIDER: StructureProvider = {
  type: 'fossil',
  salt: 2001,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: isLandBiome,
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const y = terrain.heightAt(candidate.x + 3, candidate.z + 1) - 12;
    const pieces = [
      { kind: 'fossil', box: makeBox(candidate.x, y, candidate.z, candidate.x + 6, y + 3, candidate.z + 3) },
    ];
    return makeStart(this.type, seed, rx, rz, candidate.x, y, candidate.z, candidate.biome, pieces);
  },
  build: (start) => buildFossil(start),
};

function buildAmethystGeode(start: StructureStart): StructureOp[] {
  const builder = new OpBuilder();
  clearWaterBox(builder, start.boundingBox);
  const cx = start.originX + 3;
  const cy = start.originY + 3;
  const cz = start.originZ + 3;
  for (let dx = -3; dx <= 3; dx++) {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dz = -3; dz <= 3; dz++) {
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist > 3.05) continue;
        if (dist >= 2.15) builder.set(cx + dx, cy + dy, cz + dz, ID.smoothBasalt);
        else if (dist >= 1.25) {
          const block = (dx + dy + dz) % 4 === 0 ? ID.buddingAmethyst : ID.amethystBlock;
          builder.set(cx + dx, cy + dy, cz + dz, block);
        } else if (dist >= 1.05) builder.set(cx + dx, cy + dy, cz + dz, ID.calcite);
      }
    }
  }
  return builder.list();
}

export const AMETHYST_GEODE_PROVIDER: StructureProvider = {
  type: 'amethyst_geode',
  salt: 2101,
  regionChunks: STRUCTURE_REGION_CHUNKS,
  canSpawn: () => true,
  getStart(seed, rx, rz, terrain) {
    const candidate = pickCandidate(seed, this.salt, rx, rz, terrain, this.canSpawn);
    if (!candidate) return null;
    const y = terrain.heightAt(candidate.x + 3, candidate.z + 3) - 16;
    const pieces = [
      { kind: 'geode', box: makeBox(candidate.x, y, candidate.z, candidate.x + 6, y + 6, candidate.z + 6) },
    ];
    return makeStart(this.type, seed, rx, rz, candidate.x, y, candidate.z, candidate.biome, pieces);
  },
  build: (start) => buildAmethystGeode(start),
};

export const LAND_STRUCTURE_PROVIDERS: readonly StructureProvider[] = Object.freeze([
  WATCHTOWER_PROVIDER,
  MINESHAFT_PROVIDER,
  STRONGHOLD_PROVIDER,
  DESERT_TEMPLE_PROVIDER,
  JUNGLE_TEMPLE_PROVIDER,
]);

export const OCEAN_STRUCTURE_PROVIDERS: readonly StructureProvider[] = Object.freeze([
  MONUMENT_PROVIDER,
  SHIPWRECK_PROVIDER,
  OCEAN_RUINS_PROVIDER,
  BURIED_TREASURE_PROVIDER,
  FOSSIL_PROVIDER,
  AMETHYST_GEODE_PROVIDER,
]);

export const STRUCTURE_PROVIDERS: readonly StructureProvider[] = Object.freeze([
  ...LAND_STRUCTURE_PROVIDERS,
  ...OCEAN_STRUCTURE_PROVIDERS,
]);

const providerByType = new Map<string, StructureProvider>(
  STRUCTURE_PROVIDERS.map((provider) => [provider.type, provider]),
);

export function getStructureProvider(type: string): StructureProvider | undefined {
  return providerByType.get(type);
}

export function structureReferenceAllows(type: string, biome: string): boolean {
  const provider = providerByType.get(type);
  if (!provider) return false;
  return provider.canSpawn(biome);
}

export function buildStructureOps(
  provider: StructureProvider,
  start: StructureStart,
  terrain: StructureTerrain,
): StructureOp[] {
  return provider.build(start, terrain);
}

export function placeStructureStart(
  provider: StructureProvider,
  start: StructureStart,
  terrain: StructureTerrain,
  writer: StructureWriter,
  options: StructurePlaceOptions = {},
): StructurePlaceResult {
  const ops = buildStructureOps(provider, start, terrain);
  let written = 0;
  let nonAir = 0;
  for (const op of ops) {
    if (options.chunkX !== undefined && floorDiv(op.x, 16) !== options.chunkX) continue;
    if (options.chunkZ !== undefined && floorDiv(op.z, 16) !== options.chunkZ) continue;
    writer.setBlock(op.x, op.y, op.z, op.stateId);
    written++;
    if (op.stateId !== 0) nonAir++;
  }
  return { written, nonAir, ops: ops.length };
}

export const placeLayout = placeStructureStart;

export function startBoundingChunks(start: StructureStart): Array<[number, number]> {
  const box = start.boundingBox;
  const minCx = floorDiv(box.minX, 16);
  const maxCx = floorDiv(box.maxX, 16);
  const minCz = floorDiv(box.minZ, 16);
  const maxCz = floorDiv(box.maxZ, 16);
  const chunks: Array<[number, number]> = [];
  for (let cz = minCz; cz <= maxCz; cz++) {
    for (let cx = minCx; cx <= maxCx; cx++) chunks.push([cx, cz]);
  }
  return chunks;
}

export function createSimpleTerrain(seed: number, biomeName = 'plains', height = 64): StructureTerrain {
  return {
    biomeNameAt: () => biomeName,
    heightAt: () => height,
  };
}

export function structureStateBlockName(stateId: number): string {
  return ID.air === stateId ? 'mc:air' : '';
}

export { ID as STRUCTURE_BLOCK_IDS };
