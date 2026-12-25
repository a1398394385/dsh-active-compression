import { WORLD_MAX_Y, WORLD_MIN_Y, defaultState } from '@mc/core';
import { Rng, floorDiv, positionHash } from '@mc/math';
import {
  STRUCTURE_BLOCK_IDS as ID,
  makeBox,
  maxGround,
  unionBoxes,
  type StructureBox,
  type StructureOp,
  type StructurePiece,
  type StructurePlaceOptions,
  type StructureStart,
  type StructureTerrain,
  type StructureWriter,
} from './structures';

export const VILLAGE_REGION_CHUNKS = 16;
export const VILLAGE_REGION_SIZE = VILLAGE_REGION_CHUNKS * 16;
export const VILLAGE_SALT = 3101;

export type VillageVariant = 'plains' | 'desert';

export interface VillageStart extends StructureStart {
  readonly type: 'village';
  readonly variant: VillageVariant;
  readonly buildings: number;
}

export interface VillagePlaceResult {
  readonly written: number;
  readonly nonAir: number;
  readonly ops: number;
  readonly buildings: number;
  readonly variant: VillageVariant;
  readonly houses: readonly StructureBox[];
}

export function isVillageBiome(biome: string): boolean {
  return biome === 'plains' || biome === 'savanna' || biome === 'desert';
}

class VillageBuilder {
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

function houseBoxes(
  seed: number,
  originX: number,
  originZ: number,
  buildings: number,
  terrain: StructureTerrain,
): { pieces: StructurePiece[]; floorYs: number[] } {
  const slots: Array<[number, number]> = [
    [originX + 2, originZ - 10],
    [originX + 12, originZ - 10],
    [originX + 22, originZ - 10],
    [originX + 7, originZ + 5],
    [originX + 17, originZ + 5],
  ];
  void seed;
  const pieces: StructurePiece[] = [];
  const floorYs: number[] = [];
  for (let i = 0; i < buildings; i++) {
    const [hx, hz] = slots[i]!;
    const floorY = maxGround(terrain, hx, hz, hx + 6, hz + 6) + 2;
    floorYs.push(floorY);
    pieces.push({
      kind: `house_${i}`,
      box: makeBox(hx, floorY - 2, hz, hx + 6, floorY + 4, hz + 6),
    });
  }
  return { pieces, floorYs };
}

export function createVillageStart(
  seed: number,
  rx: number,
  rz: number,
  terrain: StructureTerrain,
): VillageStart | null {
  const candidateRng = new Rng(positionHash(rx, rz, VILLAGE_SALT, seed));
  let originX = 0;
  let originZ = 0;
  let biome = '';
  let found = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    originX = rx * VILLAGE_REGION_SIZE + 32 + candidateRng.nextInt(160);
    originZ = rz * VILLAGE_REGION_SIZE + 32 + candidateRng.nextInt(160);
    biome = terrain.biomeNameAt(originX, originZ);
    if (isVillageBiome(biome)) {
      found = true;
      break;
    }
  }
  if (!found) return null;
  const layoutRng = new Rng(positionHash(originX, originZ, VILLAGE_SALT, seed));
  const buildings = 3 + layoutRng.nextInt(3);
  const variant: VillageVariant = biome === 'desert' ? 'desert' : 'plains';
  const { pieces } = houseBoxes(seed, originX, originZ, buildings, terrain);
  const roadMinX = originX - 4;
  const roadMaxX = originX + 32;
  let roadMinY = WORLD_MAX_Y;
  let roadMaxY = WORLD_MIN_Y;
  for (let x = roadMinX; x <= roadMaxX; x++) {
    for (let z = originZ - 1; z <= originZ + 1; z++) {
      const h = terrain.heightAt(x, z);
      if (h < roadMinY) roadMinY = h;
      if (h > roadMaxY) roadMaxY = h;
    }
  }
  const roadBox = makeBox(roadMinX, roadMinY, originZ - 1, roadMaxX, roadMaxY, originZ + 1);
  const boundingBox = unionBoxes([...pieces.map((piece) => piece.box), roadBox]);
  return {
    type: 'village',
    seed,
    rx,
    rz,
    originX,
    originY: terrain.heightAt(originX, originZ),
    originZ,
    biome,
    chunkX: floorDiv(originX, 16),
    chunkZ: floorDiv(originZ, 16),
    boundingBox,
    pieces,
    variant,
    buildings,
  };
}

