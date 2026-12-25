import { LIGHT_MAX, LIGHT_SECTION_BYTES, SECTION_VOLUME } from '@mc/core';

export class LightArray {
  readonly data: Uint8Array;

  constructor(data?: Uint8Array) {
    if (data) {
      if (data.length !== LIGHT_SECTION_BYTES) {
        throw new RangeError(`光照数据长度必须为 ${LIGHT_SECTION_BYTES}，实际 ${data.length}`);
      }
      this.data = data;
    } else {
      this.data = new Uint8Array(LIGHT_SECTION_BYTES);
    }
  }

  get byteSize(): number {
    return this.data.byteLength;
  }

  private checkIndex(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= SECTION_VOLUME) {
      throw new RangeError(`光照索引越界: ${index}`);
    }
  }

  get(index: number): number {
    this.checkIndex(index);
    const byte = this.data[index >> 1]!;
    return (index & 1) === 0 ? byte & 0x0f : byte >>> 4;
  }

  set(index: number, value: number): void {
    this.checkIndex(index);
    if (!Number.isInteger(value) || value < 0 || value > LIGHT_MAX) {
      throw new RangeError(`光照值超范围 [0, ${LIGHT_MAX}]: ${value}`);
    }
    const byteIndex = index >> 1;
    const current = this.data[byteIndex]!;
    if ((index & 1) === 0) {
      this.data[byteIndex] = (current & 0xf0) | (value & 0x0f);
    } else {
      this.data[byteIndex] = (current & 0x0f) | ((value & 0x0f) << 4);
    }
  }

  fill(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > LIGHT_MAX) {
      throw new RangeError(`光照值超范围 [0, ${LIGHT_MAX}]: ${value}`);
    }
    this.data.fill(((value & 0x0f) << 4) | (value & 0x0f));
  }
}
