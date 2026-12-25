import {
  AIR_STATE,
  blockOf,
  CHUNK_SIZE,
  SEA_LEVEL,
  SECTION_COUNT,
  SECTION_SIZE,
  WORLD_MAX_Y,
  WORLD_MIN_Y,
} from "@mc/core";
import { Section, type BlockEntityLike } from "./section";

const BIOME_SIZE = 4;
const BIOME_SECTION_VOLUME = BIOME_SIZE * BIOME_SIZE * BIOME_SIZE;
const HEIGHTMAP_SIZE = CHUNK_SIZE * CHUNK_SIZE;

export class ChunkColumn {
  readonly cx: number;
  readonly cz: number;
  readonly x0: number;
  readonly z0: number;
  readonly sections: Array<Section | null>;
  readonly surface = new Uint16Array(HEIGHTMAP_SIZE);
  readonly motionBlocking = new Uint16Array(HEIGHTMAP_SIZE);
  readonly oceanFloor = new Uint16Array(HEIGHTMAP_SIZE);
  readonly heightmaps = {
    surface: this.surface,
    motionBlocking: this.motionBlocking,
    oceanFloor: this.oceanFloor,
  };
  readonly biomes = new Uint8Array(SECTION_COUNT * BIOME_SECTION_VOLUME);
  readonly blockEntities = new Map<string, BlockEntityLike>();
  dirty = false;

  constructor(cx: number, cz: number) {
    this.cx = Math.floor(cx);
    this.cz = Math.floor(cz);
    this.x0 = this.cx * CHUNK_SIZE;
    this.z0 = this.cz * CHUNK_SIZE;
    this.sections = new Array<Section | null>(SECTION_COUNT).fill(null);
  }

  private validateLocalXZ(localX: number, localZ: number, label: string): void {
    if (
      !Number.isInteger(localX) ||
      !Number.isInteger(localZ) ||
      localX < 0 ||
      localX >= CHUNK_SIZE ||
      localZ < 0 ||
      localZ >= CHUNK_SIZE
    ) {
      throw new RangeError(`${label} 局部 XZ 越界: (${localX},${localZ})`);
    }
  }

  sectionIndexForY(y: number): number {
    return Math.floor((y - WORLD_MIN_Y) / SECTION_SIZE);
  }

  isSectionAllocated(index: number): boolean {
    return (
      Number.isInteger(index) &&
      index >= 0 &&
      index < SECTION_COUNT &&
      this.sections[index] != null
    );
  }

  getSection(index: number): Section | null {
    if (!Number.isInteger(index) || index < 0 || index >= SECTION_COUNT) {
      throw new RangeError(`Section 索引越界: ${index}`);
    }
    return this.sections[index] ?? null;
  }

  private getOrCreateSection(index: number): Section {
    if (!Number.isInteger(index) || index < 0 || index >= SECTION_COUNT) {
      throw new RangeError(`Section 索引越界: ${index}`);
    }
    let section = this.sections[index];
    if (!section) {
      section = new Section(index);
      this.sections[index] = section;
    }
    return section;
  }

  private localYFor(worldY: number, sectionIndex: number): number {
    return worldY - WORLD_MIN_Y - sectionIndex * SECTION_SIZE;
  }

  getBlockState(localX: number, worldY: number, localZ: number): number {
    if (worldY < WORLD_MIN_Y || worldY >= WORLD_MAX_Y) return AIR_STATE;
    this.validateLocalXZ(localX, localZ, "Chunk");
    const sectionIndex = this.sectionIndexForY(worldY);
    const section = this.sections[sectionIndex];
    if (!section) return AIR_STATE;
    return section.getLocal(localX, this.localYFor(worldY, sectionIndex), localZ);
  }

