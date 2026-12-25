import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { StateHasher } from '@mc/math';
import { World } from '../src/world';

describe('G1 固定种子 5×5 区块快照', () => {
  it('两次独立生成哈希稳定并落盘快照', () => {
    const seed = 12345;
    const build = () => {
      const world = new World(seed);
      const chunkHashes: Record<string, string> = {};
      const rows: string[] = [];
      for (let cz = -2; cz <= 2; cz++) {
        for (let cx = -2; cx <= 2; cx++) {
          const hash = world.chunkHash(cx, cz);
          chunkHashes[`${cx},${cz}`] = hash;
          rows.push(hash);
        }
      }
      const worldHash = world.hash(2);
      const combinedHasher = new StateHasher();
      for (const row of rows) combinedHasher.updateString(row);
      return { worldHash, chunkHashes, combined: combinedHasher.digest(), chunks: world.stats().chunks };
    };
    const first = build();
    const second = build();
    expect(first.worldHash).toBe(second.worldHash);
    expect(first.chunkHashes).toEqual(second.chunkHashes);
    expect(first.combined).toBe(second.combined);
    const snapshot = {
      seed,
      area: '5x5',
      range: { minCx: -2, maxCx: 2, minCz: -2, maxCz: 2 },
      chunkCount: 25,
      chunks: first.chunks,
      worldHash: first.worldHash,
      combinedHash: first.combined,
      chunkHashes: first.chunkHashes,
      stable: true,
    };
    if (!existsSync('docs/evidence/phase-gates/G1/snapshot.json')) {
      mkdirSync('docs/evidence/phase-gates/G1', { recursive: true });
      writeFileSync('docs/evidence/phase-gates/G1/snapshot.json', `${JSON.stringify(snapshot, null, 2)}\n`);
    }
  }, 60000);
});
