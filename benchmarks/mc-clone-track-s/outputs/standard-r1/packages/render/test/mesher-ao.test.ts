import { describe, expect, it } from "vitest";
import { WorldGenerator, ChunkColumn, type ChunkColumn as ChunkType } from "@mc/world";
import { blocks } from "@mc/core";
import {
  ATTR_AO,
  ATTR_BLOCK,
  ATTR_SHADE,
  ATTR_SKY,
  MESH_VERTEX_STRIDE,
  buildSectionMesh,
  generateAtlas,
} from "@mc/render";

const atlas = generateAtlas();
const stone = blocks.defaultState("stone");

function extractQuadCorners(
  interleaved: Float32Array,
): Array<{ sky: number[]; block: number[]; ao: number[]; y: number[]; shade: number[] }> {
  const quads: Array<{ sky: number[]; block: number[]; ao: number[]; y: number[]; shade: number[] }> =
    [];
  const vertexCount = interleaved.length / MESH_VERTEX_STRIDE;
  for (let q = 0; q < vertexCount / 6; q++) {
    const base = q * 6 * MESH_VERTEX_STRIDE;
    const cornerIndices = [0, 1, 2, 5];
    const data = cornerIndices.map((vi) => {
      const off = base + vi * MESH_VERTEX_STRIDE;
      return {
        sky: interleaved[off + ATTR_SKY]!,
        block: interleaved[off + ATTR_BLOCK]!,
        ao: interleaved[off + ATTR_AO]!,
        y: interleaved[off + 1]!,
        shade: interleaved[off + ATTR_SHADE]!,
      };
    });
    quads.push({
      sky: data.map((d) => d.sky),
      block: data.map((d) => d.block),
      ao: data.map((d) => d.ao),
      y: data.map((d) => d.y),
      shade: data.map((d) => d.shade),
    });
  }
  return quads;
}

