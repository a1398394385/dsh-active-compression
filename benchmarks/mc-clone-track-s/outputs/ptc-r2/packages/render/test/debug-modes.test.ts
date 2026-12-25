import { describe, expect, it } from 'vitest';
import { buildWireframeLines, debugModeIndex, parseDebugMode } from '@mc/render';

describe('render/debug-modes 调试视图', () => {
  it('四开关映射正确且非法模式回退 off', () => {
    expect(parseDebugMode('off')).toBe('off');
    expect(parseDebugMode('light')).toBe('light');
    expect(parseDebugMode('normal')).toBe('normal');
    expect(parseDebugMode('wireframe')).toBe('wireframe');
    expect(parseDebugMode('bogus')).toBe('off');
    expect(parseDebugMode('')).toBe('off');
    expect(parseDebugMode(null)).toBe('off');
    expect(parseDebugMode(123)).toBe('off');
    expect(debugModeIndex('off')).toBe(0);
    expect(debugModeIndex('light')).toBe(1);
    expect(debugModeIndex('normal')).toBe(2);
    expect(debugModeIndex('wireframe')).toBe(3);
  });

  it('包围盒线框 12 条棱共 72 个 float，端点与包围盒角点一致', () => {
    const bounds = { minX: 1, minY: -2, minZ: 3, maxX: 5, maxY: 4, maxZ: 9 };
    const lines = buildWireframeLines(bounds);
    expect(lines).toHaveLength(72);
    const corners = new Set<string>();
    for (const x of [bounds.minX, bounds.maxX]) for (const y of [bounds.minY, bounds.maxY]) for (const z of [bounds.minZ, bounds.maxZ]) corners.add(`${x},${y},${z}`);
    expect(corners.size).toBe(8);
    const endpointSet = new Set<string>();
    const edgeSet = new Set<string>();
    for (let edge = 0; edge < 12; edge++) {
      const o = edge * 6;
      const a = `${lines[o]},${lines[o + 1]},${lines[o + 2]}`;
      const b = `${lines[o + 3]},${lines[o + 4]},${lines[o + 5]}`;
      expect(corners.has(a)).toBe(true);
      expect(corners.has(b)).toBe(true);
      expect(a).not.toBe(b);
      endpointSet.add(a); endpointSet.add(b);
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      edgeSet.add(key);
    }
    expect(endpointSet.size).toBe(8);
    expect(edgeSet.size).toBe(12);
  });
});
