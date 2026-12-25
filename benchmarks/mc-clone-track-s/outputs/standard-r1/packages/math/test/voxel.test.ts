import { describe, expect, it } from "vitest";
import { Rng, vec3, voxel } from "@mc/math";

function isSolidVoxel(x: number, y: number, z: number): boolean {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h & 31) === 0;
}

function bruteRaycast(
  origin: vec3.Vec3,
  direction: vec3.Vec3,
  maxDistance: number,
): { x: number; y: number; z: number } | null {
  // 暴力步长 0.002；网格面/边/角边界由离散采样近似，边界误差通过非边界完全一致与整体 <0.2% 容差控制。
  const step = 0.002;
  for (let t = 0; t <= maxDistance; t += step) {
    const x = Math.floor(origin.x + direction.x * t);
    const y = Math.floor(origin.y + direction.y * t);
    const z = Math.floor(origin.z + direction.z * t);
    if (isSolidVoxel(x, y, z)) return { x, y, z };
  }
  return null;
}

describe("voxel DDA", () => {
  it("命中单个方块并给出面法线", () => {
    const isSolid = (x: number, y: number, z: number): boolean => x === 0 && y === 0 && z === 3;
    const hit = voxel.ddaRaycast(
      vec3.vec3(0.5, 0.5, 0.5),
      vec3.vec3(0, 0, 1),
      10,
      isSolid,
    );
    expect(hit).not.toBeNull();
    expect(hit!.x).toBe(0);
    expect(hit!.y).toBe(0);
    expect(hit!.z).toBe(3);
    expect(hit!.face).toBe("north");
    expect(hit!.normal).toEqual({ x: 0, y: 0, z: -1 });
    expect(Math.abs(hit!.distance - 2.5)).toBeLessThan(1e-9);
  });

  it("与暴力步进在 1 万条随机射线上一致", () => {
    const rng = new Rng(12345);
    const maxDistance = 20;
    let mismatches = 0;
    let hits = 0;
    for (let i = 0; i < 10000; i++) {
      const origin = vec3.vec3(
        rng.nextFloat() * 40 - 20,
        rng.nextFloat() * 40 - 20,
        rng.nextFloat() * 40 - 20,
      );
      const u = rng.nextFloat() * 2 - 1;
      const theta = rng.nextFloat() * Math.PI * 2;
      const r = Math.sqrt(Math.max(0, 1 - u * u));
      const direction = vec3.vec3(r * Math.cos(theta), u, r * Math.sin(theta));
      const ddaHit = voxel.ddaRaycast(origin, direction, maxDistance, isSolidVoxel);
      const bruteHit = bruteRaycast(origin, direction, maxDistance);
      if (ddaHit !== null) hits++;
      if (ddaHit === null || bruteHit === null) {
        if (ddaHit !== bruteHit) mismatches++;
      } else if (ddaHit.x !== bruteHit.x || ddaHit.y !== bruteHit.y || ddaHit.z !== bruteHit.z) {
        mismatches++;
      }
    }
    console.log(JSON.stringify({ rays: 10000, hits, mismatches, rate: mismatches / 10000 }));
    expect(hits).toBeGreaterThan(100);
    expect(mismatches / 10000).toBeLessThan(0.002);
  });
});

