import { describe, expect, it } from "vitest";
import { Rng } from "@mc/math";
import { Section } from "@mc/world";

describe("G1 百万次不变量", () => {
  it("100 万次随机读写不变量 0 失配", () => {
    const section = new Section(0);
    const model = new Uint16Array(4096);
    const rng = new Rng(12345);
    let mismatches = 0;
    for (let i = 0; i < 1000000; i++) {
      const x = rng.nextInt(16);
      const y = rng.nextInt(16);
      const z = rng.nextInt(16);
      const idx = (y << 8) | (z << 4) | x;
      if ((i & 1) === 0) {
        const state = rng.nextInt(64);
        section.setLocal(x, y, z, state);
        model[idx] = state;
        if (section.getLocal(x, y, z) !== state) mismatches++;
      } else {
        if (section.getLocal(x, y, z) !== model[idx]) mismatches++;
      }
    }
    for (let idx = 0; idx < 4096; idx++) {
      const got = section.getLocal(idx & 15, (idx >> 8) & 15, (idx >> 4) & 15);
      if (got !== model[idx]) mismatches++;
    }
    let expectedNonAir = 0;
    for (let idx = 0; idx < 4096; idx++) if (model[idx] !== 0) expectedNonAir++;
    expect(section.nonAirCount).toBe(expectedNonAir);
    for (let id = 0; id < section.palette.size; id++) {
      const value = section.palette.valueFor(id);
      expect(section.palette.idFor(value)).toBe(id);
    }
    expect(mismatches).toBe(0);
  });
});

