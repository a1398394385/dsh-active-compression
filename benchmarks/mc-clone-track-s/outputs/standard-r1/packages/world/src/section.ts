import { LIGHT_SECTION_BYTES, LIGHT_MAX, SECTION_SIZE, SECTION_VOLUME } from "@mc/core";
import { BitStorage } from "./bitstorage";
import { Palette, DEFAULT_PALETTE_THRESHOLD } from "./palette";

export interface BlockEntityLike {
  type: string;
  data: Record<string, unknown>;
  serialize?(): unknown;
  deserialize?(data: unknown): void;
}

export class Section {
  readonly sectionIndex: number;
  palette: Palette;
  storage: BitStorage;
  nonAirCount = 0;
  readonly blockEntities = new Map<number, BlockEntityLike>();
  private randomTickQueue: Uint8Array | null = null;
  private skyLight: Uint8Array | null = null;
  private blockLight: Uint8Array | null = null;

  constructor(sectionIndex = 0, paletteThreshold = DEFAULT_PALETTE_THRESHOLD) {
    this.sectionIndex = sectionIndex;
    this.palette = new Palette(paletteThreshold);
    this.palette.idFor(0);
    this.storage = new BitStorage(this.palette.bitsNeeded, SECTION_VOLUME);
  }

  get bits(): number {
    return this.storage.bits;
  }

  get randomTicks(): Uint8Array {
    if (!this.randomTickQueue) this.randomTickQueue = new Uint8Array(SECTION_VOLUME);
    return this.randomTickQueue;
  }

  get byteSize(): number {
    return (
      this.storage.byteSize +
      this.palette.size * 8 +
      (this.randomTickQueue ? this.randomTickQueue.byteLength : 0) +
      (this.skyLight ? this.skyLight.byteLength : 0) +
      (this.blockLight ? this.blockLight.byteLength : 0)
    );
  }

  get hasSkyLight(): boolean {
    return this.skyLight !== null;
  }

  get hasBlockLight(): boolean {
    return this.blockLight !== null;
  }

  get hasLight(): boolean {
    return this.skyLight !== null || this.blockLight !== null;
  }

