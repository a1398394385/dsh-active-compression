import { describe, expect, it } from 'vitest';
import { SeededRng } from '@mc/math';
import { LIGHT_SECTION_BYTES, SECTION_VOLUME } from '@mc/core';
import { BitStorage, GlobalPalette, HashMapPalette, LinearPalette, Palette, Section } from '@mc/world';

describe('world/storage', () => {
  for (const bits of [1, 2, 3, 4, 5, 6, 8, 16] as const) {
    it(`${bits} 位随机读写 10 万次无错`, () => {
      const capacity = 4096;
      const storage = new BitStorage(bits, capacity);
      const model = new Uint16Array(capacity);
      const rng = new SeededRng(1000 + bits);
      const maxValue = (1 << bits) - 1;
      for (let i = 0; i < 100000; i++) {
        const index = rng.nextInt(capacity);
        const value = rng.nextInt(maxValue + 1);
        storage.set(index, value);
        model[index] = value;
      }
      for (let i = 0; i < capacity; i++) {
        expect(storage.get(i)).toBe(model[i] ?? 0);
      }
      expect(storage.byteSize).toBe(Math.ceil(capacity / Math.floor(32 / bits)) * 4);
    });
  }

  it('内存符合预期（16 位 4096 项 = 8KB）', () => {
    expect(new BitStorage(16, 4096).byteSize).toBe(8192);
    expect(new BitStorage(4, 4096).byteSize).toBe(2048);
    expect(new BitStorage(1, 4096).byteSize).toBe(512);
  });

  it('越界与超值抛错', () => {
    const storage = new BitStorage(4, 16);
    expect(() => storage.get(16)).toThrow();
    expect(() => storage.set(0, 16)).toThrow();
    expect(() => storage.get(-1)).toThrow();
    expect(() => storage.set(-1, 1)).toThrow();
    storage.set(15, 15);
    expect(storage.get(15)).toBe(15);
  });

  it('线性调色板映射恒等', () => {
    const palette = new LinearPalette();
    for (let i = 0; i < 20; i++) {
      const value = 1000 + i;
      const id = palette.idFor(value);
      expect(palette.valueFor(id)).toBe(value);
      expect(palette.isGlobal).toBe(false);
      expect(palette.idFor(value)).toBe(id);
    }
    expect(palette.size).toBe(20);
  });

  it('超过阈值升级为全局且现有映射不变', () => {
    const palette = new Palette(8);
    const before: number[] = [];
    for (let value = 0; value < 8; value++) before.push(palette.idFor(value));
    expect(palette.isGlobal).toBe(false);
    const ninthId = palette.idFor(8);
    expect(palette.isGlobal).toBe(true);
    for (let value = 0; value <= 8; value++) {
      const expectedId = value < 8 ? (before[value] as number) : ninthId;
      expect(palette.idFor(value)).toBe(expectedId);
      expect(palette.valueFor(expectedId)).toBe(value);
    }
    expect(ninthId).toBe(8);
  });

  it('重复值不新增条目', () => {
    const palette = new LinearPalette(32);
    expect(palette.idFor(7)).toBe(0);
    expect(palette.idFor(7)).toBe(0);
    expect(palette.idFor(7)).toBe(0);
    expect(palette.size).toBe(1);
    expect(palette.bitsNeeded).toBe(4);
    expect(new Palette().threshold).toBe(32);
  });

  it('哈希与全局调色板形态及基数自动切换', () => {
    const hash = new HashMapPalette();
    for (let i = 0; i < 50; i++) {
      const value = 500 + i * 3;
      const id = hash.idFor(value);
      expect(hash.valueFor(id)).toBe(value);
      expect(hash.isGlobal).toBe(false);
    }
    expect(hash.size).toBe(50);
    const global = new GlobalPalette();
    expect(global.isGlobal).toBe(true);
    expect(global.bitsNeeded).toBe(16);
    expect(global.idFor(1234)).toBe(1234);
    expect(global.valueFor(1234)).toBe(1234);
    expect(Palette.classify(10)).toBe('linear');
    expect(Palette.classify(20)).toBe('hashmap');
    expect(Palette.classify(40)).toBe('global');
    const smart = new Palette(64);
    for (let i = 0; i < 20; i++) smart.idFor(i);
    expect(smart.mode).toBe('hashmap');
    expect(smart.reset(Array.from({ length: 10 }, (_, i) => i))).toBe('linear');
    const fromCardinality = Palette.fromValues(Array.from({ length: 40 }, (_, i) => i), 32);
    expect(fromCardinality.mode).toBe('global');
    expect(fromCardinality.isGlobal).toBe(true);
  });

  it('16³ 随机读写不变量通过', () => {
    const section = new Section(0);
    const model = new Uint16Array(4096);
    const rng = new SeededRng(4242);
    let mismatches = 0;
    for (let i = 0; i < 20000; i++) {
      const x = rng.nextInt(16);
      const y = rng.nextInt(16);
      const z = rng.nextInt(16);
      const state = rng.nextInt(40);
      section.setLocal(x, y, z, state);
      if (section.getLocal(x, y, z) !== state) mismatches++;
      model[(y << 8) | (z << 4) | x] = state;
    }
    expect(mismatches).toBe(0);
    let modelNonAir = 0;
    for (let i = 0; i < 4096; i++) if ((model[i] ?? 0) !== 0) modelNonAir++;
    expect(section.nonAirCount).toBe(modelNonAir);
  });

  it('空 Section 内存 < 4KB，全满 < 12KB', () => {
    const empty = new Section(0);
    expect(empty.byteSize).toBeLessThan(4096);
    const full = new Section(1);
    for (let i = 0; i < 4096; i++) {
      const x = i & 15;
      const z = (i >> 4) & 15;
      const y = (i >> 8) & 15;
      full.setLocal(x, y, z, (i % 60) + 1);
    }
    expect(full.nonAirCount).toBe(4096);
    expect(full.byteSize).toBeLessThan(12288);
  });

  it('调色板增长时位宽自动升级且数据不丢', () => {
    const section = new Section(0);
    for (let i = 0; i < 17; i++) section.setLocal(i & 15, (i >> 4) & 15, 0, i + 1);
    expect(section.bits).toBe(5);
    for (let i = 0; i < 17; i++) expect(section.getLocal(i & 15, (i >> 4) & 15, 0)).toBe(i + 1);
    for (let i = 17; i < 40; i++) section.setLocal(i & 15, (i >> 4) & 15, 0, i + 1);
    expect(section.bits).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < 40; i++) expect(section.getLocal(i & 15, (i >> 4) & 15, 0)).toBe(i + 1);
  });

  it('光照 nibble 读写往返', () => {
    const section = new Section(0);
    for (let i = 0; i < 100; i++) {
      const x = i & 15;
      const y = (i >> 4) & 15;
      const z = (i >> 8) & 15;
      section.setSkyLight(x, y, z, i % 16);
      section.setBlockLight(x, y, z, (i * 3) % 16);
    }
    for (let i = 0; i < 100; i++) {
      const x = i & 15;
      const y = (i >> 4) & 15;
      const z = (i >> 8) & 15;
      expect(section.getSkyLight(x, y, z)).toBe(i % 16);
      expect(section.getBlockLight(x, y, z)).toBe((i * 3) % 16);
    }
    expect(() => section.setSkyLight(0, 0, 0, 16)).toThrow();
  });

  it('光照按需分配与内存 2048B/通道', () => {
    expect(LIGHT_SECTION_BYTES).toBe(2048);
    expect(SECTION_VOLUME).toBe(4096);
    const section = new Section(0);
    expect(section.hasLight).toBe(false);
    expect(section.hasSkyLight).toBe(false);
    expect(section.hasBlockLight).toBe(false);
    const base = section.byteSize;
    section.setSkyLight(0, 0, 0, 15);
    expect(section.hasSkyLight).toBe(true);
    expect(section.hasLight).toBe(true);
    expect(section.byteSize).toBe(base + 2048);
    section.setBlockLight(0, 0, 0, 13);
    expect(section.hasBlockLight).toBe(true);
    expect(section.byteSize).toBe(base + 4096);
  });

  it('批量填充 fillSkyLight 与 fillBlockLight', () => {
    const section = new Section(0);
    section.fillSkyLight(15);
    expect(section.getSkyLight(0, 0, 0)).toBe(15);
    expect(section.getSkyLight(15, 15, 15)).toBe(15);
    expect(section.getSkyLight(7, 3, 11)).toBe(15);
    section.fillSkyLight(6);
    expect(section.getSkyLight(4, 5, 6)).toBe(6);
    section.fillBlockLight(9);
    expect(section.getBlockLight(1, 2, 3)).toBe(9);
    expect(section.getBlockLight(15, 15, 15)).toBe(9);
    expect(section.hasLight).toBe(true);
  });
});
