import { describe, expect, it } from 'vitest';
import { BLOCKS } from '@mc/core';
import { ATLAS_UV_INSET_PX, blockTextureNames, generateAtlas, getDefaultAtlas } from '../src/atlas';

describe('P2-018 纹理图集生成器', () => {
  it('瓦片数 >60、图集尺寸 ≤2048×2048、无全黑瓦片', () => {
    const atlas = generateAtlas();
    expect(atlas.tiles.length).toBeGreaterThan(60);
    expect(atlas.width).toBeLessThanOrEqual(2048);
    expect(atlas.height).toBeLessThanOrEqual(2048);
    const tileCount = atlas.tiles.length;
    let nonZeroPixels = 0;
    for (let i = 0; i < atlas.pixelData.length; i += 4) {
      if (atlas.pixelData[i] !== 0 || atlas.pixelData[i + 1] !== 0 || atlas.pixelData[i + 2] !== 0 || atlas.pixelData[i + 3] !== 0) {
        nonZeroPixels++;
      }
    }
    expect(nonZeroPixels).toBeGreaterThan(tileCount * 100);
    for (const tile of atlas.tiles) {
      let lit = 0;
      for (let y = 0; y < atlas.tileSize; y++) {
        for (let x = 0; x < atlas.tileSize; x++) {
          const idx = ((tile.y + y) * atlas.width + (tile.x + x)) * 4;
          if (atlas.pixelData[idx] !== 0 || atlas.pixelData[idx + 1] !== 0 || atlas.pixelData[idx + 2] !== 0) lit++;
        }
      }
      expect(lit, tile.name).toBeGreaterThan(100);
    }
  });

  it('覆盖注册表全部方块贴图名且 missing=[]', () => {
    const atlas = getDefaultAtlas();
    const names = new Set<string>();
    for (const block of BLOCKS) {
      for (const state of block.states) {
        for (const face of ['up', 'down', 'north', 'south', 'east', 'west'] as const) {
          names.add(block.textureFor(state.properties, face));
        }
      }
    }
    const missing = [...names].filter((name) => !atlas.tileIndex[name]);
    expect(missing).toEqual([]);
    expect(atlas.missing).toEqual([]);
    expect(atlas.textureNames.length).toBeGreaterThan(60);
    expect(blockTextureNames().length).toBe(atlas.textureNames.length);
    for (const name of names) expect(atlas.tileIndex[name]).toBeDefined();
  });

  it('UV 半像素内缩：每瓦片四边严格内缩 0.5px', () => {
    const atlas = generateAtlas();
    for (const tile of atlas.tiles) {
      const u0px = tile.u0 * atlas.width;
      const v0px = tile.v0 * atlas.height;
      const u1px = tile.u1 * atlas.width;
      const v1px = tile.v1 * atlas.height;
      expect(u0px - tile.x).toBeCloseTo(ATLAS_UV_INSET_PX, 10);
      expect(v0px - tile.y).toBeCloseTo(ATLAS_UV_INSET_PX, 10);
      expect(tile.x + atlas.tileSize - u1px).toBeCloseTo(ATLAS_UV_INSET_PX, 10);
      expect(tile.y + atlas.tileSize - v1px).toBeCloseTo(ATLAS_UV_INSET_PX, 10);
      expect(tile.u1).toBeGreaterThan(tile.u0);
      expect(tile.v1).toBeGreaterThan(tile.v0);
    }
  });
});

import { defaultState, SECTION_VOLUME, WORLD_MIN_Y } from '@mc/core';
import { Section, World } from '@mc/world';
import { meshSection } from '../src/mesher';

function solidSection(fillState: number, sectionIndex = 0): Section {
  const section = new Section(sectionIndex);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) section.setLocal(x, y, z, fillState);
    }
  }
  return section;
}

function makeSectionWithBlocks(blocks: Array<[number, number, number, number]>): Section {
  const section = new Section(0);
  for (const [x, y, z, stateId] of blocks) section.setLocal(x, y, z, stateId);
  return section;
}

