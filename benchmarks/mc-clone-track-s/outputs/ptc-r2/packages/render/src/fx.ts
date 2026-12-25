// 图集 UV 内缩与流体动画公共口径：半像素内缩防止瓦片边缘渗色。

export const UV_INSET_PIXELS = 0.5;
export const WATER_FRAMES = 32;
export const WATER_FRAME_MS = 100;
export const LAVA_FRAMES = 20;
export const LAVA_FRAME_MS = 150;

export function insetUvRect(u0: number, v0: number, u1: number, v1: number, atlasPixels: number, insetPixels = UV_INSET_PIXELS): { u0: number; v0: number; u1: number; v1: number } {
  const inset = insetPixels / atlasPixels;
  return { u0: u0 + inset, v0: v0 + inset, u1: u1 - inset, v1: v1 - inset };
}