  private localIndex(x: number, y: number, z: number): number {
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      !Number.isInteger(z) ||
      x < 0 ||
      x >= SECTION_SIZE ||
      y < 0 ||
      y >= SECTION_SIZE ||
      z < 0 ||
      z >= SECTION_SIZE
    ) {
      throw new RangeError(`Section 局部坐标越界: (${x},${y},${z})`);
    }
    return (y << 8) | (z << 4) | x;
  }

  private getLocalByIndex(index: number): number {
    return this.palette.valueFor(this.storage.get(index));
  }

  getLocal(x: number, y: number, z: number): number {
    return this.getLocalByIndex(this.localIndex(x, y, z));
  }

  setLocal(x: number, y: number, z: number, state: number): void {
    if (!Number.isInteger(state) || state < 0) {
      throw new RangeError(`非法状态值: ${state}`);
    }
    const index = this.localIndex(x, y, z);
    const oldState = this.getLocalByIndex(index);
    if (state === 0) this.blockEntities.delete(index);
    if (oldState === state) return;

    const oldStorage = this.storage;
    const fastId = this.palette.findId(state);
    if (fastId !== undefined) {
      this.storage.set(index, fastId);
    } else {
      const oldValues: number[] = [];
      for (let id = 0; id < this.palette.size; id++) oldValues.push(this.palette.valueFor(id));
      const oldBits = oldStorage.bits;
      this.palette.idFor(state);
      let needsRepack = this.palette.bitsNeeded !== oldBits;
      if (!needsRepack) {
        for (let id = 0; id < oldValues.length; id++) {
          if (this.palette.idFor(oldValues[id]!) !== id) {
            needsRepack = true;
            break;
          }
        }
      }
      if (needsRepack) {
        const newStorage = new BitStorage(this.palette.bitsNeeded, SECTION_VOLUME);
        for (let i = 0; i < SECTION_VOLUME; i++) {
          const oldLocalId = oldStorage.get(i);
          const oldValue = oldValues[oldLocalId]!;
          newStorage.set(i, this.palette.idFor(oldValue));
        }
        this.storage = newStorage;
      }
      const newLocalId = this.palette.idFor(state);
      this.storage.set(index, newLocalId);
    }
    if (oldState === 0 && state !== 0) this.nonAirCount++;
    else if (oldState !== 0 && state === 0) this.nonAirCount--;
  }

  fillLocalColumn(x: number, z: number, fromY: number, toY: number, state: number): void {
    if (fromY > toY) return;
    if (this.storage.bits === 4) {
      let id = this.palette.findId(state);
      if (id === undefined) {
        this.setLocal(x, fromY, z, state);
        if (this.storage.bits !== 4) {
          for (let y = fromY + 1; y <= toY; y++) this.setLocal(x, y, z, state);
          return;
        }
        id = this.palette.findId(state)!;
      }
      const low = (z << 4) | x;
      const wordOffset = Math.floor(low / 8);
      const shift = (low % 8) * 4;
      const mask = 0xf << shift;
      const packed = (id & 0xf) << shift;
      const data = this.storage.data;
      for (let y = fromY; y <= toY; y++) {
        const wordIndex = (y << 5) + wordOffset;
        const word = data[wordIndex]!;
        const oldId = (word >>> shift) & 0xf;
        if (oldId === id) continue;
        const oldValue = this.palette.valueFor(oldId);
        data[wordIndex] = ((word & ~mask) | packed) >>> 0;
        if (oldValue === 0 && state !== 0) this.nonAirCount++;
        else if (oldValue !== 0 && state === 0) this.nonAirCount--;
      }
      return;
    }
    for (let y = fromY; y <= toY; y++) this.setLocal(x, y, z, state);
  }

  getBlockEntity(x: number, y: number, z: number): BlockEntityLike | undefined {
    return this.blockEntities.get(this.localIndex(x, y, z));
  }

  setBlockEntity(x: number, y: number, z: number, blockEntity: BlockEntityLike): void {
    this.blockEntities.set(this.localIndex(x, y, z), blockEntity);
  }

  countBlockEntities(): number {
    return this.blockEntities.size;
  }

  private validateLight(value: number, label: string): void {
    if (!Number.isInteger(value) || value < 0 || value > LIGHT_MAX) {
      throw new RangeError(`${label} 光照值越界: ${value}（0..${LIGHT_MAX}）`);
    }
  }

  private readNibble(array: Uint8Array | null, index: number): number {
    if (!array) return 0;
    const byte = array[index >> 1] ?? 0;
    return (index & 1) === 0 ? byte & 0x0f : (byte >>> 4) & 0x0f;
  }

  private writeNibble(array: Uint8Array, index: number, value: number): void {
    const byteIndex = index >> 1;
    const current = array[byteIndex] ?? 0;
    array[byteIndex] =
      (index & 1) === 0
        ? ((current & 0xf0) | (value & 0x0f)) >>> 0
        : ((current & 0x0f) | ((value & 0x0f) << 4)) >>> 0;
  }

  getSkyLight(x: number, y: number, z: number): number {
    return this.readNibble(this.skyLight, this.localIndex(x, y, z));
  }

  setSkyLight(x: number, y: number, z: number, value: number): void {
    this.validateLight(value, "sky");
    const index = this.localIndex(x, y, z);
    if (!this.skyLight) this.skyLight = new Uint8Array(LIGHT_SECTION_BYTES);
    this.writeNibble(this.skyLight, index, value);
  }

  getBlockLight(x: number, y: number, z: number): number {
    return this.readNibble(this.blockLight, this.localIndex(x, y, z));
  }

  setBlockLight(x: number, y: number, z: number, value: number): void {
    this.validateLight(value, "block");
    const index = this.localIndex(x, y, z);
    if (!this.blockLight) this.blockLight = new Uint8Array(LIGHT_SECTION_BYTES);
    this.writeNibble(this.blockLight, index, value);
  }

  fillSkyLight(value: number): void {
    this.validateLight(value, "sky");
    if (!this.skyLight) this.skyLight = new Uint8Array(LIGHT_SECTION_BYTES);
    this.skyLight.fill((value & 0x0f) | ((value & 0x0f) << 4));
  }

  fillBlockLight(value: number): void {
    this.validateLight(value, "block");
    if (!this.blockLight) this.blockLight = new Uint8Array(LIGHT_SECTION_BYTES);
    this.blockLight.fill((value & 0x0f) | ((value & 0x0f) << 4));
  }
}