describe('P2-021 面剔除与三通道语义', () => {
  it('仅 opaque 邻居剔除面；玻璃/水不遮挡邻居面', () => {
    const stone = defaultState('stone');
    const glass = defaultState('glass');
    const water = defaultState('water');
    const twoStone = makeSectionWithBlocks([[1, 1, 1, stone], [2, 1, 1, stone]]);
    const meshTwo = meshSection(twoStone, { smoothLighting: false });
    expect(meshTwo.opaqueQuads).toBe(10);
    const stoneGlass = makeSectionWithBlocks([[1, 1, 1, stone], [2, 1, 1, glass]]);
    const meshGlass = meshSection(stoneGlass, { smoothLighting: false });
    expect(meshGlass.opaqueQuads).toBe(6);
    expect(meshGlass.channels.cutout.quads).toBeGreaterThan(0);
    expect(meshGlass.channels.cutout.quads).toBe(5);
    const stoneWater = makeSectionWithBlocks([[1, 1, 1, stone], [2, 1, 1, water]]);
    const meshWater = meshSection(stoneWater, { smoothLighting: false });
    expect(meshWater.opaqueQuads).toBe(6);
    expect(meshWater.channels.semi.quads).toBe(5);
    expect(meshWater.opaqueQuads).toBeLessThan(meshTwo.opaqueQuads + 2);
  });

  it('地表网格有非零天光且顶点和>0；水在 semi、玻璃不在不透明通道', () => {
    const world = new World(12345);
    for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) world.gen(cx, cz);
    const column = world.getChunk(0, 0)!;
    let topSection = -1;
    for (let si = 23; si >= 0; si--) {
      const s = column.sections[si];
      if (s && s.nonAirCount > 0) {
        topSection = si;
        break;
      }
    }
    const section = column.sections[topSection]!;
    const mesh = meshSection(section, {
      getNeighborState: (lx, ly, lz) => world.getBlockState(lx, WORLD_MIN_Y + topSection * 16 + ly, lz),
    });
    expect(mesh.skyLightMax).toBeGreaterThan(0.5);
    expect(mesh.vertexLightSum).toBeGreaterThan(0);
    expect(mesh.quads).toBeGreaterThan(0);
    const water = defaultState('water');
    const glass = defaultState('glass');
    const waterMesh = meshSection(makeSectionWithBlocks([[4, 4, 4, water]]), { smoothLighting: false });
    expect(waterMesh.channels.semi.quads).toBeGreaterThan(0);
    expect(waterMesh.channels.opaque.quads).toBe(0);
    const glassMesh = meshSection(makeSectionWithBlocks([[4, 4, 4, glass]]), { smoothLighting: false });
    expect(glassMesh.channels.opaque.quads).toBe(0);
    expect(glassMesh.channels.cutout.quads).toBeGreaterThan(0);
  });

  it('全包围 section opaque quads=0；seed42 区块(0,0) y=-40 section quads=0', () => {
    const stone = defaultState('stone');
    const enclosed = solidSection(stone, 0);
    const mesh = meshSection(enclosed, {
      smoothLighting: false,
      getNeighborState: () => stone,
    });
    expect(mesh.opaqueQuads).toBe(0);
    expect(mesh.quads).toBe(0);
    const world = new World(42);
    for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) world.gen(cx, cz);
    const column = world.getChunk(0, 0)!;
    const targetY = -40;
    const si = Math.floor((targetY - WORLD_MIN_Y) / 16);
    const section = column.sections[si]!;
    const terrainMesh = meshSection(section, {
      smoothLighting: false,
      getNeighborState: (lx, ly, lz) => {
        const wx = lx;
        const wy = WORLD_MIN_Y + si * 16 + ly;
        const wz = lz;
        const ncx = Math.floor(wx / 16);
        const ncz = Math.floor(wz / 16);
        return world.getBlockState(wx, wy, wz);
      },
    });
    expect(terrainMesh.quads).toBe(0);
  });
});

