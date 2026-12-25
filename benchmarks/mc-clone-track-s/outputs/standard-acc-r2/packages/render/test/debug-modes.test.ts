import { describe, expect, it } from 'vitest';
import { aabb } from '@mc/math';
import { DEBUG_VIEW_MODES, buildBoxWireframe, normalizeDebugMode } from '../src/debug';

describe('P2-029 调试视图模式与包围盒线框', () => {
  it('四开关映射正确，非法模式回退 off', () => {
    expect(DEBUG_VIEW_MODES).toEqual(['off', 'wireframe', 'chunk_borders', 'light', 'normals']);
    expect(normalizeDebugMode('wireframe')).toBe('wireframe');
    expect(normalizeDebugMode('chunk_borders')).toBe('chunk_borders');
    expect(normalizeDebugMode('light')).toBe('light');
    expect(normalizeDebugMode('normals')).toBe('normals');
    expect(normalizeDebugMode('off')).toBe('off');
    expect(normalizeDebugMode('wire')).toBe('off');
    expect(normalizeDebugMode('')).toBe('off');
    expect(normalizeDebugMode('LIGHT')).toBe('off');
    expect(normalizeDebugMode(null)).toBe('off');
    expect(normalizeDebugMode(undefined)).toBe('off');
    expect(normalizeDebugMode(123)).toBe('off');
    expect(normalizeDebugMode({ mode: 'wireframe' })).toBe('off');
  });

  it('包围盒线框 12 条棱 72 个 float，端点与包围盒角点一致', () => {
    const box = aabb(1, 2, 3, 17, 18, 11);
    const wire = buildBoxWireframe(box);
    expect(wire).toBeInstanceOf(Float32Array);
    expect(wire.length).toBe(72);
    expect(wire.length / 6).toBe(12);
    const corners = [
      [1, 2, 3], [17, 2, 3], [17, 2, 11], [1, 2, 11],
      [1, 18, 3], [17, 18, 3], [17, 18, 11], [1, 18, 11],
    ];
    const isCorner = (x: number, y: number, z: number): boolean =>
      corners.some((c) => Math.abs(c[0]! - x) < 1e-6 && Math.abs(c[1]! - y) < 1e-6 && Math.abs(c[2]! - z) < 1e-6);
    const degrees = new Map<string, number>();
    for (let edge = 0; edge < 12; edge++) {
      const base = edge * 6;
      const a = [wire[base]!, wire[base + 1]!, wire[base + 2]!];
      const b = [wire[base + 3]!, wire[base + 4]!, wire[base + 5]!];
      expect(isCorner(a[0]!, a[1]!, a[2]!)).toBe(true);
      expect(isCorner(b[0]!, b[1]!, b[2]!)).toBe(true);
      const diff = [Math.abs(a[0]! - b[0]!), Math.abs(a[1]! - b[1]!), Math.abs(a[2]! - b[2]!)];
      const nonZero = diff.filter((v) => v > 1e-6);
      expect(nonZero.length).toBe(1);
      const keyA = a.join(',');
      const keyB = b.join(',');
      degrees.set(keyA, (degrees.get(keyA) ?? 0) + 1);
      degrees.set(keyB, (degrees.get(keyB) ?? 0) + 1);
    }
    expect(degrees.size).toBe(8);
    for (const degree of degrees.values()) expect(degree).toBe(3);
  });
});
