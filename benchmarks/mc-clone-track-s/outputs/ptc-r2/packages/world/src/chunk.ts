// ChunkColumn（16×384×16）：24 个 Section 惰性分配、高度图/光照/生物群系/方块实体与脏标记。

import { BIOME_RES, CHUNK_SIZE, HORIZONTAL_CHUNK_AREA, SECTION_COUNT, SECTION_SIZE, WORLD_MAX_Y, WORLD_MIN_Y, blocks } from '@mc/core';
import { StateHasher, floorDiv, floorMod } from '@mc/math';
import { Section, type BlockEntityLike } from './section';

type HeightmapKind = 'surface' | 'motionBlocking' | 'oceanFloor';

const BIOMES_PER_SECTION = BIOME_RES * BIOME_RES * BIOME_RES;
const BIOME_2D_Y = 64;

export class ChunkColumn {
  readonly cx: number;
  readonly cz: number;
  readonly x0: number;
  readonly z0: number;
  readonly sections: Array<Section | null> = new Array<Section | null>(SECTION_COUNT).fill(null);
  readonly blockEntities = new Map<string, BlockEntityLike>();
  readonly surface: Uint16Array = new Uint16Array(HORIZONTAL_CHUNK_AREA);
  readonly motionBlocking: Uint16Array = new Uint16Array(HORIZONTAL_CHUNK_AREA);
  readonly oceanFloor: Uint16Array = new Uint16Array(HORIZONTAL_CHUNK_AREA);
  readonly biomes: Uint8Array = new Uint8Array(SECTION_COUNT * BIOMES_PER_SECTION);
  dirty = false;

  constructor(cx: number, cz: number) {
    this.cx = cx;
    this.cz = cz;
    this.x0 = cx * CHUNK_SIZE;
    this.z0 = cz * CHUNK_SIZE;
  }

  private sectionIndexForY(worldY: number): number {
    return floorDiv(worldY - WORLD_MIN_Y, SECTION_SIZE);
  }

  private localYForY(worldY: number): number {
    return floorMod(worldY - WORLD_MIN_Y, SECTION_SIZE);
  }

  private columnIndex(localX: number, localZ: number): number {
    return localX + localZ * CHUNK_SIZE;
  }

  isValidY(worldY: number): boolean {
    return worldY >= WORLD_MIN_Y && worldY < WORLD_MAX_Y;
  }

  isSectionAllocated(sectionIndex: number): boolean {
    return this.sections[sectionIndex] != null;
  }

  getSection(sectionIndex: number): Section | null {
    return this.sections[sectionIndex] ?? null;
  }

  ensureSection(sectionIndex: number): Section {
    if (!Number.isInteger(sectionIndex) || sectionIndex < 0 || sectionIndex >= SECTION_COUNT) {
      throw new RangeError(`Section 索引越界: ${sectionIndex}`);
    }
    let section = this.sections[sectionIndex];
    if (!section) {
      section = new Section(sectionIndex);
      this.sections[sectionIndex] = section;
    }
    return section;
  }

  allocatedSectionCount(): number {
    let count = 0;
    for (const section of this.sections) if (section) count++;
    return count;
  }

  private matchesHeightmap(kind: HeightmapKind, stateId: number): boolean {
    if (stateId === 0) return false;
    if (kind === 'surface') return true;
    const block = blocks.state(stateId).block;
    if (block.liquid || !block.solid) return false;
    if (kind === 'oceanFloor') return !block.alphaTest;
    return true;
  }

  private updateHeightmap(kind: HeightmapKind, map: Uint16Array, localX: number, worldY: number, localZ: number, oldState: number, newState: number): void {
    const idx = this.columnIndex(localX, localZ);
    const currentEncoded = map[idx] ?? 0;
    const currentTopY = currentEncoded === 0 ? -Infinity : currentEncoded + WORLD_MIN_Y - 1;
    const oldMatches = this.matchesHeightmap(kind, oldState);
    const newMatches = this.matchesHeightmap(kind, newState);
    if (newMatches && worldY > currentTopY) {
      map[idx] = worldY + 1 - WORLD_MIN_Y;
      return;
    }
    if (oldMatches && worldY === currentTopY && !newMatches) {
      for (let y = worldY - 1; y >= WORLD_MIN_Y; y--) {
        const state = this.getBlockState(localX, y, localZ);
        if (this.matchesHeightmap(kind, state)) {
          map[idx] = y + 1 - WORLD_MIN_Y;
          return;
        }
      }
      map[idx] = 0;
    }
  }

