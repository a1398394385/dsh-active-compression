import { describe, expect, it } from "vitest";
import {
  AIR_STATE,
  BLOCK_COUNT,
  DEFAULT_SOUND,
  StateCodec,
  STATE_COUNT,
  blockOf,
  blocks,
  decodeState,
  defaultState,
  encodeState,
  stateOf,
  textureFor,
} from "@mc/core";
import { StateHasher } from "@mc/math";

describe("block registry", () => {
  it("air 是 0 号方块且默认为空气", () => {
    expect(AIR_STATE).toBe(0);
    expect(blockOf(0).id).toBe("mc:air");
    expect(blocks.state(0).block.id).toBe("mc:air");
    expect(blocks.require("air").numericId).toBe(0);
    expect(BLOCK_COUNT).toBeGreaterThan(50);
    expect(STATE_COUNT).toBeGreaterThanOrEqual(BLOCK_COUNT);
  });

  it("按名字查表与默认状态", () => {
    const stone = blocks.require("stone");
    expect(stone.id).toBe("mc:stone");
    expect(blocks.require("mc:stone")).toBe(stone);
    expect(defaultState("stone")).toBe(stone.numericId);
    expect(stateOf("stone").id).toBe(stone.numericId);
    expect(stone.sound).toBe(DEFAULT_SOUND);
    expect(stone.render).toBe("cube");
    expect(stone.light).toBe(0);
    expect(stone.lightFilter).toBe(15);
    expect(stone.hardness).toBe(1);
    expect(() => blocks.require("no_such_block")).toThrow();
  });

  it("关键属性正确（水、岩浆、玻璃、树叶）", () => {
    const water = blocks.require("water");
    expect(water.liquid).toBe(true);
    expect(water.solid).toBe(false);
    const lava = blocks.require("lava");
    expect(lava.light).toBe(15);
    expect(blocks.require("glass").translucent).toBe(true);
    expect(blocks.require("oak_leaves").alphaTest).toBe(true);
    expect(blocks.require("bedrock").hardness).toBe(-1);
  });

  it("原木具有 axis 三个状态，贴图随轴向变化", () => {
    const log = blocks.require("oak_log");
    const stateY = stateOf("oak_log", { axis: "y" });
    const stateX = stateOf("oak_log", { axis: "x" });
    const stateZ = stateOf("oak_log", { axis: "z" });
    expect(log.states).toHaveLength(3);
    expect(new Set([stateY.id, stateX.id, stateZ.id]).size).toBe(3);
    expect(stateY.id).toBe(log.defaultStateId);
    expect(textureFor(stateY, "up")).toBe("oak_log_top");
    expect(textureFor(stateY, "down")).toBe("oak_log_top");
    expect(textureFor(stateY, "north")).toBe("oak_log_side");
    expect(textureFor(stateX, "east")).toBe("oak_log_top");
    expect(textureFor(stateX, "north")).toBe("oak_log_side");
    expect(textureFor(stateZ, "north")).toBe("oak_log_top");
    expect(textureFor("oak_log", { axis: "y" }, "up")).toBe("oak_log_top");
    expect(blocks.textureFor(stateY.id, "north")).toBe("oak_log_side");
  });

  it("全局 state id 无碰撞", () => {
    const ids = new Set<number>();
    for (let i = 0; i < STATE_COUNT; i++) {
      const st = blocks.state(i);
      expect(st.id).toBe(i);
      ids.add(st.id);
    }
    expect(ids.size).toBe(blocks.states.length);
    expect(ids.size).toBe(STATE_COUNT);
  });

  it("非法状态抛出错误", () => {
    expect(() => stateOf("oak_log", { axis: "w" })).toThrow();
    expect(() => blocks.state(999999)).toThrow();
    expect(() => blocks.state(-1)).toThrow();
    expect(() => stateOf("no_such_block")).toThrow();
  });

  it("10,000 个合成与注册状态编解码无碰撞", () => {
    const codec = new StateCodec();
    for (let b = 0; b < 200; b++) {
      codec.registerBlock(`synth_${b}`, {
        variant: {
          values: Array.from({ length: 50 }, (_, i) => `v${i}`),
          default: "v0",
        },
      });
    }
    expect(codec.stateCount).toBe(10000);
    const ids = new Set<number>();
    const hashes = new Set<string>();
    for (let b = 0; b < 200; b++) {
      for (let v = 0; v < 50; v++) {
        const desc = { block: `synth_${b}`, properties: { variant: `v${v}` } };
        const id = codec.encode(desc);
        const decoded = codec.decode(id);
        expect(decoded).toEqual(desc);
        expect(codec.encode(decoded)).toBe(id);
        ids.add(id);
        const hasher = new StateHasher();
        hasher.updateString(decoded.block);
        hasher.updateString(String(decoded.properties.variant));
        hashes.add(hasher.digest());
      }
    }
    expect(ids.size).toBe(10000);
    expect(hashes.size).toBe(10000);
    for (let id = 0; id < STATE_COUNT; id++) {
      const st = decodeState(id);
      expect(encodeState(st)).toBe(id);
      expect(blocks.state(encodeState(st)).id).toBe(id);
    }
  });
});
