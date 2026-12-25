// Section（16³）：调色板 + 位存储 + 方块实体索引 + 延迟随机刻队列 + 按需光照 nibble。

import { LIGHT_MAX, LIGHT_SECTION_BYTES, SECTION_SIZE, SECTION_VOLUME } from '@mc/core';
import { BitStorage } from './storage';
import { Palette } from './palette';

export interface BlockEntityLike {
  type: string;
  data: Record<string, unknown>;
}

const NIBBLE_BYTES = LIGHT_SECTION_BYTES;

export class Section {
  readonly sectionY: number;
  private palette = new Palette();
  private storage: BitStorage;
  private usingGlobal = false;
  private nonAir = 0;
  private randomTicksArray: Uint8Array | null = null;
  private skyLight: Uint8Array | null = null;
  private blockLight: Uint8Array | null = null;
  private readonly blockEntities = new Map<number, BlockEntityLike>();

  constructor(sectionY = 0) {
    this.sectionY = sectionY;
    this.palette.idFor(0);
    this.storage = new BitStorage(4, SECTION_VOLUME);
  }

  private indexOf(x: number, y: number, z: number): number {
    if (x < 0 || x >= SECTION_SIZE || y < 0 || y >= SECTION_SIZE || z < 0 || z >= SECTION_SIZE) {
      throw new RangeError(`Section 局部坐标越界: (${x},${y},${z})`);
    }
    return (y << 8) | (z << 4) | x;
  }

  private getByIndex(index: number): number {
    if (this.usingGlobal) return this.storage.get(index);
    return this.palette.valueFor(this.storage.get(index));
  }

  getLocal(x: number, y: number, z: number): number {
    return this.getByIndex(this.indexOf(x, y, z));
  }

  setLocal(x: number, y: number, z: number, stateId: number): void {
    if (!Number.isInteger(stateId) || stateId < 0 || stateId > 65535) {
      throw new RangeError(`非法方块状态: ${stateId}`);
    }
    const index = this.indexOf(x, y, z);
    const oldState = this.getByIndex(index);
    if (!this.usingGlobal) {
      const paletteId = this.palette.idFor(stateId);
      if (this.palette.isGlobal) {
        const oldStorage = this.storage;
        const newStorage = new BitStorage(16, SECTION_VOLUME);
        for (let i = 0; i < SECTION_VOLUME; i++) {
          const oldValue = this.palette.valueFor(oldStorage.get(i));
          newStorage.set(i, oldValue);
        }
        this.storage = newStorage;
        this.usingGlobal = true;
        this.storage.set(index, stateId);
      } else {
        if (this.palette.bitsNeeded > this.storage.bits) {
          const oldStorage = this.storage;
          const newStorage = new BitStorage(this.palette.bitsNeeded, SECTION_VOLUME);
          for (let i = 0; i < SECTION_VOLUME; i++) newStorage.set(i, oldStorage.get(i));
          this.storage = newStorage;
        }
        this.storage.set(index, paletteId);
      }
    } else {
      this.storage.set(index, stateId);
    }
    if (oldState === 0 && stateId !== 0) this.nonAir++;
    else if (oldState !== 0 && stateId === 0) this.nonAir--;
    if (stateId === 0 && this.blockEntities.has(index)) this.blockEntities.delete(index);
  }

  fillAll(stateId: number): void {
    if (!Number.isInteger(stateId) || stateId < 0 || stateId > 65535) {
      throw new RangeError(`非法方块状态: ${stateId}`);
    }
    const palette = new Palette();
    palette.idFor(stateId);
    this.palette = palette;
    this.storage = new BitStorage(4, SECTION_VOLUME);
    this.usingGlobal = false;
    this.nonAir = stateId === 0 ? 0 : SECTION_VOLUME;
    this.blockEntities.clear();
  }

  get nonAirCount(): number { return this.nonAir; }
  get bits(): number { return this.usingGlobal ? 16 : this.storage.bits; }
  get paletteSize(): number { return this.usingGlobal ? 65536 : this.palette.size; }
  get hasRandomTicks(): boolean { return this.randomTicksArray !== null; }

  get randomTicks(): Uint8Array {
    if (!this.randomTicksArray) this.randomTicksArray = new Uint8Array(SECTION_VOLUME);
    return this.randomTicksArray;
  }

  private checkLightValue(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > LIGHT_MAX) {
      throw new RangeError(`光照值越界: ${value}（允许 0-${LIGHT_MAX}）`);
    }
  }

  private readNibble(data: Uint8Array, index: number): number {
    const byte = data[index >> 1] ?? 0;
    return (index & 1) === 0 ? byte & 0x0f : (byte >> 4) & 0x0f;
  }

  private writeNibble(data: Uint8Array, index: number, value: number): void {
    const byteIndex = index >> 1;
    const current = data[byteIndex] ?? 0;
    data[byteIndex] = (index & 1) === 0 ? (current & 0xf0) | value : (current & 0x0f) | (value << 4);
  }

  getSkyLight(x: number, y: number, z: number): number {
    const index = this.indexOf(x, y, z);
    return this.skyLight ? this.readNibble(this.skyLight, index) : 0;
  }

  setSkyLight(x: number, y: number, z: number, value: number): void {
    this.checkLightValue(value);
    const index = this.indexOf(x, y, z);
    if (!this.skyLight) this.skyLight = new Uint8Array(NIBBLE_BYTES);
    this.writeNibble(this.skyLight, index, value);
  }

  getBlockLight(x: number, y: number, z: number): number {
    const index = this.indexOf(x, y, z);
    return this.blockLight ? this.readNibble(this.blockLight, index) : 0;
  }

  setBlockLight(x: number, y: number, z: number, value: number): void {
    this.checkLightValue(value);
    const index = this.indexOf(x, y, z);
    if (!this.blockLight) this.blockLight = new Uint8Array(NIBBLE_BYTES);
    this.writeNibble(this.blockLight, index, value);
  }

  fillSkyLight(value: number): void {
    this.checkLightValue(value);
    if (!this.skyLight) this.skyLight = new Uint8Array(NIBBLE_BYTES);
    this.skyLight.fill(((value << 4) | value) & 0xff);
  }

  fillBlockLight(value: number): void {
    this.checkLightValue(value);
    if (!this.blockLight) this.blockLight = new Uint8Array(NIBBLE_BYTES);
    this.blockLight.fill(((value << 4) | value) & 0xff);
  }

  get byteSize(): number {
    let bytes = this.storage.byteSize + (this.usingGlobal ? 0 : this.palette.size * 2);
    if (this.skyLight) bytes += NIBBLE_BYTES;
    if (this.blockLight) bytes += NIBBLE_BYTES;
    if (this.randomTicksArray) bytes += this.randomTicksArray.byteLength;
    return bytes;
  }

  get hasSkyLight(): boolean { return this.skyLight !== null; }
  get hasBlockLight(): boolean { return this.blockLight !== null; }
  get hasLight(): boolean { return this.skyLight !== null || this.blockLight !== null; }

  getBlockEntity(x: number, y: number, z: number): BlockEntityLike | undefined {
    return this.blockEntities.get(this.indexOf(x, y, z));
  }

  setBlockEntity(x: number, y: number, z: number, entity: BlockEntityLike): void {
    this.blockEntities.set(this.indexOf(x, y, z), entity);
  }

  countBlockEntities(): number { return this.blockEntities.size; }
}