  recomputeAllHeightmaps(): void {
    this.surface.fill(0);
    this.motionBlocking.fill(0);
    this.oceanFloor.fill(0);
    for (let localZ = 0; localZ < CHUNK_SIZE; localZ++) {
      for (let localX = 0; localX < CHUNK_SIZE; localX++) {
        const idx = this.columnIndex(localX, localZ);
        let foundSurface = false;
        let foundMotion = false;
        let foundOcean = false;
        for (let y = WORLD_MAX_Y - 1; y >= WORLD_MIN_Y; y--) {
          const state = this.getBlockState(localX, y, localZ);
          if (state === 0) continue;
          const encoded = y + 1 - WORLD_MIN_Y;
          if (!foundSurface && this.matchesHeightmap('surface', state)) {
            this.surface[idx] = encoded;
            foundSurface = true;
          }
          if (!foundMotion && this.matchesHeightmap('motionBlocking', state)) {
            this.motionBlocking[idx] = encoded;
            foundMotion = true;
          }
          if (!foundOcean && this.matchesHeightmap('oceanFloor', state)) {
            this.oceanFloor[idx] = encoded;
            foundOcean = true;
          }
          if (foundSurface && foundMotion && foundOcean) break;
        }
      }
    }
  }

  setBlockState(localX: number, worldY: number, localZ: number, stateId: number): void {
    if (!Number.isInteger(localX) || localX < 0 || localX >= CHUNK_SIZE || !Number.isInteger(localZ) || localZ < 0 || localZ >= CHUNK_SIZE) {
      throw new RangeError(`Chunk 局部水平坐标越界: (${localX}, ${localZ})`);
    }
    if (!this.isValidY(worldY)) throw new RangeError(`世界 Y 坐标越界: ${worldY}`);
    const sectionIndex = this.sectionIndexForY(worldY);
    const localY = this.localYForY(worldY);
    const section = this.ensureSection(sectionIndex);
    const oldState = section.getLocal(localX, localY, localZ);
    section.setLocal(localX, localY, localZ, stateId);
    this.updateHeightmap('surface', this.surface, localX, worldY, localZ, oldState, stateId);
    this.updateHeightmap('motionBlocking', this.motionBlocking, localX, worldY, localZ, oldState, stateId);
    this.updateHeightmap('oceanFloor', this.oceanFloor, localX, worldY, localZ, oldState, stateId);
    if (stateId === 0) this.blockEntities.delete(`${localX},${worldY},${localZ}`);
    this.dirty = true;
  }

  getBlockState(localX: number, worldY: number, localZ: number): number {
    if (!this.isValidY(worldY)) return 0;
    if (localX < 0 || localX >= CHUNK_SIZE || localZ < 0 || localZ >= CHUNK_SIZE) return 0;
    const section = this.sections[this.sectionIndexForY(worldY)];
    if (!section) return 0;
    return section.getLocal(localX, this.localYForY(worldY), localZ);
  }

  getSkyLight(localX: number, worldY: number, localZ: number): number {
    if (!this.isValidY(worldY)) return 0;
    const section = this.sections[this.sectionIndexForY(worldY)];
    if (!section) return 0;
    return section.getSkyLight(localX, this.localYForY(worldY), localZ);
  }

  setSkyLight(localX: number, worldY: number, localZ: number, value: number): void {
    if (!this.isValidY(worldY)) throw new RangeError(`世界 Y 坐标越界: ${worldY}`);
    const section = this.ensureSection(this.sectionIndexForY(worldY));
    section.setSkyLight(localX, this.localYForY(worldY), localZ, value);
    this.dirty = true;
  }

