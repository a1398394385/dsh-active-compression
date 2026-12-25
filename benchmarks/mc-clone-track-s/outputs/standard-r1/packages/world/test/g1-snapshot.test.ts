import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { blocks, CHUNK_SIZE, SECTION_COUNT } from "@mc/core";
import { Rng, StateHasher } from "@mc/math";
import { ChunkColumn } from "@mc/world";

const SEED = 20260101;

interface ChunkSnapshot {
  cx: number;
  cz: number;
  hash: string;
  allocatedSections: number;
  nonAir: number;
  heightmapHash: string;
}

function buildSnapshot(seed: number): { chunks: ChunkSnapshot[]; combinedHash: string } {
  const rng = new Rng(seed);
  const states = [
    blocks.defaultState("stone"),
    blocks.defaultState("grass_block"),
    blocks.defaultState("water"),
    blocks.defaultState("oak_log"),
    blocks.defaultState("glass"),
  ];
  const chunks: ChunkSnapshot[] = [];
  for (let cz = -2; cz <= 2; cz++) {
    for (let cx = -2; cx <= 2; cx++) {
      const chunk = new ChunkColumn(cx, cz);
      for (let i = 0; i < 96; i++) {
        const x = rng.nextInt(CHUNK_SIZE);
        const z = rng.nextInt(CHUNK_SIZE);
        const y = -32 + rng.nextInt(160);
        const state = states[rng.nextInt(states.length)]!;
        chunk.setBlockState(x, y, z, state);
      }
      for (let section = 0; section < SECTION_COUNT; section++) {
        for (let by = 0; by < 4; by++) {
          for (let bz = 0; bz < 4; bz++) {
            for (let bx = 0; bx < 4; bx++) {
              const y = -64 + section * 16 + by * 4;
              const biome = ((cx * 31 + cz * 17 + section * 7 + by * 3 + bx + bz + 64) % 32) & 0xff;
              chunk.setBiome(bx * 4, y, bz * 4, biome);
            }
          }
        }
      }
      const hasher = new StateHasher();
      hasher.updateUint32(seed);
      hasher.updateUint32(cx);
      hasher.updateUint32(cz);
      hasher.updateUint32(chunk.surface.length);
      for (let i = 0; i < chunk.surface.length; i++) {
        hasher.updateUint32(chunk.surface[i]!);
        hasher.updateUint32(chunk.motionBlocking[i]!);
        hasher.updateUint32(chunk.oceanFloor[i]!);
      }
      hasher.updateBytes(chunk.biomes);
      let allocatedSections = 0;
      let nonAir = 0;
      for (let i = 0; i < SECTION_COUNT; i++) {
        const section = chunk.sections[i];
        hasher.updateUint32(section ? 1 : 0);
        if (!section) continue;
        allocatedSections++;
        nonAir += section.nonAirCount;
        hasher.updateUint32(section.nonAirCount);
        hasher.updateUint32(section.bits);
        hasher.updateUint32(section.palette.size);
        hasher.updateUint32(section.palette.isGlobal ? 1 : 0);
        for (let id = 0; id < section.palette.size; id++) {
          hasher.updateUint32(section.palette.valueFor(id));
        }
        for (let w = 0; w < section.storage.data.length; w++) {
          hasher.updateUint32(section.storage.data[w]!);
        }
      }
      const heightmapHasher = new StateHasher();
      for (let i = 0; i < 256; i++) {
        heightmapHasher.updateUint32(chunk.surface[i]!);
        heightmapHasher.updateUint32(chunk.motionBlocking[i]!);
        heightmapHasher.updateUint32(chunk.oceanFloor[i]!);
      }
      chunks.push({
        cx,
        cz,
        hash: hasher.digest(),
        allocatedSections,
        nonAir,
        heightmapHash: heightmapHasher.digest(),
      });
    }
  }
  const combined = new StateHasher();
  combined.updateUint32(seed);
  for (const c of chunks) {
    combined.updateString(`${c.cx},${c.cz}:${c.hash}:${c.heightmapHash}`);
  }
  return { chunks, combinedHash: combined.digest() };
}

describe("G1 固定种子 5×5 区块快照", () => {
  it("固定种子 5×5 区块快照哈希稳定", () => {
    const first = buildSnapshot(SEED);
    const second = buildSnapshot(SEED);
    expect(second).toEqual(first);
    expect(first.chunks).toHaveLength(25);
    expect(first.combinedHash).toHaveLength(16);
    for (const chunk of first.chunks) {
      expect(chunk.hash).toHaveLength(16);
      expect(chunk.heightmapHash).toHaveLength(16);
    }
    const outPath = process.env.G1_SNAPSHOT_OUT;
    if (outPath) {
      mkdirSync(dirname(outPath), { recursive: true });
      const payload = {
        task: "G1",
        seed: SEED,
        grid: "5x5",
        chunks: first.chunks,
        combinedHash: first.combinedHash,
        deterministic: true,
      };
      writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n");
    }
  });
});

