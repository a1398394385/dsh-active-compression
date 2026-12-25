import { describe, expect, it } from "vitest";
import { Rng } from "@mc/math";
import { LIGHT_SECTION_BYTES } from "@mc/core";
import {
  BitStorage,
  DEFAULT_PALETTE_THRESHOLD,
  GlobalPalette,
  HashMapPalette,
  LinearPalette,
  Palette,
  Section,
  SUPPORTED_BIT_WIDTHS,
} from "@mc/world";

describe("BitStorage", () => {
  for (const bits of SUPPORTED_BIT_WIDTHS) {
    it(`${bits} 位随机读写 10 万次无错`, () => {
      const size = 4096;
      const storage = new BitStorage(bits, size);
      const model = new Uint16Array(size);
      const rng = new Rng(12345 + bits);
      const maxValue = 1 << bits;
      for (let i = 0; i < 100000; i++) {
        const index = rng.nextInt(size);
        const value = rng.nextInt(maxValue);
        storage.set(index, value);
        model[index] = value;
      }
      for (let i = 0; i < size; i++) {
        expect(storage.get(i)).toBe(model[i]);
      }
    });
  }

  it("内存符合预期（16 位 4096 项 = 8KB）", () => {
    expect(new BitStorage(16, 4096).byteSize).toBe(8192);
    expect(new BitStorage(4, 4096).byteSize).toBe(2048);
    expect(new BitStorage(1, 4096).byteSize).toBe(512);
  });

  it("越界与超值抛错", () => {
    const storage = new BitStorage(4, 16);
    expect(() => storage.get(16)).toThrow();
    expect(() => storage.set(0, 16)).toThrow();
    expect(() => storage.get(-1)).toThrow();
    expect(() => storage.set(0, -1)).toThrow();
    expect(() => new BitStorage(7, 16)).toThrow();
    storage.set(15, 15);
    expect(storage.get(15)).toBe(15);
  });
});

describe("Palette", () => {
  it("线性调色板映射恒等", () => {
    const palette = new LinearPalette();
    for (let value = 0; value < 20; value++) {
      const id = palette.idFor(value);
      expect(palette.valueFor(id)).toBe(value);
    }
    expect(palette.size).toBe(20);
    expect(palette.isGlobal).toBe(false);
    expect(palette.mode).toBe("linear");
    expect(palette.idFor(5)).toBe(5);
  });

  it("超过阈值升级为全局且现有映射不变", () => {
    const palette = new Palette(8);
    const before: Array<[number, number]> = [];
    for (let value = 0; value < 8; value++) {
      const id = palette.idFor(value);
      before.push([value, id]);
      expect(palette.valueFor(id)).toBe(value);
    }
    expect(palette.isGlobal).toBe(false);
    palette.idFor(8);
    expect(palette.isGlobal).toBe(true);
    expect(palette.mode).toBe("global");
    for (const [value, id] of before) {
      expect(palette.idFor(value)).toBe(id);
      expect(palette.valueFor(id)).toBe(value);
    }
    expect(palette.valueFor(palette.idFor(8))).toBe(8);
  });

  it("重复值不新增条目", () => {
    const palette = new Palette();
    expect(DEFAULT_PALETTE_THRESHOLD).toBe(32);
    expect(palette.idFor(7)).toBe(0);
    expect(palette.idFor(7)).toBe(0);
    expect(palette.idFor(7)).toBe(0);
    expect(palette.size).toBe(1);
    expect(palette.bitsNeeded).toBe(4);
  });

  it("哈希调色板与三形态按基数自动升级降级", () => {
    const hash = new HashMapPalette();
    for (let v = 100; v < 140; v++) {
      const id = hash.idFor(v);
      expect(hash.valueFor(id)).toBe(v);
    }
    expect(hash.mode).toBe("hashmap");
    expect(hash.isGlobal).toBe(false);

    const direct = new GlobalPalette();
    expect(direct.idFor(1234)).toBe(1234);
    expect(direct.valueFor(1234)).toBe(1234);
    expect(direct.isGlobal).toBe(true);

    const palette = new Palette(32);
    for (let v = 0; v < 16; v++) palette.idFor(v);
    expect(palette.mode).toBe("linear");
    palette.idFor(16);
    expect(palette.mode).toBe("hashmap");
    for (let v = 17; v <= 32; v++) palette.idFor(v);
    expect(palette.mode).toBe("global");
    expect(palette.isGlobal).toBe(true);
    palette.reset([3, 4, 5]);
    expect(palette.mode).toBe("linear");
    expect(palette.isGlobal).toBe(false);
    expect(palette.idFor(5)).toBe(2);
  });
});

