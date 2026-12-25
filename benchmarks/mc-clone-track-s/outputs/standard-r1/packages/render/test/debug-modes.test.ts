import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  DEBUG_MODES,
  buildBoxEdges,
  normalizeDebugMode,
} from "@mc/render";

describe("P2-029 调试视图：线框、区块边界、光照层、法线", () => {
  it("四开关映射正确，非法模式回退 off", () => {
    expect(DEBUG_MODES).toEqual(["off", "light", "normal", "wireframe"]);
    expect(normalizeDebugMode("off")).toBe("off");
    expect(normalizeDebugMode("light")).toBe("light");
    expect(normalizeDebugMode("normal")).toBe("normal");
    expect(normalizeDebugMode("wireframe")).toBe("wireframe");
    expect(normalizeDebugMode(" LIGHT ")).toBe("light");
    expect(normalizeDebugMode("bogus")).toBe("off");
    expect(normalizeDebugMode("")).toBe("off");
    expect(normalizeDebugMode(null)).toBe("off");
    expect(normalizeDebugMode(42)).toBe("off");
    expect(normalizeDebugMode(undefined)).toBe("off");
    const rendererSource = readFileSync("packages/render/src/renderer.ts", "utf8");
    expect(rendererSource).toContain("uDebugMode");
    expect(rendererSource).toContain("setDebugMode");
    expect(rendererSource).toContain("setChunkBorders");
    expect(rendererSource).toContain('drawArrays(gl.LINES');
  });

  it("包围盒线框 12 条棱 72 个 float，端点与包围盒角点一致", () => {
    const bounds = {
      min: { x: 1, y: 2, z: 3 },
      max: { x: 17, y: 18, z: 19 },
    };
    const edges = buildBoxEdges(bounds);
    expect(edges).toBeInstanceOf(Float32Array);
    expect(edges.length).toBe(72);
    const corners = new Set<string>();
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) corners.add(`${x},${y},${z}`);
      }
    }
    const seenCorners = new Map<string, number>();
    const edgeSet = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const base = i * 6;
      const a = `${edges[base]},${edges[base + 1]},${edges[base + 2]}`;
      const b = `${edges[base + 3]},${edges[base + 4]},${edges[base + 5]}`;
      expect(corners.has(a)).toBe(true);
      expect(corners.has(b)).toBe(true);
      expect(a).not.toBe(b);
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      edgeSet.add(key);
      seenCorners.set(a, (seenCorners.get(a) ?? 0) + 1);
      seenCorners.set(b, (seenCorners.get(b) ?? 0) + 1);
    }
    expect(edgeSet.size).toBe(12);
    expect(seenCorners.size).toBe(8);
    for (const count of seenCorners.values()) expect(count).toBe(3);
  });

  it("四个调试开关与区块边界叠加层均已接入主入口", () => {
    const mainSource = readFileSync("apps/game/src/main.ts", "utf8");
    expect(mainSource).toContain("setDebugMode");
    expect(mainSource).toContain("setChunkBorders");
    expect(mainSource).toContain("debug");
    expect(mainSource).toContain("borders");
  });
});
