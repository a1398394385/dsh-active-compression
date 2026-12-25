import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { StateHasher } from '@mc/math';
import { World } from '@mc/world';

interface ChunkSnapshot { cx: number; cz: number; hash: string; }
interface Snapshot { seed: number; radius: number; chunkCount: number; chunks: ChunkSnapshot[]; overallHash: string; }

function buildSnapshot(seed: number): Snapshot {
  const world = new World(seed);
  const chunks: ChunkSnapshot[] = [];
  for (let cz = -2; cz <= 2; cz++) {
    for (let cx = -2; cx <= 2; cx++) {
      world.genChunk(cx, cz);
      chunks.push({ cx, cz, hash: world.chunkHash(cx, cz) });
    }
  }
  const hasher = new StateHasher();
  hasher.updateInt32(seed);
  for (const chunk of chunks) {
    hasher.updateInt32(chunk.cx);
    hasher.updateInt32(chunk.cz);
    hasher.updateString(chunk.hash);
  }
  return { seed, radius: 2, chunkCount: chunks.length, chunks, overallHash: hasher.digest() };
}

describe('gate G1 snapshot 5x5', () => {
  it('固定种子 5×5 区块快照哈希稳定', () => {
    const first = buildSnapshot(20261225);
    const second = buildSnapshot(20261225);
    expect(first.chunks).toHaveLength(25);
    expect(first.chunks.map((chunk) => chunk.hash)).toEqual(second.chunks.map((chunk) => chunk.hash));
    expect(first.overallHash).toBe(second.overallHash);
    expect(first.overallHash).toMatch(/^[0-9a-f]{32}$/);
    const out = process.env.G1_SNAPSHOT_OUT;
    if (out) {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, JSON.stringify({ ...first, stable: true, generatedBy: 'packages/world/test/g1-snapshot.test.ts' }, null, 2) + '\n');
    }
  });
});
