import {
  BIOME_RES,
  CHUNK_SIZE,
  SECTION_COUNT,
  SECTION_SIZE,
  WORLD_MAX_Y,
  WORLD_MIN_Y,
  state as blockStateOf,
} from '@mc/core';
import { floorDiv, floorMod } from '@mc/math';
import { Section } from './section';
import type { BlockEntityLike } from './blockEntity';

export type HeightmapType = 'surface' | 'motionBlocking' | 'oceanFloor';

export interface HeightmapSet {
  surface: Uint16Array;
  motionBlocking: Uint16Array;
  oceanFloor: Uint16Array;
}

const HEIGHTMAP_SIZE = CHUNK_SIZE * CHUNK_SIZE;
const BIOME_COUNT = SECTION_COUNT * BIOME_RES * BIOME_RES * BIOME_RES;
const BIOME_2D_QUERY_Y = 64;

function isSurfaceBlock(stateId: number): boolean {
  return stateId !== 0;
}

function isMotionBlockingBlock(stateId: number): boolean {
  if (stateId === 0) return false;
  return !blockStateOf(stateId).block.liquid;
}

function isOceanFloorBlock(stateId: number): boolean {
  if (stateId === 0) return false;
  return blockStateOf(stateId).block.solid;
}

function encodeHeight(topY: number): number {
  return topY < WORLD_MIN_Y ? 0 : topY + 1 - WORLD_MIN_Y;
}

function decodeHeight(encoded: number): number {
  return encoded === 0 ? WORLD_MIN_Y - 1 : encoded - 1 + WORLD_MIN_Y;
}

export class ChunkColumn {
  readonly cx: number;
  readonly cz: number;
  readonly x0: number;
  readonly z0: number;
  readonly sections: Array<Section | null> = new Array<Section | null>(SECTION_COUNT).fill(null);
  readonly biomes = new Uint8Array(BIOME_COUNT);
  readonly blockEntities = new Map<number, BlockEntityLike>();
  heightmaps: HeightmapSet = {
    surface: new Uint16Array(HEIGHTMAP_SIZE),
    motionBlocking: new Uint16Array(HEIGHTMAP_SIZE),
    oceanFloor: new Uint16Array(HEIGHTMAP_SIZE),
  };
  dirty = false;

  constructor(cx: number, cz: number) {
    this.cx = cx;
    this.cz = cz;
    this.x0 = cx * CHUNK_SIZE;
    this.z0 = cz * CHUNK_SIZE;
  }

  private checkSectionIndex(sectionIndex: number): void {
    if (!Number.isInteger(sectionIndex) || sectionIndex < 0 || sectionIndex >= SECTION_COUNT) {
      throw new RangeError(`Section 索引越界: ${sectionIndex}`);
    }
  }

  private checkLocal(x: number, z: number): void {
    if (!Number.isInteger(x) || !Number.isInteger(z) || x < 0 || x >= CHUNK_SIZE || z < 0 || z >= CHUNK_SIZE) {
      throw new RangeError(`区块局部坐标越界: (${x}, ${z})`);
    }
  }

  private blockEntityKey(x: number, y: number, z: number): number {
    return ((y - WORLD_MIN_Y) * CHUNK_SIZE + x) * CHUNK_SIZE + z;
  }

  isSectionAllocated(sectionIndex: number): boolean {
    this.checkSectionIndex(sectionIndex);
    return this.sections[sectionIndex] !== null;
  }

  getSection(sectionIndex: number): Section | null {
    this.checkSectionIndex(sectionIndex);
    return this.sections[sectionIndex] ?? null;
  }

  ensureSection(sectionIndex: number): Section {
    this.checkSectionIndex(sectionIndex);
    let section = this.sections[sectionIndex];
    if (!section) {
      section = new Section(sectionIndex);
      this.sections[sectionIndex] = section;
    }
    return section;
  }

  get nonAirCount(): number {
    let total = 0;
    for (const section of this.sections) {
      if (section) total += section.nonAirCount;
    }
    return total;
  }