  setBlockState(localX: number, worldY: number, localZ: number, state: number): boolean {
    if (worldY < WORLD_MIN_Y || worldY >= WORLD_MAX_Y) return false;
    this.validateLocalXZ(localX, localZ, "Chunk");
    const iy = Math.floor(worldY);
    const sectionIndex = this.sectionIndexForY(iy);
    if (state === AIR_STATE && this.sections[sectionIndex] == null) return false;
    const section = this.getOrCreateSection(sectionIndex);
    const localY = this.localYFor(iy, sectionIndex);
    section.setLocal(localX, localY, localZ, state);
    if (state === AIR_STATE) this.blockEntities.delete(`${localX},${iy},${localZ}`);
    this.recomputeColumnHeightmaps(localX, localZ);
    this.dirty = true;
    return true;
  }

  // 批量生成路径：直接写 Section，不逐次重算高度图，调用方生成结束后统一 recomputeAllHeightmaps。
  setBlockStateRaw(localX: number, worldY: number, localZ: number, state: number): boolean {
    if (worldY < WORLD_MIN_Y || worldY >= WORLD_MAX_Y) return false;
    this.validateLocalXZ(localX, localZ, "Chunk");
    const iy = Math.floor(worldY);
    const sectionIndex = this.sectionIndexForY(iy);
    if (state === AIR_STATE && this.sections[sectionIndex] == null) return false;
    const section = this.getOrCreateSection(sectionIndex);
    section.setLocal(localX, this.localYFor(iy, sectionIndex), localZ, state);
    return true;
  }

  fillColumnRaw(
    localX: number,
    localZ: number,
    fromY: number,
    toY: number,
    state: number,
  ): void {
    this.validateLocalXZ(localX, localZ, "Chunk");
    const startY = Math.max(WORLD_MIN_Y, Math.floor(fromY));
    const endY = Math.min(WORLD_MAX_Y - 1, Math.floor(toY));
    if (startY > endY) return;
    let sectionIndex = this.sectionIndexForY(startY);
    const endSection = this.sectionIndexForY(endY);
    for (; sectionIndex <= endSection; sectionIndex++) {
      const section = this.getOrCreateSection(sectionIndex);
      const sectionStartY = WORLD_MIN_Y + sectionIndex * SECTION_SIZE;
      const localFrom = Math.max(0, startY - sectionStartY);
      const localTo = Math.min(SECTION_SIZE - 1, endY - sectionStartY);
      section.fillLocalColumn(localX, localZ, localFrom, localTo, state);
    }
  }

  private recomputeColumnHeightmaps(localX: number, localZ: number): void {
    let surfaceY = -1;
    let motionY = -1;
    let oceanY = -1;
    for (let y = WORLD_MAX_Y - 1; y >= WORLD_MIN_Y; y--) {
      const state = this.getBlockState(localX, y, localZ);
      if (state === AIR_STATE) continue;
      const block = blockOf(state);
      if (surfaceY < 0) surfaceY = y;
      if (motionY < 0 && !block.liquid) motionY = y;
      if (oceanY < 0 && block.solid) oceanY = y;
      if (surfaceY >= 0 && motionY >= 0 && oceanY >= 0) break;
    }
    const encode = (y: number): number => (y < 0 ? 0 : y + 1 - WORLD_MIN_Y);
    const idx = (localZ << 4) | localX;
    this.surface[idx] = encode(surfaceY);
    this.motionBlocking[idx] = encode(motionY);
    this.oceanFloor[idx] = encode(oceanY);
  }

