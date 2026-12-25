// 调试视图模式解析与 12 棱包围盒线框几何（72 float）。

export const DEBUG_MODES = ['off', 'light', 'normal', 'wireframe'] as const;
export type DebugMode = (typeof DEBUG_MODES)[number];
export interface DebugBounds { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number; }

export function parseDebugMode(value: unknown): DebugMode {
  return typeof value === 'string' && (DEBUG_MODES as readonly string[]).includes(value) ? value as DebugMode : 'off';
}

export function debugModeIndex(mode: DebugMode): number {
  switch (mode) {
    case 'light': return 1;
    case 'normal': return 2;
    case 'wireframe': return 3;
    default: return 0;
  }
}

export function buildWireframeLines(bounds: DebugBounds): Float32Array {
  const corners: Array<[number, number, number]> = [
    [bounds.minX, bounds.minY, bounds.minZ],
    [bounds.maxX, bounds.minY, bounds.minZ],
    [bounds.minX, bounds.maxY, bounds.minZ],
    [bounds.maxX, bounds.maxY, bounds.minZ],
    [bounds.minX, bounds.minY, bounds.maxZ],
    [bounds.maxX, bounds.minY, bounds.maxZ],
    [bounds.minX, bounds.maxY, bounds.maxZ],
    [bounds.maxX, bounds.maxY, bounds.maxZ],
  ];
  const edges: Array<[number, number]> = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const out = new Float32Array(72);
  let offset = 0;
  for (const [a, b] of edges) {
    const ca = corners[a]!; const cb = corners[b]!;
    out[offset++] = ca[0]; out[offset++] = ca[1]; out[offset++] = ca[2];
    out[offset++] = cb[0]; out[offset++] = cb[1]; out[offset++] = cb[2];
  }
  return out;
}