describe("Section", () => {
  it("16³ 随机读写不变量通过", () => {
    const section = new Section(0);
    const model = new Uint16Array(4096);
    const rng = new Rng(20260101);
    let matched = 0;
    for (let i = 0; i < 20000; i++) {
      const x = rng.nextInt(16);
      const y = rng.nextInt(16);
      const z = rng.nextInt(16);
      const state = rng.nextInt(40);
      section.setLocal(x, y, z, state);
      const read = section.getLocal(x, y, z);
      if (read === state) matched++;
      else throw new Error(`读写不一致 @${i}: 写 ${state} 读 ${read}`);
      model[(y << 8) | (z << 4) | x] = state;
    }
    let expectedNonAir = 0;
    for (let i = 0; i < 4096; i++) {
      if (model[i] !== 0) expectedNonAir++;
      if (model[i] !== undefined && section.getLocal(i & 15, (i >> 8) & 15, (i >> 4) & 15) !== model[i]) {
        throw new Error(`模型不一致 @${i}`);
      }
    }
    expect(matched).toBe(20000);
    expect(section.nonAirCount).toBe(expectedNonAir);
  });

  it("空 Section 内存 < 4KB，全满 < 12KB", () => {
    const empty = new Section(0);
    expect(empty.byteSize).toBeLessThan(4096);
    expect(empty.nonAirCount).toBe(0);
    const full = new Section(1);
    let state = 1;
    for (let x = 0; x < 16; x++) {
      for (let y = 0; y < 16; y++) {
        for (let z = 0; z < 16; z++) {
          full.setLocal(x, y, z, state);
          state = (state % 60) + 1;
        }
      }
    }
    expect(full.nonAirCount).toBe(4096);
    expect(full.byteSize).toBeLessThan(12288);
    for (let x = 0; x < 16; x += 5) {
      for (let y = 0; y < 16; y += 5) {
        for (let z = 0; z < 16; z += 5) {
          expect(full.getLocal(x, y, z)).toBeGreaterThan(0);
        }
      }
    }
  });

  it("调色板增长时位宽自动升级且数据不丢", () => {
    const section = new Section(2);
    const written: Array<[number, number, number, number]> = [];
    for (let i = 0; i < 40; i++) {
      const state = 100 + i * 3;
      const x = i & 15;
      const y = (i >> 4) & 15;
      const z = (i * 3) & 15;
      section.setLocal(x, y, z, state);
      written.push([x, y, z, state]);
    }
    expect(section.bits).toBeGreaterThanOrEqual(6);
    for (const [x, y, z, state] of written) {
      expect(section.getLocal(x, y, z)).toBe(state);
    }
    expect(section.nonAirCount).toBe(40);
  });
});

describe("Section 光照", () => {
  it("光照 nibble 读写往返", () => {
    const section = new Section(0);
    for (let i = 0; i < 100; i++) {
      const x = i & 15;
      const y = (i >> 4) & 15;
      const z = (i * 7) & 15;
      const value = i % 16;
      section.setSkyLight(x, y, z, value);
      expect(section.getSkyLight(x, y, z)).toBe(value);
    }
    section.setBlockLight(3, 10, 5, 9);
    expect(section.getBlockLight(3, 10, 5)).toBe(9);
    expect(section.getSkyLight(3, 10, 5)).toBe(0);
    expect(section.hasLight).toBe(true);
  });

  it("光照通道按需分配与内存增量", () => {
    expect(LIGHT_SECTION_BYTES).toBe(2048);
    const section = new Section(0);
    const baseSize = section.byteSize;
    expect(section.hasLight).toBe(false);
    expect(section.hasSkyLight).toBe(false);
    expect(section.hasBlockLight).toBe(false);
    section.setSkyLight(0, 0, 0, 10);
    expect(section.hasSkyLight).toBe(true);
    expect(section.hasBlockLight).toBe(false);
    expect(section.byteSize).toBe(baseSize + 2048);
    section.setBlockLight(0, 0, 0, 4);
    expect(section.hasBlockLight).toBe(true);
    expect(section.byteSize).toBe(baseSize + 4096);
    expect(section.getSkyLight(0, 0, 0)).toBe(10);
    expect(section.getBlockLight(0, 0, 0)).toBe(4);
  });

  it("光照批量填充接口", () => {
    const section = new Section(0);
    const baseSize = section.byteSize;
    section.fillSkyLight(12);
    expect(section.hasSkyLight).toBe(true);
    expect(section.byteSize).toBe(baseSize + 2048);
    for (let y = 0; y < 16; y++) {
      for (let z = 0; z < 16; z++) {
        expect(section.getSkyLight(0, y, z)).toBe(12);
        expect(section.getSkyLight(15, y, z)).toBe(12);
      }
    }
    section.fillBlockLight(3);
    expect(section.getBlockLight(7, 8, 9)).toBe(3);
    expect(section.getSkyLight(7, 8, 9)).toBe(12);
    section.fillSkyLight(0);
    expect(section.getSkyLight(15, 15, 15)).toBe(0);
    expect(() => section.setSkyLight(0, 0, 0, 16)).toThrow();
    expect(() => section.fillBlockLight(-1)).toThrow();
  });
});