  recomputeAllHeightmaps(): void {
    this.surface.fill(0);
    this.motionBlocking.fill(0);
    this.oceanFloor.fill(0);
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        this.recomputeColumnHeightmaps(x, z);
      }
    }
  }

  private biomeIndex(localX: number, worldY: number, localZ: number): number | null {
    if (worldY < WORLD_MIN_Y || worldY >= WORLD_MAX_Y) return null;
    const sectionIndex = this.sectionIndexForY(Math.floor(worldY));
    const localY = worldY - WORLD_MIN_Y - sectionIndex * SECTION_SIZE;
    const bx = localX >> 2;
    const bz = localZ >> 2;
    const by = Math.floor(localY) >> 2;
    return sectionIndex * BIOME_SECTION_VOLUME + by * 16 + bz * 4 + bx;
  }

  setBiome(localX: number, worldY: number, localZ: number, biome: number): boolean {
    this.validateLocalXZ(localX, localZ, "Biome");
    if (!Number.isInteger(biome) || biome < 0 || biome > 255) {
      throw new RangeError(`非法生物群系 id: ${biome}`);
    }
    const idx = this.biomeIndex(localX, worldY, localZ);
    if (idx === null) return false;
    this.biomes[idx] = biome;
    this.dirty = true;
    return true;
  }

  getBiome(localX: number, worldY: number, localZ: number): number {
    this.validateLocalXZ(localX, localZ, "Biome");
    const idx = this.biomeIndex(localX, worldY, localZ);
    if (idx === null) return 0;
    return this.biomes[idx]!;
  }

  getBiome2D(localX: number, localZ: number): number {
    return this.getBiome(localX, SEA_LEVEL, localZ);
  }

  getSkyLight(localX: number, worldY: number, localZ: number): number {
    if (worldY < WORLD_MIN_Y || worldY >= WORLD_MAX_Y) return 0;
    this.validateLocalXZ(localX, localZ, "Light");
    const sectionIndex = this.sectionIndexForY(worldY);
    const section = this.sections[sectionIndex];
    if (!section) return 0;
    return section.getSkyLight(localX, this.localYFor(worldY, sectionIndex), localZ);
  }

  setSkyLight(localX: number, worldY: number, localZ: number, value: number): boolean {
    if (worldY < WORLD_MIN_Y || worldY >= WORLD_MAX_Y) return false;
    this.validateLocalXZ(localX, localZ, "Light");
    const sectionIndex = this.sectionIndexForY(worldY);
    const section = this.getOrCreateSection(sectionIndex);
    section.setSkyLight(localX, this.localYFor(worldY, sectionIndex), localZ, value);
    this.dirty = true;
    return true;
  }

  getBlockLight(localX: number, worldY: number, localZ: number): number {
    if (worldY < WORLD_MIN_Y || worldY >= WORLD_MAX_Y) return 0;
    this.validateLocalXZ(localX, localZ, "Light");
    const sectionIndex = this.sectionIndexForY(worldY);
    const section = this.sections[sectionIndex];
    if (!section) return 0;
    return section.getBlockLight(localX, this.localYFor(worldY, sectionIndex), localZ);
  }

  setBlockLight(localX: number, worldY: number, localZ: number, value: number): boolean {
    if (worldY < WORLD_MIN_Y || worldY >= WORLD_MAX_Y) return false;
    this.validateLocalXZ(localX, localZ, "Light");
    const sectionIndex = this.sectionIndexForY(worldY);
    const section = this.getOrCreateSection(sectionIndex);
    section.setBlockLight(localX, this.localYFor(worldY, sectionIndex), localZ, value);
    this.dirty = true;
    return true;
  }

  getBlockEntity(localX: number, worldY: number, localZ: number): BlockEntityLike | undefined {
    return this.blockEntities.get(`${localX},${Math.floor(worldY)},${localZ}`);
  }

  setBlockEntity(
    localX: number,
    worldY: number,
    localZ: number,
    blockEntity: BlockEntityLike,
  ): boolean {
    if (worldY < WORLD_MIN_Y || worldY >= WORLD_MAX_Y) return false;
    this.validateLocalXZ(localX, localZ, "BlockEntity");
    const iy = Math.floor(worldY);
    const sectionIndex = this.sectionIndexForY(iy);
    const section = this.getOrCreateSection(sectionIndex);
    section.setBlockEntity(localX, this.localYFor(iy, sectionIndex), localZ, blockEntity);
    this.blockEntities.set(`${localX},${iy},${localZ}`, blockEntity);
    this.dirty = true;
    return true;
  }

  get byteSize(): number {
    let total = this.biomes.byteLength;
    for (const section of this.sections) {
      if (section) total += section.byteSize;
    }
    return total;
  }
}
