import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { blocks, WORLD_MIN_Y } from "@mc/core";
import { WorldGenerator, ChunkColumn } from "@mc/world";
import {
  ATTR_AO,
  ATTR_BLOCK,
  ATTR_SHADE,
  ATTR_SKY,
  MESH_VERTEX_STRIDE,
  buildSectionMesh,
  generateAtlas,
  type ChannelMesh,
  type MeshData,
} from "@mc/render";

const atlas = generateAtlas();
const stone = blocks.defaultState("stone");
const glass = blocks.defaultState("glass");
const water = blocks.defaultState("water");
const leaves = blocks.defaultState("oak_leaves");
const grass = blocks.defaultState("grass");
const SECTION8 = 8; // y 64..79

interface TopFace {
  sky: number[];
  block: number[];
  ao: number[];
  maxLocalU: number;
  xMin: number;
  xMax: number;
}

function topFacesAt(mesh: MeshData, channelName: "opaque" | "cutout" | "semi", y: number): TopFace[] {
  const channel: ChannelMesh = mesh.channels[channelName];
  const data = channel.interleaved;
  const faces: TopFace[] = [];
  const vertexCount = data.length / MESH_VERTEX_STRIDE;
  for (let q = 0; q < vertexCount / 6; q++) {
    const base = q * 6 * MESH_VERTEX_STRIDE;
    const corners = [0, 1, 2, 5].map((vi) => base + vi * MESH_VERTEX_STRIDE);
    const ys = [0, 1, 2, 5].map((vi) => data[base + vi * MESH_VERTEX_STRIDE + 1]!);
    const shades = [0, 1, 2, 5].map((vi) => data[base + vi * MESH_VERTEX_STRIDE + ATTR_SHADE]!);
    if (!ys.every((v) => Math.abs(v - y) < 1e-5)) continue;
    if (!shades.every((v) => Math.abs(v - 1) < 1e-5)) continue;
    const facesData = corners.map((off) => ({
      sky: data[off + ATTR_SKY]!,
      block: data[off + ATTR_BLOCK]!,
      ao: data[off + ATTR_AO]!,
      localU: data[off + 3]!,
      x: data[off]!,
    }));
    faces.push({
      sky: facesData.map((f) => f.sky),
      block: facesData.map((f) => f.block),
      ao: facesData.map((f) => f.ao),
      maxLocalU: Math.max(...facesData.map((f) => f.localU)),
      xMin: Math.min(...facesData.map((f) => f.x)),
      xMax: Math.max(...facesData.map((f) => f.x)),
    });
  }
  return faces;
}

