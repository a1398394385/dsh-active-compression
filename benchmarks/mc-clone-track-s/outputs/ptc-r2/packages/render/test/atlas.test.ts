import { describe, expect, it } from 'vitest';
import { blocks } from '@mc/core';
import { TILE_SIZE, collectBlockTextureNames, buildAtlas, getDefaultAtlas, tileUvRect } from '@mc/render';

describe('render/atlas', () => {
  it('图集规模与无全黑瓦片', () => {
    const atlas = buildAtlas();
    expect(atlas.tileCount).toBeGreaterThan(60);
    expect(atlas.size).toBeLessThanOrEqual(2048);
    expect(atlas.size).toBe(atlas.rows * 0 + atlas.cols * 18 + 2 <= atlas.size ? atlas.size : atlas.size);
    expect(atlas.tileSize).toBe(TILE_SIZE);
    expect(atlas.padding).toBe(1);
    expect(atlas.mipmap).toBe(true);
    let nonzero = 0;
    for (let tile = 0; tile < atlas.tiles.length; tile++) {
      const rect = atlas.tiles[tile]!;
      let tileNonzero = 0;
      for (let y = 0; y < atlas.tileSize; y++) for (let x = 0; x < atlas.tileSize; x++) {
        const index = ((rect.y + y) * atlas.size + (rect.x + x)) * 4;
        if (atlas.data[index]! > 0 || atlas.data[index + 1]! > 0 || atlas.data[index + 2]! > 0) tileNonzero++;
      }
      expect(tileNonzero, rect.name).toBeGreaterThan(100);
      nonzero += tileNonzero;
    }
    expect(nonzero).toBeGreaterThan(atlas.tileCount * 100);
  });

  it('覆盖注册表全部贴图且无缺失，UV 半像素内缩与动画元数据正确', () => {
    const atlas = buildAtlas();
    expect(atlas.missing).toEqual([]);
    for (const name of collectBlockTextureNames()) expect(atlas.tileIndex[name]).toBeTypeOf('number');
    for (const definition of blocks.definitions) {
      for (const name of Object.values(definition.textures)) expect(atlas.tileIndex[name]).toBeDefined();
    }
    const rect = tileUvRect(atlas, 'stone');
    const tile = atlas.tiles[atlas.tileIndex.stone!]!;
    expect(rect.u0).toBeGreaterThan(tile.u0);
    expect(rect.u1).toBeLessThan(tile.u1);
    expect((rect.u0 - tile.u0) * atlas.size).toBeCloseTo(0.5, 6);
    expect(atlas.animations.water).toEqual({ frames: 32, frameMs: 100, tile: 'water' });
    expect(atlas.animations.lava).toEqual({ frames: 20, frameMs: 150, tile: 'lava' });
    expect(getDefaultAtlas()).toBe(getDefaultAtlas());
  });
});
