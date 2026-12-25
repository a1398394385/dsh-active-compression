import { describe, expect, it } from "vitest";
import {
  ATLAS_TILE_SIZE,
  ATLAS_UV_INSET_PX,
  FLUID_UV_INSET_PX,
  FLUID_UV_INSET_PX as FX_INSET,
  LAVA_FRAME_MS,
  LAVA_FRAMES,
  WATER_FRAME_MS,
  WATER_FRAMES,
  fluidFrameIndex,
  fluidUvOffset,
  fluidUvRect,
  generateAtlas,
  sortFluidItems,
  sortTranslucentQuads,
  uvRectForTile,
} from "@mc/render";

describe("P2-018 流体动画帧与 UV 内缩", () => {
  it("水 32 帧 0.1s/帧与岩浆 20 帧 0.15s/帧按时间取模确定", () => {
    expect(WATER_FRAMES).toBe(32);
    expect(WATER_FRAME_MS).toBe(100);
    expect(LAVA_FRAMES).toBe(20);
    expect(LAVA_FRAME_MS).toBe(150);
    expect(fluidFrameIndex("water", 0)).toBe(0);
    expect(fluidFrameIndex("water", 99)).toBe(0);
    expect(fluidFrameIndex("water", 100)).toBe(1);
    expect(fluidFrameIndex("water", 3100)).toBe(31);
    expect(fluidFrameIndex("water", 3200)).toBe(0);
    expect(fluidFrameIndex("water", 3300)).toBe(1);
    expect(fluidFrameIndex("lava", 0)).toBe(0);
    expect(fluidFrameIndex("lava", 149)).toBe(0);
    expect(fluidFrameIndex("lava", 150)).toBe(1);
    expect(fluidFrameIndex("lava", 2850)).toBe(19);
    expect(fluidFrameIndex("lava", 3000)).toBe(0);
    expect(fluidFrameIndex("water", 3300)).toBe(fluidFrameIndex("water", 3300));
  });

  it("UV 半像素内缩同口径、流体 UV 偏移线性且排序确定", () => {
    expect(FLUID_UV_INSET_PX).toBe(0.5);
    expect(FX_INSET).toBe(ATLAS_UV_INSET_PX);
    const atlas = generateAtlas();
    const rect = uvRectForTile(atlas, "stone", FLUID_UV_INSET_PX);
    const insetWidth = (rect.u1 - rect.u0) * atlas.width;
    const insetHeight = (rect.v1 - rect.v0) * atlas.height;
    expect(insetWidth).toBeCloseTo(ATLAS_TILE_SIZE - 1, 6);
    expect(insetHeight).toBeCloseTo(ATLAS_TILE_SIZE - 1, 6);
    const offset0 = fluidUvOffset(atlas, "water", 0);
    const offset1 = fluidUvOffset(atlas, "water", 100);
    const offset2 = fluidUvOffset(atlas, "water", 200);
    expect(offset0.dv).toBe(0);
    expect(offset1.dv).toBeCloseTo(atlas.tileStride / atlas.height, 8);
    expect(offset2.dv - offset1.dv).toBeCloseTo(offset1.dv, 8);
    expect(fluidUvOffset(atlas, "water", 3200).dv).toBe(0);
    const lava0 = fluidUvOffset(atlas, "lava", 0);
    const lava1 = fluidUvOffset(atlas, "lava", 150);
    expect(lava1.dv - lava0.dv).toBeCloseTo(atlas.tileStride / atlas.height, 8);
    expect(fluidUvOffset(atlas, "lava", 3000).dv).toBe(0);
    const fluidRect = fluidUvRect(atlas, "lava", 150);
    expect(fluidRect.u1 - fluidRect.u0).toBeCloseTo(rect.u1 - rect.u0, 8);
    const sorted = sortFluidItems([
      { id: 2, distance: 3 },
      { id: 1, distance: 8 },
      { id: 3, distance: 3 },
    ]);
    expect(sorted.map((item) => item.id)).toEqual([1, 2, 3]);
  });

  it("半透明面按相机距离由远及近排序且同距离按 id 确定", () => {
    const quads = [
      { id: 3, center: { x: 1, y: 0, z: 0 } },
      { id: 1, center: { x: 10, y: 0, z: 0 } },
      { id: 2, center: { x: 5, y: 0, z: 0 } },
      { id: 4, center: { x: -5, y: 0, z: 0 } },
      { id: 5, center: { x: 5, y: 0, z: 0 } },
    ];
    const sorted = sortTranslucentQuads(quads, { x: 0, y: 0, z: 0 });
    expect(sorted.map((item) => item.id)).toEqual([1, 2, 4, 5, 3]);
    const again = sortTranslucentQuads(quads, { x: 0, y: 0, z: 0 });
    expect(again).toEqual(sorted);
  });
});
