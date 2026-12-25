// 流体动画与 UV 处理：与 atlas.ts 保持同一半像素内缩口径（inset = 0.5px）；水 32 帧@0.1s、岩浆 20 帧@0.15s，帧号按时间取模。
import { ATLAS_UV_INSET_PX, type TextureAtlas, type UvRect } from "./atlas";

export const FLUID_UV_INSET_PX = ATLAS_UV_INSET_PX;
export const WATER_FRAMES = 32;
export const WATER_FRAME_MS = 100;
export const LAVA_FRAMES = 20;
export const LAVA_FRAME_MS = 150;

export type FluidKind = "water" | "lava";

export interface FluidAnimationSpec {
  frames: number;
  frameMs: number;
}

export function fluidAnimationSpec(kind: FluidKind): FluidAnimationSpec {
  return kind === "water"
    ? { frames: WATER_FRAMES, frameMs: WATER_FRAME_MS }
    : { frames: LAVA_FRAMES, frameMs: LAVA_FRAME_MS };
}

export function fluidFrameIndex(kind: FluidKind, timeMs: number): number {
  const spec = fluidAnimationSpec(kind);
  const step = Math.floor(timeMs / spec.frameMs);
  return ((step % spec.frames) + spec.frames) % spec.frames;
}

export function fluidUvOffset(
  atlas: TextureAtlas,
  kind: FluidKind,
  timeMs: number,
): { du: number; dv: number; frame: number } {
  const frame = fluidFrameIndex(kind, timeMs);
  const anim = atlas.animations[kind];
  return {
    du: 0,
    dv: (frame * atlas.tileStride) / atlas.height,
    frame,
  };
}

export function fluidUvRect(
  atlas: TextureAtlas,
  kind: FluidKind,
  timeMs: number,
  insetPx = FLUID_UV_INSET_PX,
): UvRect {
  const frame = fluidFrameIndex(kind, timeMs);
  const anim = atlas.animations[kind];
  const pos = atlas.tilePositions[anim.baseTile + frame]!;
  const x0 = pos.column * atlas.tileStride + atlas.tilePadding;
  const y0 = pos.row * atlas.tileStride + atlas.tilePadding;
  return {
    u0: (x0 + insetPx) / atlas.width,
    v0: (y0 + insetPx) / atlas.height,
    u1: (x0 + atlas.tileSize - insetPx) / atlas.width,
    v1: (y0 + atlas.tileSize - insetPx) / atlas.height,
  };
}

export interface FluidSortItem {
  id: number;
  distance: number;
}

export function sortFluidItems(items: readonly FluidSortItem[]): FluidSortItem[] {
  return [...items].sort((a, b) => b.distance - a.distance || a.id - b.id);
}

