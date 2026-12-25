import { describe, expect, it } from "vitest";
import { blocks } from "@mc/core";
import { ATLAS_TILE_SIZE, generateAtlas } from "@mc/render";

describe("P2-018 纹理图集生成器", () => {
  it("图集规模 >60 瓦片、尺寸 ≤2048 且无全黑瓦片", () => {
    const atlas = generateAtlas();
    expect(atlas.tiles.length).toBeGreaterThan(60);
    expect(atlas.width).toBeLessThanOrEqual(2048);
    expect(atlas.height).toBeLessThanOrEqual(2048);
    expect(atlas.width).toBeGreaterThanOrEqual(atlas.columns * ATLAS_TILE_SIZE);
    let nonzero = 0;
    for (let i = 0; i < atlas.pixels.length; i += 4) {
      if (atlas.pixels[i]! > 0 || atlas.pixels[i + 1]! > 0 || atlas.pixels[i + 2]! > 0) nonzero++;
    }
    expect(nonzero).toBeGreaterThan(atlas.tiles.length * 100);
    for (const index of atlas.animations.water.frameTiles) {
      expect(atlas.tilePositions[index]).toBeDefined();
    }
    let tileNonzero = 0;
    for (let ty = 0; ty < atlas.tileSize; ty++) {
      for (let tx = 0; tx < atlas.tileSize; tx++) {
        const pos = atlas.tilePositions[atlas.tileIndex["stone"]!]!;
        const px = pos.column * atlas.tileStride + atlas.tilePadding + tx;
        const py = pos.row * atlas.tileStride + atlas.tilePadding + ty;
        const off = (py * atlas.width + px) * 4;
        if (atlas.pixels[off]! > 0 || atlas.pixels[off + 1]! > 0 || atlas.pixels[off + 2]! > 0) {
          tileNonzero++;
        }
      }
    }
    expect(tileNonzero).toBeGreaterThan(100);
    expect(atlas.tilePadding).toBeGreaterThanOrEqual(2);
    expect(atlas.mipmaps.length).toBeGreaterThan(1);
  });

  it("blocks 注册表每个贴图名都在 atlas.tileIndex 中且 missing=[]", () => {
    const atlas = generateAtlas();
    const faces = ["up", "down", "north", "south", "east", "west"] as const;
    const missing: string[] = [];
    for (const block of blocks.all()) {
      for (const state of block.states) {
        for (const face of faces) {
          const name = blocks.textureFor(state.id, face);
          if (atlas.tileIndex[name] === undefined) missing.push(name);
        }
      }
    }
    expect(missing).toEqual([]);
    expect(atlas.missing).toEqual([]);
    expect(atlas.tileIndex["water"]).toBeTypeOf("number");
    expect(atlas.tileIndex["lava"]).toBeTypeOf("number");
    expect(atlas.animations.water.frames).toBe(32);
    expect(atlas.animations.lava.frames).toBe(20);
  });
});