function buildTerrainChunks(seed: number, radius: number): {
  chunks: Map<string, ChunkType>;
  neighborStateAt: (wx: number, wy: number, wz: number) => number;
  neighborLightAt: (
    wx: number,
    wy: number,
    wz: number,
  ) => { sky: number; block: number };
} {
  const generator = new WorldGenerator(seed, {});
  const chunks = new Map<string, ChunkType>();
  for (let cz = -radius; cz <= radius; cz++) {
    for (let cx = -radius; cx <= radius; cx++) chunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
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
  return { chunks, neighborStateAt, neighborLightAt };
}

describe("P2-023 顶点 AO 4 级与平滑光照", () => {
  it("AO 4 级编码完整出现，真实地形存在 0 级暗边与逐顶点光照梯度", () => {
    const { chunks, neighborStateAt, neighborLightAt } = buildTerrainChunks(12345, 1);
    const chunk = chunks.get("0,0")!;
    let topSection = -1;
    for (let si = 23; si >= 0; si--) {
      const section = chunk.sections[si];
      if (section && section.nonAirCount > 0) {
        topSection = si;
        break;
      }
    }
    const mesh = buildSectionMesh(chunk, topSection, atlas, {
      greedy: false,
      smoothLighting: true,
      neighborStateAt,
      neighborLightAt,
    });
    expect(mesh.vertices).toBeGreaterThan(0);
    for (let level = 0; level < 4; level++) {
      expect(mesh.aoCounts[level]).toBeGreaterThan(0);
    }
    const allAo = extractQuadCorners(mesh.channels.opaque.interleaved).flatMap((q) => q.ao);
    expect(Math.min(...allAo)).toBe(0);
    expect(Math.max(...allAo)).toBe(3);
    expect(mesh.skyMax).toBeGreaterThan(0.5);
    const allSky = extractQuadCorners(mesh.channels.opaque.interleaved).flatMap((q) => q.sky);
    expect(Math.min(...allSky)).toBeLessThan(Math.max(...allSky));
    console.log(JSON.stringify({ aoCounts: mesh.aoCounts, skyMax: mesh.skyMax }));
  });

  it("关闭 smoothLighting 回退按面统一光照，开启时逐顶点平滑", () => {
    const chunk = new ChunkColumn(0, 0);
    chunk.setBlockStateRaw(8, 64, 8, stone);
    chunk.setBlockStateRaw(9, 64, 8, stone);
    for (let z = 7; z <= 9; z++) {
      for (let x = 7; x <= 10; x++) chunk.setSkyLight(x, 65, z, x <= 8 ? 15 : 4);
    }
    const neighborStateAt = (wx: number, wy: number, wz: number): number =>
      wy <= 64 ? stone : 0;
    const smooth = buildSectionMesh(chunk, 8, atlas, {
      greedy: false,
      smoothLighting: true,
      neighborStateAt,
    });
    const flat = buildSectionMesh(chunk, 8, atlas, {
      greedy: false,
      smoothLighting: false,
      neighborStateAt,
    });
    expect(smooth.smoothLighting).toBe(true);
    expect(flat.smoothLighting).toBe(false);
    const topFacesSmooth = extractQuadCorners(smooth.channels.opaque.interleaved).filter(
      (q) => q.y.every((y) => Math.abs(y - 65) < 1e-5) && q.shade.every((s) => Math.abs(s - 1) < 1e-5),
    );
    const topFacesFlat = extractQuadCorners(flat.channels.opaque.interleaved).filter(
      (q) => q.y.every((y) => Math.abs(y - 65) < 1e-5) && q.shade.every((s) => Math.abs(s - 1) < 1e-5),
    );
    expect(topFacesSmooth.length).toBeGreaterThanOrEqual(1);
    expect(topFacesFlat.length).toBeGreaterThanOrEqual(1);
    for (const face of topFacesFlat) {
      expect(face.sky.every((s) => s === face.sky[0])).toBe(true);
      expect(face.block.every((b) => b === face.block[0])).toBe(true);
      expect(face.ao.every((a) => a === 3)).toBe(true);
    }
    const smoothVaries = topFacesSmooth.some((face) => {
      const set = new Set(face.sky);
      return set.size > 1;
    });
    expect(smoothVaries).toBe(true);
  });

  it("合并 quad 顶点光照一致（lightMismatchCount=0）且开关平滑光照均正确合并", () => {
    const chunk = new ChunkColumn(0, 0);
    for (let z = 4; z < 12; z++) {
      for (let x = 4; x < 12; x++) {
        for (let y = 64; y < 72; y++) {
          chunk.setBlockStateRaw(x, y, z, stone);
        }
      }
    }
    const neighborStateAt = (wx: number, wy: number, wz: number): number => {
      if (wx >= 4 && wx < 12 && wz >= 4 && wz < 12) return 0;
      return wy <= 71 ? stone : 0;
    };
    for (const smoothLighting of [true, false]) {
      const plain = buildSectionMesh(chunk, 8, atlas, {
        greedy: false,
        smoothLighting,
        neighborStateAt,
      });
      const greedy = buildSectionMesh(chunk, 8, atlas, {
        greedy: true,
        smoothLighting,
        neighborStateAt,
      });
      expect(greedy.quads).toBeLessThan(plain.quads);
      expect(greedy.mergedQuads).toBeGreaterThan(0);
      expect(greedy.lightMismatchCount).toBe(0);
      for (const q of extractQuadCorners(greedy.channels.opaque.interleaved)) {
        if (smoothLighting) {
          expect(q.sky.every((s) => s === q.sky[0])).toBe(true);
        }
      }
    }
  });

  it("同场景两次构建逐字节一致且单非空 section 网格均值 ≤4ms", () => {
    const { chunks, neighborStateAt, neighborLightAt } = buildTerrainChunks(12345, 4);
    const sampleChunks = [...chunks.values()];
    const sectionList: Array<{ chunk: ChunkType; sectionIndex: number }> = [];
    for (const chunk of sampleChunks) {
      for (let si = 23; si >= 0; si--) {
        const section = chunk.sections[si];
        if (section && section.nonAirCount > 0) {
          sectionList.push({ chunk, sectionIndex: si });
          break;
        }
      }
      if (sectionList.length >= 64) break;
    }
    const first = sectionList[0]!;
    const meshA = buildSectionMesh(first.chunk, first.sectionIndex, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt,
      neighborLightAt,
    });
    const meshB = buildSectionMesh(first.chunk, first.sectionIndex, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt,
      neighborLightAt,
    });
    for (const channel of ["opaque", "cutout", "semi"] as const) {
      expect(Buffer.from(meshA.channels[channel].interleaved.buffer).equals(
        Buffer.from(meshB.channels[channel].interleaved.buffer),
      )).toBe(true);
    }
    let totalMs = 0;
    for (const item of sectionList) {
      buildSectionMesh(item.chunk, item.sectionIndex, atlas, {
        greedy: true,
        smoothLighting: true,
        neighborStateAt,
        neighborLightAt,
      });
    }
    for (const item of sectionList) {
      const t0 = performance.now();
      buildSectionMesh(item.chunk, item.sectionIndex, atlas, {
        greedy: true,
        smoothLighting: true,
        neighborStateAt,
        neighborLightAt,
      });
      totalMs += performance.now() - t0;
    }
    const avgMs = totalMs / sectionList.length;
    console.log(JSON.stringify({ meshedSections: sectionList.length, avgMs }));
    expect(sectionList.length).toBeGreaterThanOrEqual(64);
    expect(avgMs).toBeLessThanOrEqual(4);
  }, 60000);
});