export function buildVillageOps(start: VillageStart, terrain: StructureTerrain): StructureOp[] {
  const builder = new VillageBuilder();
  const desert = start.variant === 'desert';
  const wall = desert ? ID.sandstone : ID.oakPlanks;
  const corner = desert ? ID.chiseledSandstone : ID.cobble;
  const roof = desert ? ID.cutSandstone : ID.cobble;
  const roofTrim = desert ? ID.chiseledSandstone : ID.oakPlanks;
  const floor = desert ? ID.cutSandstone : ID.oakPlanks;
  const roadMain = desert ? ID.sandstone : ID.cobble;
  const roadAlt = desert ? ID.cutSandstone : ID.gravel;
  const foundation = ID.cobble;
  for (let i = 0; i < start.buildings; i++) {
    const piece = start.pieces[i]!;
    const box = piece.box;
    const x0 = box.minX;
    const x1 = box.maxX;
    const z0 = box.minZ;
    const z1 = box.maxZ;
    const floorY = box.minY + 2;
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        const h = terrain.heightAt(x, z);
        for (let y = h + 1; y <= floorY - 3; y++) builder.set(x, y, z, foundation);
        builder.set(x, floorY - 2, z, foundation);
        builder.set(x, floorY - 1, z, foundation);
      }
    }
    builder.box(x0, floorY, z0, x1, floorY, z1, floor);
    for (let y = floorY + 1; y <= floorY + 3; y++) {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          if (x !== x0 && x !== x1 && z !== z0 && z !== z1) continue;
          const isCorner = (x === x0 || x === x1) && (z === z0 || z === z1);
          builder.set(x, y, z, isCorner ? corner : wall);
        }
      }
    }
    const centerX = x0 + 3;
    const centerZ = z0 + 3;
    builder.set(centerX, floorY + 1, z0, ID.oakDoor);
    builder.set(centerX, floorY + 2, z0, ID.oakDoor);
    builder.set(x0 + 1, floorY + 2, z0, ID.glass);
    builder.set(x1 - 1, floorY + 2, z0, ID.glass);
    builder.set(x0, floorY + 2, centerZ, ID.glass);
    builder.set(x1, floorY + 2, centerZ, ID.glass);
    builder.set(x0 + 1, floorY + 1, z0 + 1, ID.torch);
    builder.set(x1 - 1, floorY + 1, z1 - 1, ID.torch);
    builder.box(x0, floorY + 4, z0, x1, floorY + 4, z1, roof);
    for (const [cx, cz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]] as const) {
      builder.set(cx, floorY + 4, cz, roofTrim);
    }
  }
  const roadMinX = start.originX - 4;
  const roadMaxX = start.originX + 32;
  for (let x = roadMinX; x <= roadMaxX; x++) {
    for (let z = start.originZ - 1; z <= start.originZ + 1; z++) {
      const y = terrain.heightAt(x, z);
      const block = (x + z) % 2 === 0 ? roadMain : roadAlt;
      builder.set(x, y, z, block);
    }
  }
  return builder.list();
}

export function placeVillageStart(
  start: VillageStart,
  terrain: StructureTerrain,
  writer: StructureWriter,
  options: StructurePlaceOptions = {},
): VillagePlaceResult {
  const ops = buildVillageOps(start, terrain);
  let written = 0;
  let nonAir = 0;
  for (const op of ops) {
    if (options.chunkX !== undefined && floorDiv(op.x, 16) !== options.chunkX) continue;
    if (options.chunkZ !== undefined && floorDiv(op.z, 16) !== options.chunkZ) continue;
    writer.setBlock(op.x, op.y, op.z, op.stateId);
    written++;
    if (op.stateId !== 0) nonAir++;
  }
  return {
    written,
    nonAir,
    ops: ops.length,
    buildings: start.buildings,
    variant: start.variant,
    houses: start.pieces.map((piece) => piece.box),
  };
}

export function villageBlockId(name: string): number {
  return defaultState(name);
}
