import type { AABB } from '@mc/math';

export const DEBUG_VIEW_MODES = ['off', 'wireframe', 'chunk_borders', 'light', 'normals'] as const;
export type DebugViewMode = (typeof DEBUG_VIEW_MODES)[number];

export function normalizeDebugMode(input: unknown): DebugViewMode {
  if (typeof input !== 'string') return 'off';
  return (DEBUG_VIEW_MODES as readonly string[]).includes(input) ? (input as DebugViewMode) : 'off';
}

export function buildBoxWireframe(box: AABB): Float32Array {
  const minX = box.min.x;
  const minY = box.min.y;
  const minZ = box.min.z;
  const maxX = box.max.x;
  const maxY = box.max.y;
  const maxZ = box.max.z;
  const corners: Array<[number, number, number]> = [
    [minX, minY, minZ],
    [maxX, minY, minZ],
    [maxX, minY, maxZ],
    [minX, minY, maxZ],
    [minX, maxY, minZ],
    [maxX, maxY, minZ],
    [maxX, maxY, maxZ],
    [minX, maxY, maxZ],
  ];
  const edges: Array<[number, number]> = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const data = new Float32Array(edges.length * 2 * 3);
  let cursor = 0;
  for (const [a, b] of edges) {
    const ca = corners[a]!;
    const cb = corners[b]!;
    data[cursor++] = ca[0];
    data[cursor++] = ca[1];
    data[cursor++] = ca[2];
    data[cursor++] = cb[0];
    data[cursor++] = cb[1];
    data[cursor++] = cb[2];
  }
  return data;
}
