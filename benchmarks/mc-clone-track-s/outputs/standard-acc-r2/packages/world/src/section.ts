import { SECTION_SIZE, SECTION_VOLUME } from '@mc/core';
import { BitStorage, DEFAULT_PALETTE_THRESHOLD, Palette } from './storage';
import { LightArray } from './light';
import type { BlockEntityLike } from './blockEntity';

export function sectionLocalIndex(x: number, y: number, z: number): number {
  return (y * SECTION_SIZE + x) * SECTION_SIZE + z;
}

export class Section {
  readonly sectionIndex: number;
  palette: Palette | null = null;
  storage: BitStorage | null = null;
  readonly blockEntities = new Map<number, BlockEntityLike>();
  private airCount = SECTION_VOLUME;
  private randomTicksBuffer: Uint8Array | null = null;
  private skyLight: LightArray | null = null;
  private blockLight: LightArray | null = null;

  constructor(sectionIndex = 0) {
    this.sectionIndex = sectionIndex;
  }

  static fromStates(sectionIndex: number, states: Uint16Array): Section {
    const section = new Section(sectionIndex);
    let nonAir = 0;
    for (let i = 0; i < SECTION_VOLUME; i++) if (states[i] !== 0) nonAir++;
    if (nonAir === 0) return section;
    const palette = new Palette(DEFAULT_PALETTE_THRESHOLD);
    palette.idFor(0);
    const localIds = new Uint16Array(SECTION_VOLUME);
    for (let i = 0; i < SECTION_VOLUME; i++) {
      const stateId = states[i]!;
      if (stateId !== 0) localIds[i] = palette.idFor(stateId);
    }
    const storage = new BitStorage(palette.bitsNeeded, SECTION_VOLUME);
    for (let i = 0; i < SECTION_VOLUME; i++) {
      const localId = localIds[i]!;
      if (localId !== 0) storage.set(i, localId);
    }
    section.palette = palette;
    section.storage = storage;
    section.airCount = SECTION_VOLUME - nonAir;
    return section;
  }

  private checkCoords(x: number, y: number, z: number): void {
    if (x < 0 || x >= SECTION_SIZE || y < 0 || y >= SECTION_SIZE || z < 0 || z >= SECTION_SIZE) {
      throw new RangeError(`Section 局部坐标越界: (${x}, ${y}, ${z})`);
    }
  }

  get nonAirCount(): number {
    return SECTION_VOLUME - this.airCount;
  }

  get bits(): number {
    return this.storage?.bits ?? 0;
  }

  get byteSize(): number {
    let total = 0;
    if (this.storage && this.palette) total += this.storage.byteSize + this.palette.byteSize;
    if (this.skyLight) total += this.skyLight.byteSize;
    if (this.blockLight) total += this.blockLight.byteSize;
    return total;
  }

  get hasLight(): boolean {
    return this.skyLight !== null || this.blockLight !== null;
  }

  private ensureSkyLight(): LightArray {
    if (!this.skyLight) this.skyLight = new LightArray();
    return this.skyLight;
  }

  private ensureBlockLight(): LightArray {
    if (!this.blockLight) this.blockLight = new LightArray();
    return this.blockLight;
  }

  getSkyLightAt(index: number): number {
    return this.skyLight ? this.skyLight.get(index) : 0;
  }

  setSkyLightAt(index: number, value: number): void {
    this.ensureSkyLight().set(index, value);
  }

  getSkyLight(x: number, y: number, z: number): number {
    this.checkCoords(x, y, z);
    return this.getSkyLightAt(sectionLocalIndex(x, y, z));
  }

  setSkyLight(x: number, y: number, z: number, value: number): void {
    this.checkCoords(x, y, z);
    this.setSkyLightAt(sectionLocalIndex(x, y, z), value);
  }

  fillSkyLight(value: number): void {
    this.ensureSkyLight().fill(value);
  }

  getBlockLightAt(index: number): number {
    return this.blockLight ? this.blockLight.get(index) : 0;
  }