  get byteSize(): number {
    let total = this.biomes.byteLength;
    for (const section of this.sections) {
      if (section) total += section.byteSize;
    }
    return total;
  }

  getBlockState(x: number, y: number, z: number): number {
    this.checkLocal(x, z);
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return 0;
    const sectionIndex = floorDiv(y - WORLD_MIN_Y, SECTION_SIZE);
    const section = this.sections[sectionIndex];
    if (!section) return 0;
    const localY = floorMod(y - WORLD_MIN_Y, SECTION_SIZE);
    return section.getLocal(x, localY, z);
  }

  private updateColumnHeightmaps(x: number, z: number, y: number, oldState: number, newState: number): void {
    const index = z * CHUNK_SIZE + x;
    const update = (map: Uint16Array, predicate: (stateId: number) => boolean): void => {
      const currentTop = decodeHeight(map[index]!);
      const oldMatches = predicate(oldState);
      const newMatches = predicate(newState);
      let top = currentTop;
      if (newMatches) {
        if (y > top) top = y;
      } else if (oldMatches && y === top) {
        let found = WORLD_MIN_Y - 1;
        for (let yy = y - 1; yy >= WORLD_MIN_Y; yy--) {
          if (predicate(this.getBlockState(x, yy, z))) {
            found = yy;
            break;
          }
        }
        top = found;
      }
      map[index] = encodeHeight(top);
    };
    update(this.heightmaps.surface, isSurfaceBlock);
    update(this.heightmaps.motionBlocking, isMotionBlockingBlock);
    update(this.heightmaps.oceanFloor, isOceanFloorBlock);
  }

