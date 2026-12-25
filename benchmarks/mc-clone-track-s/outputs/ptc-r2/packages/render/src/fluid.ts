// 流体动画帧与半透明面距离排序。

import { LAVA_FRAME_MS, LAVA_FRAMES, WATER_FRAME_MS, WATER_FRAMES } from './fx';

export interface FluidAnimationSpec { frames: number; frameMs: number; }
export const WATER_ANIMATION: FluidAnimationSpec = { frames: WATER_FRAMES, frameMs: WATER_FRAME_MS };
export const LAVA_ANIMATION: FluidAnimationSpec = { frames: LAVA_FRAMES, frameMs: LAVA_FRAME_MS };

export function fluidFrameIndex(animation: FluidAnimationSpec, timeMs: number): number {
  const step = Math.floor(Math.max(0, timeMs) / animation.frameMs);
  return ((step % animation.frames) + animation.frames) % animation.frames;
}

export function fluidUvOffset(animation: FluidAnimationSpec, timeMs: number): number {
  return fluidFrameIndex(animation, timeMs) / animation.frames;
}

export function sortTransparentQuads<T extends { distance: number }>(quads: readonly T[]): T[] {
  return [...quads].sort((a, b) => b.distance - a.distance);
}
