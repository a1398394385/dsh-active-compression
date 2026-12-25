// 矿脉与矿石分布：8 种矿石按高度/脉数/块数与深板岩变种生成。

import { WORLD_HEIGHT, WORLD_MIN_Y, blocks } from '@mc/core';
import { RandomSource } from '@mc/math';
import type { ChunkColumn } from '../chunk';

export interface OreDefinition {
  ore: string;
  block: string;
  deepslateBlock: string;
  veinsPerChunk: number;
  veinSize: number;
  minY: number;
  maxY: number;
}

export const ORES: readonly OreDefinition[] = [
  { ore: 'coal', block: 'coal_ore', deepslateBlock: 'deepslate_coal_ore', veinsPerChunk: 18, veinSize: 9, minY: 0, maxY: 128 },
  { ore: 'iron', block: 'iron_ore', deepslateBlock: 'deepslate_iron_ore', veinsPerChunk: 14, veinSize: 7, minY: -40, maxY: 70 },
  { ore: 'copper', block: 'copper_ore', deepslateBlock: 'deepslate_copper_ore', veinsPerChunk: 8, veinSize: 8, minY: -16, maxY: 100 },
  { ore: 'gold', block: 'gold_ore', deepslateBlock: 'deepslate_gold_ore', veinsPerChunk: 4, veinSize: 6, minY: -56, maxY: 32 },
  { ore: 'redstone', block: 'redstone_ore', deepslateBlock: 'deepslate_redstone_ore', veinsPerChunk: 7, veinSize: 7, minY: -60, maxY: -8 },
  { ore: 'lapis', block: 'lapis_ore', deepslateBlock: 'deepslate_lapis_ore', veinsPerChunk: 2, veinSize: 5, minY: -56, maxY: 40 },
  { ore: 'diamond', block: 'diamond_ore', deepslateBlock: 'deepslate_diamond_ore', veinsPerChunk: 2, veinSize: 5, minY: -62, maxY: -12 },
  { ore: 'emerald', block: 'emerald_ore', deepslateBlock: 'deepslate_emerald_ore', veinsPerChunk: 1, veinSize: 3, minY: -16, maxY: 120 },
];

export interface OreStats {
  placed: number;
  byType: Record<string, number>;
}

function mix(seed: number, salt: number): number {
  let h = (seed | 0) ^ Math.imul(salt, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function writeOreBlock(chunk: ChunkColumn, lx: number, y: number, lz: number, stateId: number): void {
  if (y < WORLD_MIN_Y || y >= WORLD_MIN_Y + WORLD_HEIGHT) return;
  const shifted = y - WORLD_MIN_Y;
  const sectionIndex = shifted >> 4;
  let section = chunk.sections[sectionIndex];
  if (!section) return;
  section.setLocal(lx, shifted & 15, lz, stateId);
}

export function generateOres(chunk: ChunkColumn, seed: number): OreStats {
  const stoneState = blocks.stateOf('stone');
  const deepslateState = blocks.stateOf('deepslate');
  const stats: OreStats = { placed: 0, byType: {} };
  const rng = RandomSource.fromSeed(mix(seed, mix(chunk.cx, chunk.cz) ^ 0x51f15e));
  for (const ore of ORES) {
    const normalState = blocks.stateOf(ore.block);
    const deepslateVariantState = blocks.stateOf(ore.deepslateBlock);
    let count = 0;
    for (let vein = 0; vein < ore.veinsPerChunk; vein++) {
      const centerX = rng.nextInt(16);
      const centerZ = rng.nextInt(16);
      const centerY = ore.minY + rng.nextInt(ore.maxY - ore.minY + 1);
      let cx = centerX;
      let cy = centerY;
      let cz = centerZ;
      for (let i = 0; i < ore.veinSize; i++) {
        const lx = cx;
        const lz = cz;
        if (cy >= ore.minY && cy <= ore.maxY && lx >= 0 && lx < 16 && lz >= 0 && lz < 16) {
          const shifted = cy - WORLD_MIN_Y;
          const section = chunk.sections[shifted >> 4];
          if (section) {
            const current = section.getLocal(lx, shifted & 15, lz);
            if (current === stoneState || current === deepslateState) {
              writeOreBlock(chunk, lx, cy, lz, cy < 0 ? deepslateVariantState : normalState);
              stats.placed++;
              count++;
            }
          }
        }
        cx += rng.nextInt(3) - 1;
        cy += rng.nextInt(3) - 1;
        if (cy < ore.minY) cy = ore.minY;
        if (cy > ore.maxY) cy = ore.maxY;
        cz += rng.nextInt(3) - 1;
      }
    }
    stats.byType[ore.ore] = (stats.byType[ore.ore] ?? 0) + count;
  }
  return stats;
}

function childFloor(value: number): number {
  return Math.floor(value);
}