  recomputeAllHeightmaps(): HeightmapSet {
    const surface = new Uint16Array(HEIGHTMAP_SIZE);
    const motionBlocking = new Uint16Array(HEIGHTMAP_SIZE);
    const oceanFloor = new Uint16Array(HEIGHTMAP_SIZE);
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const index = z * CHUNK_SIZE + x;
        let topSurface = WORLD_MIN_Y - 1;
        let topMotion = WORLD_MIN_Y - 1;
        let topFloor = WORLD_MIN_Y - 1;
        for (let y = WORLD_MAX_Y - 1; y >= WORLD_MIN_Y; y--) {
          const stateId = this.getBlockState(x, y, z);
          if (stateId === 0) continue;
          if (topSurface < WORLD_MIN_Y && isSurfaceBlock(stateId)) topSurface = y;
          if (topMotion < WORLD_MIN_Y && isMotionBlockingBlock(stateId)) topMotion = y;
          if (topFloor < WORLD_MIN_Y && isOceanFloorBlock(stateId)) topFloor = y;
          if (topSurface >= WORLD_MIN_Y && topMotion >= WORLD_MIN_Y && topFloor >= WORLD_MIN_Y) break;
        }
        surface[index] = encodeHeight(topSurface);
        motionBlocking[index] = encodeHeight(topMotion);
        oceanFloor[index] = encodeHeight(topFloor);
      }
    }
    this.heightmaps = { surface, motionBlocking, oceanFloor };
    return this.heightmaps;
  }

  getHeightmapHeight(type: HeightmapType, x: number, z: number): number {
    this.checkLocal(x, z);
    const index = z * CHUNK_SIZE + x;
    return decodeHeight(this.heightmaps[type][index]!);
  }

  setBlockState(x: number, y: number, z: number, stateId: number): void {
    this.checkLocal(x, z);
    if (!Number.isInteger(stateId) || stateId < 0) throw new RangeError(`非法状态 id: ${stateId}`);
    this.dirty = true;
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return;
    const oldState = this.getBlockState(x, y, z);
    const sectionIndex = floorDiv(y - WORLD_MIN_Y, SECTION_SIZE);
    const localY = floorMod(y - WORLD_MIN_Y, SECTION_SIZE);
    if (stateId === 0) {
      this.blockEntities.delete(this.blockEntityKey(x, y, z));
      const section = this.sections[sectionIndex];
      if (section) section.setLocal(x, localY, z, 0);
      this.updateColumnHeightmaps(x, z, y, oldState, 0);
      return;
    }
    const section = this.ensureSection(sectionIndex);
    section.setLocal(x, localY, z, stateId);
    this.updateColumnHeightmaps(x, z, y, oldState, stateId);
  }

  getSkyLight(x: number, y: number, z: number): number {
    this.checkLocal(x, z);
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return 0;
    const sectionIndex = floorDiv(y - WORLD_MIN_Y, SECTION_SIZE);
    const section = this.sections[sectionIndex];
    if (!section) return 0;
    return section.getSkyLight(x, floorMod(y - WORLD_MIN_Y, SECTION_SIZE), z);
  }

  setSkyLight(x: number, y: number, z: number, value: number): void {
    this.checkLocal(x, z);
    this.dirty = true;
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return;
    const sectionIndex = floorDiv(y - WORLD_MIN_Y, SECTION_SIZE);
    const section = this.ensureSection(sectionIndex);
    section.setSkyLight(x, floorMod(y - WORLD_MIN_Y, SECTION_SIZE), z, value);
  }

  getBlockLight(x: number, y: number, z: number): number {
    this.checkLocal(x, z);
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return 0;
    const sectionIndex = floorDiv(y - WORLD_MIN_Y, SECTION_SIZE);
    const section = this.sections[sectionIndex];
    if (!section) return 0;
    return section.getBlockLight(x, floorMod(y - WORLD_MIN_Y, SECTION_SIZE), z);
  }

  setBlockLight(x: number, y: number, z: number, value: number): void {
    this.checkLocal(x, z);
    this.dirty = true;
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return;
    const sectionIndex = floorDiv(y - WORLD_MIN_Y, SECTION_SIZE);
    const section = this.ensureSection(sectionIndex);
    section.setBlockLight(x, floorMod(y - WORLD_MIN_Y, SECTION_SIZE), z, value);
  }

  private biomeIndex(x: number, y: number, z: number): number {
    const bx = floorDiv(x, BIOME_RES);
    const bz = floorDiv(z, BIOME_RES);
    const by = floorDiv(y - WORLD_MIN_Y, BIOME_RES);
    return (by * BIOME_RES + bx) * BIOME_RES + bz;
  }

  setBiome(x: number, y: number, z: number, biome: number): void {
    this.checkLocal(x, z);
    if (!Number.isInteger(biome) || biome < 0 || biome > 255) {
      throw new RangeError(`非法生物群系 id: ${biome}`);
    }
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return;
    this.biomes[this.biomeIndex(x, y, z)] = biome;
    this.dirty = true;
  }

  getBiome(x: number, y: number, z: number): number {
    this.checkLocal(x, z);
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return 0;
    return this.biomes[this.biomeIndex(x, y, z)]!;
  }

  getBiome2D(x: number, z: number): number {
    return this.getBiome(x, BIOME_2D_QUERY_Y, z);
  }

  setBlockEntity(x: number, y: number, z: number, entity: BlockEntityLike | null | undefined): void {
    this.checkLocal(x, z);
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) throw new RangeError(`方块实体 y=${y} 超出世界范围`);
    this.dirty = true;
    const key = this.blockEntityKey(x, y, z);
    if (entity === null || entity === undefined) {
      this.blockEntities.delete(key);
      const section = this.sections[floorDiv(y - WORLD_MIN_Y, SECTION_SIZE)];
      if (section) section.setBlockEntity(x, floorMod(y - WORLD_MIN_Y, SECTION_SIZE), z, null);
      return;
    }
    this.blockEntities.set(key, entity);
    const section = this.ensureSection(floorDiv(y - WORLD_MIN_Y, SECTION_SIZE));
    section.setBlockEntity(x, floorMod(y - WORLD_MIN_Y, SECTION_SIZE), z, entity);
  }

  getBlockEntity(x: number, y: number, z: number): BlockEntityLike | undefined {
    this.checkLocal(x, z);
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return undefined;
    return this.blockEntities.get(this.blockEntityKey(x, y, z));
  }
}