  setBlockLightAt(index: number, value: number): void {
    this.ensureBlockLight().set(index, value);
  }

  getBlockLight(x: number, y: number, z: number): number {
    this.checkCoords(x, y, z);
    return this.getBlockLightAt(sectionLocalIndex(x, y, z));
  }

  setBlockLight(x: number, y: number, z: number, value: number): void {
    this.checkCoords(x, y, z);
    this.setBlockLightAt(sectionLocalIndex(x, y, z), value);
  }

  fillBlockLight(value: number): void {
    this.ensureBlockLight().fill(value);
  }

  getBlockEntity(x: number, y: number, z: number): BlockEntityLike | undefined {
    this.checkCoords(x, y, z);
    return this.blockEntities.get(sectionLocalIndex(x, y, z));
  }

  setBlockEntity(x: number, y: number, z: number, entity: BlockEntityLike | null | undefined): void {
    this.checkCoords(x, y, z);
    const index = sectionLocalIndex(x, y, z);
    if (entity === null || entity === undefined) this.blockEntities.delete(index);
    else this.blockEntities.set(index, entity);
  }

  countBlockEntities(): number {
    return this.blockEntities.size;
  }

  get randomTicks(): Uint8Array {
    if (!this.randomTicksBuffer) this.randomTicksBuffer = new Uint8Array(SECTION_VOLUME);
    return this.randomTicksBuffer;
  }

  getLocalByIndex(index: number): number {
    if (!Number.isInteger(index) || index < 0 || index >= SECTION_VOLUME) {
      throw new RangeError(`Section 索引越界: ${index}`);
    }
    if (!this.storage || !this.palette) return 0;
    return this.palette.valueFor(this.storage.get(index));
  }

  getLocal(x: number, y: number, z: number): number {
    this.checkCoords(x, y, z);
    return this.getLocalByIndex(sectionLocalIndex(x, y, z));
  }

  private capturePaletteValues(): number[] | null {
    if (!this.palette || this.palette.paletteMode === 'global') return null;
    const values = new Array<number>(this.palette.size);
    for (let i = 0; i < values.length; i++) values[i] = this.palette.valueFor(i);
    return values;
  }

  private repackBits(newBits: number, oldPaletteValues: number[] | null): void {
    const oldStorage = this.storage!;
    const palette = this.palette!;
    const newStorage = new BitStorage(newBits, SECTION_VOLUME);
    const upgradedToGlobal = palette.paletteMode === 'global' && oldPaletteValues !== null;
    for (let i = 0; i < SECTION_VOLUME; i++) {
      const oldRaw = oldStorage.get(i);
      if (oldRaw === 0) continue;
      const newRaw = upgradedToGlobal ? oldPaletteValues![oldRaw]! : oldRaw;
      newStorage.set(i, newRaw);
    }
    this.storage = newStorage;
  }

  setLocal(x: number, y: number, z: number, stateId: number): void {
    this.checkCoords(x, y, z);
    if (!Number.isInteger(stateId) || stateId < 0) throw new RangeError(`非法状态 id: ${stateId}`);
    const index = sectionLocalIndex(x, y, z);
    const oldState = this.getLocalByIndex(index);
    if (stateId === 0) {
      this.blockEntities.delete(index);
      if (!this.storage || !this.palette || oldState === 0) return;
      const airLocal = this.palette.idFor(0);
      this.storage.set(index, airLocal);
      this.airCount++;
      return;
    }
    if (!this.storage || !this.palette) {
      this.palette = new Palette(DEFAULT_PALETTE_THRESHOLD);
      this.palette.idFor(0);
      this.storage = new BitStorage(4, SECTION_VOLUME);
    }
    const oldValues = this.capturePaletteValues();
    const localId = this.palette.idFor(stateId);
    const requiredBits = this.palette.bitsNeeded;
    if (requiredBits !== this.storage.bits) this.repackBits(requiredBits, oldValues);
    this.storage.set(index, localId);
    if (oldState === 0) this.airCount--;
  }
}
