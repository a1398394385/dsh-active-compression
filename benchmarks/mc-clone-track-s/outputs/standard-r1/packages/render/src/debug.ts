import type { AABB } from "@mc/math";

export type DebugMode = "off" | "light" | "normal" | "wireframe";

export const DEBUG_MODES: readonly DebugMode[] = ["off", "light", "normal", "wireframe"];

export function normalizeDebugMode(value: unknown): DebugMode {
  if (typeof value !== "string") return "off";
  const normalized = value.trim().toLowerCase();
  return (DEBUG_MODES as readonly string[]).includes(normalized) ? (normalized as DebugMode) : "off";
}

const BOX_EDGE_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0, 2],
  [0, 4],
  [1, 3],
  [1, 5],
  [2, 3],
  [2, 6],
  [3, 7],
  [4, 5],
  [4, 6],
  [5, 7],
  [6, 7],
];

export function buildBoxEdges(bounds: AABB): Float32Array {
  const { min, max } = bounds;
  const corners: Array<readonly [number, number, number]> = [
    [min.x, min.y, min.z],
    [max.x, min.y, min.z],
    [min.x, max.y, min.z],
    [max.x, max.y, min.z],
    [min.x, min.y, max.z],
    [max.x, min.y, max.z],
    [min.x, max.y, max.z],
    [max.x, max.y, max.z],
  ];
  const edges = new Float32Array(12 * 2 * 3);
  let offset = 0;
  for (const [a, b] of BOX_EDGE_PAIRS) {
    const pa = corners[a]!;
    const pb = corners[b]!;
    edges[offset++] = pa[0];
    edges[offset++] = pa[1];
    edges[offset++] = pa[2];
    edges[offset++] = pb[0];
    edges[offset++] = pb[1];
    edges[offset++] = pb[2];
  }
  return edges;
}
