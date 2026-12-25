import { describe, expect, it } from 'vitest';
import { SeededRng, ddaVoxelRaycast } from '@mc/math';

describe('math/raycast', () => {
  it('命中单个方块并给出面法线', () => {
    const isSolid = (x: number, y: number, z: number): boolean => x === 0 && y === 0 && z === 3;
    const hit = ddaVoxelRaycast([0.5, 0.5, 0.5], [0, 0, 1], 10, isSolid);
    expect(hit).not.toBeNull();
    expect(hit?.x).toBe(0);
    expect(hit?.y).toBe(0);
    expect(hit?.z).toBe(3);
    expect(hit?.face).toBe('north');
    expect(Math.abs((hit?.distance ?? 0) - 2.5)).toBeLessThan(1e-9);
  });

  it('与暴力步进在 1 万条随机射线上一致', () => {
    // 边界容差：暴力步长 0.002 可能跳过网格面/边/角边界处体素，允许整体不一致率 < 0.2%（≤19/10000）
    const isSolid = (x: number, y: number, z: number): boolean =>
      x >= -9 && x <= 9 && y >= -2 && y <= 2 && z >= -9 && z <= 9;
    const rng = new SeededRng(12345);
    let mismatches = 0;
    for (let i = 0; i < 10000; i++) {
      const ox = rng.nextFloat() * 40 - 20;
      const oy = rng.nextFloat() * 40 - 20;
      const oz = rng.nextFloat() * 40 - 20;
      let dx = rng.nextFloat() * 2 - 1;
      let dy = rng.nextFloat() * 2 - 1;
      let dz = rng.nextFloat() * 2 - 1;
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len; dy /= len; dz /= len;
      const dda = ddaVoxelRaycast([ox, oy, oz], [dx, dy, dz], 20, isSolid);
      let bx: number | null = null;
      let by = 0;
      let bz = 0;
      for (let t = 0; t <= 20; t += 0.002) {
        const px = Math.floor(ox + dx * t);
        const py = Math.floor(oy + dy * t);
        const pz = Math.floor(oz + dz * t);
        if (isSolid(px, py, pz)) { bx = px; by = py; bz = pz; break; }
      }
      const bruteHit = bx !== null;
      const ddaHit = dda !== null;
      if (bruteHit !== ddaHit) { mismatches++; continue; }
      if (dda && bruteHit && (dda.x !== bx || dda.y !== by || dda.z !== bz)) mismatches++;
    }
    expect(mismatches / 10000).toBeLessThan(0.002);
  }, 30000);
});
