// 流体动画帧通过图集 UV 偏移驱动，与 atlas.ts 共用半像素 UV 内缩口径。
export const WATER_FRAMES = 32;
export const WATER_FRAME_TIME = 0.1;
export const LAVA_FRAMES = 20;
export const LAVA_FRAME_TIME = 0.15;

export interface FluidAnimationSpec {
  readonly name: 'water' | 'lava';
  readonly frames: number;
  readonly frameTime: number;
  readonly cycleSeconds: number;
}

export const FLUID_ANIMATIONS: Readonly<Record<'water' | 'lava', FluidAnimationSpec>> = Object.freeze({
  water: { name: 'water', frames: WATER_FRAMES, frameTime: WATER_FRAME_TIME, cycleSeconds: WATER_FRAMES * WATER_FRAME_TIME },
  lava: { name: 'lava', frames: LAVA_FRAMES, frameTime: LAVA_FRAME_TIME, cycleSeconds: LAVA_FRAMES * LAVA_FRAME_TIME },
});

export function fluidFrameIndex(fluid: 'water' | 'lava', timeSeconds: number): number {
  const spec = FLUID_ANIMATIONS[fluid];
  if (!Number.isFinite(timeSeconds)) throw new RangeError(`非法动画时间: ${timeSeconds}`);
  const time = Math.max(0, timeSeconds);
  return Math.floor(time / spec.frameTime + 1e-9) % spec.frames;
}

export function fluidUvOffset(fluid: 'water' | 'lava', timeSeconds: number): {
  frame: number;
  frames: number;
  uOffset: number;
  vOffset: number;
} {
  const spec = FLUID_ANIMATIONS[fluid];
  const frame = fluidFrameIndex(fluid, timeSeconds);
  return {
    frame,
    frames: spec.frames,
    uOffset: frame / spec.frames,
    vOffset: 0,
  };
}

export interface FluidUvRect {
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

export function animatedFluidUv(
  fluid: 'water' | 'lava',
  timeSeconds: number,
  base: FluidUvRect,
): FluidUvRect & { frame: number } {
  const offset = fluidUvOffset(fluid, timeSeconds);
  const width = base.u1 - base.u0;
  const shift = offset.uOffset * width;
  return {
    u0: base.u0 + shift,
    v0: base.v0,
    u1: base.u1 + shift,
    v1: base.v1,
    frame: offset.frame,
  };
}
