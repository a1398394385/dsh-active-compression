export interface SortableTranslucentQuad {
  id: number;
  center: { x: number; y: number; z: number };
}

export function sortTranslucentQuads<T extends SortableTranslucentQuad>(
  quads: readonly T[],
  cameraPosition: { x: number; y: number; z: number },
): T[] {
  const decorated = quads.map((quad) => {
    const dx = quad.center.x - cameraPosition.x;
    const dy = quad.center.y - cameraPosition.y;
    const dz = quad.center.z - cameraPosition.z;
    return { quad, distSq: dx * dx + dy * dy + dz * dz };
  });
  decorated.sort((a, b) => b.distSq - a.distSq || a.quad.id - b.quad.id);
  return decorated.map((entry) => entry.quad);
}
