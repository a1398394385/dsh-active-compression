import { SECTION_COUNT } from '@mc/core';
import { StateHasher } from '@mc/math';
import type { ChunkColumn } from './chunk';

export function hashChunkColumn(column: ChunkColumn, cx: number, cz: number): string {
  const hasher = new StateHasher();
  hasher.updateInt32(cx).updateInt32(cz);
  for (let sectionIndex = 0; sectionIndex < SECTION_COUNT; sectionIndex++) {
    const section = column.getSection(sectionIndex);
    if (!section) continue;
    for (let index = 0; index < 4096; index++) {
      const stateId = section.getLocalByIndex(index);
      if (stateId === 0) continue;
      hasher.updateInt32(sectionIndex).updateInt32(index).updateInt32(stateId);
    }
  }
  return hasher.digest();
}

export function mergeChunkHashes(entries: ReadonlyArray<{ cx: number; cz: number; hash: string }>): string {
  const hasher = new StateHasher();
  hasher.updateInt32(entries.length);
  for (const entry of entries) {
    hasher.updateInt32(entry.cx).updateInt32(entry.cz).updateString(entry.hash);
  }
  return hasher.digest();
}