  getBlockLight(localX: number, worldY: number, localZ: number): number {
    if (!this.isValidY(worldY)) return 0;
    const section = this.sections[this.sectionIndexForY(worldY)];
    if (!section) return 0;
    return section.getBlockLight(localX, this.localYForY(worldY), localZ);
  }

  setBlockLight(localX: number, worldY: number, localZ: number, value: number): void {
    if (!this.isValidY(worldY)) throw new RangeError(`世界 Y 坐标越界: ${worldY}`);
    const section = this.ensureSection(this.sectionIndexForY(worldY));
    section.setBlockLight(localX, this.localYForY(worldY), localZ, value);
    this.dirty = true;
  }

  private biomeIndex(localX: number, worldY: number, localZ: number): number {
    const sectionIndex = this.sectionIndexForY(worldY);
    const localY = this.localYForY(worldY);
    const bx = floorMod(localX, CHUNK_SIZE) >> 2;
    const bz = floorMod(localZ, CHUNK_SIZE) >> 2;
    const by = localY >> 2;
    return sectionIndex * BIOMES_PER_SECTION + by * 16 + bz * 4 + bx;
  }

  setBiome(localX: number, worldY: number, localZ: number, biomeId: number): void {
    if (!this.isValidY(worldY)) throw new RangeError(`世界 Y 坐标越界: ${worldY}`);
    if (!Number.isInteger(biomeId) || biomeId < 0 || biomeId > 255) throw new RangeError(`非法生物群系 id: ${biomeId}`);
    this.biomes[this.biomeIndex(localX, worldY, localZ)] = biomeId;
  }

  getBiome(localX: number, worldY: number, localZ: number): number {
    if (!this.isValidY(worldY)) return 0;
    return this.biomes[this.biomeIndex(localX, worldY, localZ)] ?? 0;
  }

  fillBiomeColumn(localX: number, localZ: number, biomeId: number): void {
    if (!Number.isInteger(biomeId) || biomeId < 0 || biomeId > 255) throw new RangeError(`非法生物群系 id: ${biomeId}`);
    const bx = floorMod(localX, CHUNK_SIZE) >> 2;
    const bz = floorMod(localZ, CHUNK_SIZE) >> 2;
    for (let sectionIndex = 0; sectionIndex < SECTION_COUNT; sectionIndex++) {
      for (let by = 0; by < BIOME_RES; by++) {
        this.biomes[sectionIndex * BIOMES_PER_SECTION + by * 16 + bz * 4 + bx] = biomeId;
      }
    }
  }

  getBiome2D(localX: number, localZ: number): number {
    return this.getBiome(localX, BIOME_2D_Y, localZ);
  }

  getBlockEntity(localX: number, worldY: number, localZ: number): BlockEntityLike | undefined {
    return this.blockEntities.get(`${localX},${worldY},${localZ}`);
  }

  setBlockEntity(localX: number, worldY: number, localZ: number, entity: BlockEntityLike): void {
    this.blockEntities.set(`${localX},${worldY},${localZ}`, entity);
    this.dirty = true;
  }

  consumeDirty(): boolean {
    const wasDirty = this.dirty;
    this.dirty = false;
    return wasDirty;
  }

  get byteSize(): number {
    let bytes = this.biomes.byteLength;
    for (const section of this.sections) if (section) bytes += section.byteSize;
    return bytes;
  }

  hash(): string {
    const hasher = new StateHasher();
    hasher.updateInt32(this.cx);
    hasher.updateInt32(this.cz);
    for (let sectionIndex = 0; sectionIndex < SECTION_COUNT; sectionIndex++) {
      const section = this.sections[sectionIndex];
      if (!section) continue;
      hasher.updateInt32(sectionIndex);
      for (let y = 0; y < SECTION_SIZE; y++) {
        for (let z = 0; z < SECTION_SIZE; z++) {
          for (let x = 0; x < SECTION_SIZE; x++) {
            hasher.updateUint32(section.getLocal(x, y, z));
          }
        }
      }
    }
    return hasher.digest();
  }
}