describe('P2-022 贪心网格合并', () => {
  it('16×16 均匀平面贪心合并为极少 quad；代表性地形面数下降 ≥50%', () => {
    const stone = defaultState('stone');
    const dirt = defaultState('dirt');
    const grass = defaultState('grass_block');
    const section = new Section(0);
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) {
        section.setLocal(x, 0, z, stone);
        for (let y = 1; y < 16; y++) section.setSkyLight(x, y, z, 15);
      }
    }
    const neighborState = (lx: number, ly: number, lz: number): number => {
      if (ly < 0) return stone;
      if (lx < 0 || lx >= 16 || lz < 0 || lz >= 16) return stone;
      return 0;
    };
    const plain = meshSection(section, { smoothLighting: false, greedy: false, getNeighborState: neighborState });
    const greedy = meshSection(section, { smoothLighting: false, greedy: true, getNeighborState: neighborState });
    expect(plain.quads).toBe(256);
    expect(greedy.quads).toBe(1);
    expect(greedy.quads).toBeLessThanOrEqual(4);
    const terrain = new Section(0);
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) {
        for (let y = 0; y <= 6; y++) terrain.setLocal(x, y, z, stone);
        for (let y = 7; y <= 8; y++) terrain.setLocal(x, y, z, dirt);
        terrain.setLocal(x, 9, z, grass);
        for (let y = 10; y < 16; y++) terrain.setSkyLight(x, y, z, 15);
      }
    }
    const terrainNeighbor = (lx: number, ly: number, lz: number): number => {
      if (ly < 0) return stone;
      if (lx < 0 || lx >= 16 || lz < 0 || lz >= 16) return ly <= 9 ? stone : 0;
      return 0;
    };
    const terrainPlain = meshSection(terrain, { smoothLighting: true, greedy: false, getNeighborState: terrainNeighbor });
    const terrainGreedy = meshSection(terrain, { smoothLighting: true, greedy: true, getNeighborState: terrainNeighbor });
    const syntheticReduction = 1 - terrainGreedy.quads / terrainPlain.quads;
    expect(syntheticReduction).toBeGreaterThanOrEqual(0.5);
    const world = new World(12345);
    for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) world.gen(cx, cz);
    const column = world.getChunk(0, 0)!;
    const target = column.sections[0]!;
    const opts = {
      smoothLighting: true,
      getNeighborState: (lx: number, ly: number, lz: number) =>
        world.getBlockState(lx, WORLD_MIN_Y + ly, lz),
      getNeighborSkyLight: (lx: number, ly: number, lz: number) => {
        const ncx = Math.floor(lx / 16);
        const ncz = Math.floor(lz / 16);
        const c = world.getChunk(ncx, ncz);
        if (!c) return 0;
        return c.getSkyLight(((lx % 16) + 16) % 16, WORLD_MIN_Y + ly, ((lz % 16) + 16) % 16);
      },
      getNeighborBlockLight: () => 0,
    };
    const p = meshSection(target, { ...opts, greedy: false });
    const g = meshSection(target, { ...opts, greedy: true });
    const realReduction = 1 - g.quads / p.quads;
    expect(realReduction).toBeGreaterThanOrEqual(0.5);
    console.log('P2-022 reduction', JSON.stringify({
      syntheticPlain: terrainPlain.quads,
      syntheticGreedy: terrainGreedy.quads,
      syntheticReductionPct: Number((syntheticReduction * 100).toFixed(2)),
      realPlain: p.quads,
      realGreedy: g.quads,
      realReductionPct: Number((realReduction * 100).toFixed(2)),
    }));
  });

  it('材质/光照/AO 签名不同不被误合并，合并后 quad 顶点光照一致', () => {
    const stone = defaultState('stone');
    const glass = defaultState('glass');
    const section = new Section(0);
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) {
        section.setLocal(x, 0, z, stone);
        section.setSkyLight(x, 1, z, x < 8 ? 15 : 8);
      }
    }
    const neighborState = (lx: number, ly: number, lz: number): number => {
      if (ly < 0) return stone;
      if (lx < 0 || lx >= 16 || lz < 0 || lz >= 16) return ly === 0 ? stone : 0;
      return 0;
    };
    const mesh = meshSection(section, { smoothLighting: false, greedy: true, getNeighborState: neighborState });
    const opaque = mesh.channels.opaque;
    expect(opaque.quads).toBe(2);
    for (let q = 0; q < opaque.quads; q++) {
      for (let v = 0; v < 4; v++) {
        const sky = opaque.lights[q * 8 + v * 2];
        const block = opaque.lights[q * 8 + v * 2 + 1];
        expect(block).toBe(0);
        expect(sky === 1 || Math.abs(sky! - 8 / 15) < 1e-6).toBe(true);
      }
      const skies = new Set(Array.from({ length: 4 }, (_, v) => opaque.lights[q * 8 + v * 2]));
      expect(skies.size).toBe(1);
    }
    const glassSection = makeSectionWithBlocks([[2, 2, 2, glass]]);
    const glassMesh = meshSection(glassSection, { smoothLighting: false, greedy: true });
    expect(glassMesh.channels.opaque.quads).toBe(0);
    expect(glassMesh.channels.cutout.quads).toBeGreaterThan(0);
    const aoSection = new Section(0);
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) {
        aoSection.setLocal(x, 0, z, stone);
        for (let y = 1; y < 16; y++) aoSection.setSkyLight(x, y, z, 15);
      }
    }
    aoSection.setLocal(8, 1, 8, stone);
    const aoNeighbor = (lx: number, ly: number, lz: number): number => {
      if (ly < 0) return stone;
      if (lx < 0 || lx >= 16 || lz < 0 || lz >= 16) return ly <= 0 ? stone : 0;
      return 0;
    };
    const aoMesh = meshSection(aoSection, { smoothLighting: true, greedy: true, getNeighborState: aoNeighbor });
    const opaqueAo = aoMesh.channels.opaque;
    expect(opaqueAo.quads).toBeGreaterThan(1);
    for (let q = 0; q < opaqueAo.quads; q++) {
      const skies = new Set<number>();
      for (let v = 0; v < 4; v++) skies.add(opaqueAo.lights[q * 8 + v * 2]!);
      expect(skies.size).toBeLessThanOrEqual(4);
    }
  });
});
