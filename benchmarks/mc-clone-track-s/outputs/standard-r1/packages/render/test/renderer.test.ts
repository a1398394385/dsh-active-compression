import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("P2-019 WebGL2 渲染器骨架静态契约", () => {
  it("GLStats 六计数器与 renderer.stats 字段、F3 HUD 统计行齐全", () => {
    const glSource = readFileSync("packages/render/src/gl.ts", "utf8");
    for (const field of [
      "drawCalls",
      "triangles",
      "stateChanges",
      "programs",
      "textures",
      "buffers",
    ]) {
      expect(glSource).toContain(`${field}: number`);
    }
    const rendererSource = readFileSync("packages/render/src/renderer.ts", "utf8");
    for (const field of [
      "drawCalls",
      "triangles",
      "stateChanges",
      "programs",
      "textures",
      "buffers",
      "chunks",
      "sections",
      "quads",
      "fps",
    ]) {
      expect(rendererSource).toContain(`${field}:`);
    }
    const mainSource = readFileSync("apps/game/src/main.ts", "utf8");
    expect(mainSource).toContain("Quads: ");
    expect(mainSource).toContain("Draw: ");
    expect(mainSource).toContain("Tris: ");
    expect(mainSource).toContain("camera.setViewport");
    expect(mainSource).toContain("pointerlockchange");
    expect(mainSource).toContain("requestPointerLock");
    expect(mainSource).toContain("movementX");
  });

  it("视锥/距离剔除与三通道渲染接线齐全", () => {
    const rendererSource = readFileSync("packages/render/src/renderer.ts", "utf8");
    expect(rendererSource).toContain("frustum.intersectsAABB");
    expect(rendererSource).toContain("isAABBWithinDistance");
    expect(rendererSource).toContain("semiItems.sort");
    expect(rendererSource).toContain("uMode");
    const cullingSource = readFileSync("packages/render/src/culling.ts", "utf8");
    expect(cullingSource).toContain("distanceToAABB");
  });
});