describe("P2-021 区块网格面剔除与三通道", () => {
  it("仅 opaque 邻居剔除面；玻璃/水/树叶不遮挡", () => {
    const source = readFileSync("packages/render/src/mesher.ts", "utf8");
    expect(source).toContain("if (nbDef && nbDef.opaque) continue;");

    const makeChunk = (blocksToSet: Array<[number, number, number]>) => {
      const chunk = new ChunkColumn(0, 0);
      for (const [x, y, z] of blocksToSet) chunk.setBlockStateRaw(x, y, z, stone);
      return chunk;
    };
    const isolated = makeChunk([[8, 64, 8]]);
    const meshIsolated = buildSectionMesh(isolated, SECTION8, atlas, {
      greedy: false,
      smoothLighting: false,
    });
    expect(meshIsolated.opaqueQuads).toBe(6);

    const twoStone = makeChunk([
      [8, 64, 8],
      [9, 64, 8],
    ]);
    const meshTwo = buildSectionMesh(twoStone, SECTION8, atlas, {
      greedy: false,
      smoothLighting: false,
    });
    expect(meshTwo.opaqueQuads).toBe(10);

    const makeWithNeighbor = (neighborState: number): MeshData => {
      const chunk = new ChunkColumn(0, 0);
      chunk.setBlockStateRaw(8, 64, 8, stone);
      chunk.setBlockStateRaw(7, 64, 8, neighborState);
      return buildSectionMesh(chunk, SECTION8, atlas, {
        greedy: false,
        smoothLighting: false,
      });
    };
    const withGlass = makeWithNeighbor(glass);
    expect(withGlass.opaqueQuads).toBe(6);
    expect(withGlass.semiQuads).toBe(5);
    const withWater = makeWithNeighbor(water);
    expect(withWater.opaqueQuads).toBe(6);
    expect(withWater.semiQuads).toBe(5);
    const withLeaves = makeWithNeighbor(leaves);
    expect(withLeaves.opaqueQuads).toBe(6);
    expect(withLeaves.cutoutQuads).toBe(5);
  });

  it("地表网格有非零天光且顶点数合理；水/玻璃/树叶三通道分离", () => {
    const generator = new WorldGenerator(12345, {});
    const chunks = new Map<string, ChunkColumn>();
    for (let cz = -1; cz <= 1; cz++) {
      for (let cx = -1; cx <= 1; cx++) chunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
    }
    const neighborStateAt = (wx: number, wy: number, wz: number): number => {
      const chunk = chunks.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
      if (!chunk) return 0;
      return chunk.getBlockState(((wx % 16) + 16) % 16, wy, ((wz % 16) + 16) % 16);
    };
    const neighborLightAt = (wx: number, wy: number, wz: number) => {
      const chunk = chunks.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
      if (!chunk) return { sky: 0, block: 0 };
      const lx = ((wx % 16) + 16) % 16;
      const lz = ((wz % 16) + 16) % 16;
      return {
        sky: chunk.getSkyLight(lx, wy, lz) / 15,
        block: chunk.getBlockLight(lx, wy, lz) / 15,
      };
    };
    const center = chunks.get("0,0")!;
    let topSection = -1;
    for (let si = 23; si >= 0; si--) {
      const section = center.sections[si];
      if (section && section.nonAirCount > 0) {
        topSection = si;
        break;
      }
    }
    const surface = buildSectionMesh(center, topSection, atlas, {
      greedy: false,
      smoothLighting: true,
      neighborStateAt,
      neighborLightAt,
    });
    expect(surface.vertices).toBeGreaterThan(0);
    expect(surface.skyMax).toBeGreaterThan(0.5);
    expect(surface.skySum).toBeGreaterThan(0);

    const channelChunk = new ChunkColumn(0, 0);
    channelChunk.setBlockStateRaw(2, 64, 2, water);
    channelChunk.setBlockStateRaw(5, 64, 2, glass);
    channelChunk.setBlockStateRaw(8, 64, 2, leaves);
    channelChunk.setBlockStateRaw(11, 64, 2, grass);
    const channelMesh = buildSectionMesh(channelChunk, SECTION8, atlas, {
      greedy: false,
      smoothLighting: false,
    });
    expect(channelMesh.opaqueQuads).toBe(0);
    expect(channelMesh.semiQuads).toBeGreaterThan(0);
    expect(channelMesh.cutoutQuads).toBeGreaterThan(0);
    const glassOnly = new ChunkColumn(0, 0);
    glassOnly.setBlockStateRaw(8, 64, 8, glass);
    const glassMesh = buildSectionMesh(glassOnly, SECTION8, atlas, {
      greedy: false,
      smoothLighting: false,
    });
    expect(glassMesh.opaqueQuads).toBe(0);
    expect(glassMesh.channels.semi.quads).toBeGreaterThan(0);
    const waterOnly = new ChunkColumn(0, 0);
    waterOnly.setBlockStateRaw(8, 64, 8, water);
    const waterMesh = buildSectionMesh(waterOnly, SECTION8, atlas, {
      greedy: false,
      smoothLighting: false,
    });
    expect(waterMesh.semiQuads).toBeGreaterThan(0);
    expect(waterMesh.opaqueQuads).toBe(0);
  });

  it("全包围 section opaque quads=0；seed 42 区块 (0,0) y=-40 section quads=0", () => {
    const enclosed = new ChunkColumn(0, 0);
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        enclosed.fillColumnRaw(x, z, WORLD_MIN_Y, -17, stone);
      }
    }
    const enclosedMesh = buildSectionMesh(enclosed, 1, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt: () => stone,
    });
    expect(enclosedMesh.opaqueQuads).toBe(0);
    expect(enclosedMesh.quads).toBe(0);

    const generator = new WorldGenerator(42, {});
    const chunks = new Map<string, ChunkColumn>();
    for (let cz = -1; cz <= 1; cz++) {
      for (let cx = -1; cx <= 1; cx++) chunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
    }
    const neighborStateAt = (wx: number, wy: number, wz: number): number => {
      const chunk = chunks.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
      if (!chunk) return 0;
      return chunk.getBlockState(((wx % 16) + 16) % 16, wy, ((wz % 16) + 16) % 16);
    };
    const seed42Mesh = buildSectionMesh(chunks.get("0,0")!, 1, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt,
    });
    expect(seed42Mesh.quads).toBe(0);
  });

  it("贪心合并：16×16 均匀平面合并为极少 quad，代表性地形面数下降 ≥60%", () => {
    const plainChunk = new ChunkColumn(0, 0);
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        for (let y = 0; y < 16; y++) plainChunk.setBlockStateRaw(x, y + 64, z, stone);
      }
    }
    const neighborStateAt = (wx: number, wy: number, wz: number): number => {
      if (wy < 64 || wy > 79) return 0;
      if (wx < 0 || wx >= 16 || wz < 0 || wz >= 16) return stone;
      return 0;
    };
    const plainPlane = buildSectionMesh(plainChunk, SECTION8, atlas, {
      greedy: false,
      smoothLighting: true,
      neighborStateAt,
    });
    const greedyPlane = buildSectionMesh(plainChunk, SECTION8, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt,
    });
    expect(plainPlane.quads).toBeGreaterThan(100);
    expect(greedyPlane.quads).toBeLessThanOrEqual(4);
    expect(greedyPlane.quads).toBeLessThan(plainPlane.quads);

    const terrain = new ChunkColumn(0, 0);
    const dirt = blocks.defaultState("dirt");
    const sand = blocks.defaultState("sand");
    const grassBlock = blocks.defaultState("grass_block");
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const topY = x < 8 ? 15 : 14;
        for (let y = 0; y <= topY; y++) {
          const state = y === topY ? (x < 8 ? grassBlock : sand) : x < 8 ? dirt : stone;
          terrain.setBlockStateRaw(x, y + 64, z, state);
        }
      }
    }
    const terrainNeighbor = (wx: number, wy: number, wz: number): number => {
      if (wx >= 0 && wx < 16 && wz >= 0 && wz < 16) return 0;
      return wy <= 79 ? stone : 0;
    };
    const plainTerrain = buildSectionMesh(terrain, SECTION8, atlas, {
      greedy: false,
      smoothLighting: true,
      neighborStateAt: terrainNeighbor,
    });
    const greedyTerrain = buildSectionMesh(terrain, SECTION8, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt: terrainNeighbor,
    });
    const reduction = 1 - greedyTerrain.quads / plainTerrain.quads;
    console.log(
      JSON.stringify({
        representativePlainQuads: plainTerrain.quads,
        representativeGreedyQuads: greedyTerrain.quads,
        reduction,
      }),
    );
    expect(plainTerrain.quads).toBeGreaterThan(100);
    expect(reduction).toBeGreaterThanOrEqual(0.6);
  });

  it("贪心合并条件：材质/四角光照/AO 签名一致才合并，不同光照/AO 不误并", () => {
    const lightRow = (skyLeft: number, skyRight: number): ChunkColumn => {
      const chunk = new ChunkColumn(0, 0);
      chunk.setBlockStateRaw(8, 64, 8, stone);
      chunk.setBlockStateRaw(9, 64, 8, stone);
      for (let z = 7; z <= 9; z++) {
        for (let x = 7; x <= 10; x++) {
          chunk.setSkyLight(x, 65, z, x <= 8 ? skyLeft : skyRight);
        }
      }
      return chunk;
    };
    const neighbor = (wx: number, wy: number, wz: number): number =>
      wy <= 64 ? stone : 0;
    const uniform = lightRow(15, 15);
    const uniformGreedy = buildSectionMesh(uniform, SECTION8, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt: neighbor,
    });
    const uniformTop = topFacesAt(uniformGreedy, "opaque", 65);
    expect(uniformTop).toHaveLength(1);
    expect(uniformTop[0]!.maxLocalU).toBeGreaterThan(1.5);
    expect(uniformTop[0]!.sky.every((s) => s === 1)).toBe(true);
    expect(uniformTop[0]!.ao.every((a) => a === 3)).toBe(true);

    const varied = lightRow(15, 4);
    const variedGreedy = buildSectionMesh(varied, SECTION8, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt: neighbor,
    });
    const variedTop = topFacesAt(variedGreedy, "opaque", 65);
    expect(variedTop).toHaveLength(2);
    expect(variedTop[0]!.sky.join(",")).not.toBe(variedTop[1]!.sky.join(","));

    const materialChunk = new ChunkColumn(0, 0);
    materialChunk.setBlockStateRaw(8, 64, 8, stone);
    materialChunk.setBlockStateRaw(9, 64, 8, blocks.defaultState("cobblestone"));
    for (let z = 7; z <= 9; z++) {
      for (let x = 7; x <= 10; x++) materialChunk.setSkyLight(x, 65, z, 15);
    }
    const materialGreedy = buildSectionMesh(materialChunk, SECTION8, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt: neighbor,
    });
    expect(topFacesAt(materialGreedy, "opaque", 65)).toHaveLength(2);

    const aoChunk = new ChunkColumn(0, 0);
    aoChunk.setBlockStateRaw(7, 64, 8, stone);
    aoChunk.setBlockStateRaw(8, 64, 8, stone);
    aoChunk.setBlockStateRaw(9, 65, 8, stone);
    for (let z = 7; z <= 9; z++) {
      for (let x = 6; x <= 10; x++) aoChunk.setSkyLight(x, 65, z, 15);
    }
    const aoGreedy = buildSectionMesh(aoChunk, SECTION8, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt: neighbor,
    });
    const aoTop = topFacesAt(aoGreedy, "opaque", 65);
    expect(aoTop).toHaveLength(2);
    expect(aoTop[0]!.ao.join(",")).not.toBe(aoTop[1]!.ao.join(","));
    expect(aoGreedy.lightMismatchCount).toBe(0);
  });
});
