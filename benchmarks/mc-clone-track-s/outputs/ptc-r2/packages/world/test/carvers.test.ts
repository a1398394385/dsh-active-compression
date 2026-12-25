import { describe, expect, it } from 'vitest';
import { AQUIFER_LEVEL, LAVA_LEVEL, SEA_LEVEL, WORLD_MIN_Y, blocks } from '@mc/core';
import { CanyonSystem, WorldGenerator } from '@mc/world';

describe('world/carvers', () => {
  it('地下水不悬空（4×4 区块全量扫描违规 0）', () => {
    const generator = new WorldGenerator(20261225);
    let checked = 0; let aquiferChecked = 0; let violations = 0;
    for (let cz = 0; cz < 4; cz++) {
      for (let cx = 0; cx < 4; cx++) {
        const chunk = generator.generateChunk(cx, cz);
        for (let lz = 0; lz < 16; lz++) {
          for (let lx = 0; lx < 16; lx++) {
            for (let y = WORLD_MIN_Y + 1; y <= SEA_LEVEL; y++) {
              const stateId = chunk.getBlockState(lx, y, lz);
              if (blocks.state(stateId).block.name !== 'water') continue;
              checked++;
              if (y <= AQUIFER_LEVEL) aquiferChecked++;
              if (chunk.getBlockState(lx, y - 1, lz) === 0) violations++;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(aquiferChecked).toBeGreaterThan(0);
    expect(violations).toBe(0);
  }, 30000);

  it('峡谷强噪声列垂直空腔 ≥18 格且 cuts/columns > 0.5', () => {
    const generator = new WorldGenerator(20261225);
    const canyons = new CanyonSystem(20261225);
    let columns = 0; let strong = 0; let cuts = 0; let depthMismatch = 0; let maxDepth = 0;
    for (let cz = 0; cz < 4; cz++) {
      for (let cx = 0; cx < 4; cx++) {
        const chunk = generator.generateChunk(cx, cz);
        for (let lz = 0; lz < 16; lz++) {
          for (let lx = 0; lx < 16; lx++) {
            const wx = cx * 16 + lx;
            const wz = cz * 16 + lz;
            columns++;
            const c = canyons.canyonAt(wx, wz);
            if (c <= 0.9) continue;
            strong++;
            const expectedDepth = 8 + (c - 0.9) * 320;
            const actualDepth = canyons.canyonDepthAt(wx, wz);
            if (Math.abs(actualDepth - expectedDepth) > 1e-9) depthMismatch++;
            if (actualDepth > maxDepth) maxDepth = actualDepth;
            const h = generator.columnHeight(wx, wz);
            let air = 0;
            for (let y = WORLD_MIN_Y + 1; y <= h; y++) if (chunk.getBlockState(lx, y, lz) === 0) air++;
            if (air >= 18) cuts++;
          }
        }
      }
    }
    expect(strong).toBeGreaterThan(0);
    expect(strong / columns).toBeGreaterThan(0.01);
    expect(strong / columns).toBeLessThan(0.08);
    expect(cuts / strong).toBeGreaterThan(0.5);
    expect(depthMismatch).toBe(0);
    expect(maxDepth).toBeGreaterThan(30);
    expect(maxDepth).toBeLessThanOrEqual(40);
  }, 30000);

  it('岩浆湖：y<-48 空腔填岩浆且深处出现岩浆 ≥1、无悬空空气', () => {
    const generator = new WorldGenerator(20261225);
    let lavaCount = 0; let airBelow = 0;
    for (let cz = 0; cz < 2; cz++) {
      for (let cx = 0; cx < 2; cx++) {
        const chunk = generator.generateChunk(cx, cz);
        for (let lz = 0; lz < 16; lz++) {
          for (let lx = 0; lx < 16; lx++) {
            for (let y = WORLD_MIN_Y + 1; y < LAVA_LEVEL; y++) {
              const stateId = chunk.getBlockState(lx, y, lz);
              if (stateId === 0) airBelow++;
              if (blocks.state(stateId).block.name === 'lava') lavaCount++;
            }
          }
        }
      }
    }
    expect(lavaCount).toBeGreaterThan(0);
    expect(airBelow).toBe(0);
  }, 30000);

  it('同种子雕刻结果确定（两次全等）', () => {
    const a = new WorldGenerator(20261225);
    const b = new WorldGenerator(20261225);
    for (let cz = 0; cz < 2; cz++) {
      for (let cx = 0; cx < 2; cx++) {
        const ca = a.generateChunk(cx, cz);
        const cb = b.generateChunk(cx, cz);
        expect(cb.hash()).toBe(ca.hash());
      }
    }
  }, 30000);
});
