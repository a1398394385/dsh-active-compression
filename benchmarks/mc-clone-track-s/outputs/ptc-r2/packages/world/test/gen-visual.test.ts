import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { BIOMES, WorldGenerator } from '@mc/world';
import { WORLD_MIN_Y, blocks } from '@mc/core';
import { floorDiv, floorMod } from '@mc/math';

const COLORS: Record<string, [number, number, number]> = {
  air: [140, 190, 235], water: [48, 96, 190], grass_block: [92, 160, 72], dirt: [134, 96, 67],
  stone: [128, 128, 128], deepslate: [74, 74, 80], sand: [222, 210, 160], sandstone: [210, 196, 140],
  gravel: [140, 136, 130], snow_block: [245, 248, 250], clay: [158, 164, 176], mycelium: [130, 112, 130],
  granite: [160, 120, 110], diorite: [190, 190, 190], andesite: [140, 140, 145],
};

const BIOME_COLORS: Array<[number, number, number]> = [
  [40, 80, 180], [20, 40, 120], [230, 220, 160], [120, 190, 90], [68, 140, 60], [150, 200, 150],
  [70, 120, 100], [220, 235, 245], [235, 210, 120], [190, 190, 100], [40, 150, 50], [80, 120, 80],
  [150, 150, 150], [240, 170, 200], [100, 150, 220],
];

describe('world/gen visual evidence', () => {
  it('生成地形剖面图与群系分布图（1280×720）', () => {
    const generator = new WorldGenerator(20261225);
    const chunks = new Map<number, ReturnType<WorldGenerator['generateChunk']>>();
    for (let cx = 0; cx < 16; cx++) chunks.set(cx, generator.generateChunk(cx, 0));
    const profile = new PNG({ width: 1280, height: 720 });
    const topY = 150;
    const bottomY = WORLD_MIN_Y;
    const span = topY - bottomY;
    for (let py = 0; py < 720; py++) {
      const worldY = topY - Math.floor((py / 720) * span);
      for (let px = 0; px < 1280; px++) {
        const worldX = Math.floor((px / 1280) * 256);
        const chunk = chunks.get(floorDiv(worldX, 16));
        const stateId = chunk ? chunk.getBlockState(floorMod(worldX, 16), worldY, 0) : 0;
        const name = blocks.state(stateId).block.name;
        const color = COLORS[name] ?? [200, 60, 200];
        const index = (py * 1280 + px) * 4;
        profile.data[index] = color[0];
        profile.data[index + 1] = color[1];
        profile.data[index + 2] = color[2];
        profile.data[index + 3] = 255;
      }
    }
    const map = new PNG({ width: 1280, height: 720 });
    const seenBiomes = new Set<number>();
    for (let py = 0; py < 720; py++) {
      const worldZ = -1024 + Math.floor((py / 720) * 2048);
      for (let px = 0; px < 1280; px++) {
        const worldX = -1024 + Math.floor((px / 1280) * 2048);
        const biomeId = generator.biomeAt(worldX, worldZ);
        seenBiomes.add(biomeId);
        const color = BIOME_COLORS[biomeId] ?? [255, 0, 255];
        const index = (py * 1280 + px) * 4;
        map.data[index] = color[0];
        map.data[index + 1] = color[1];
        map.data[index + 2] = color[2];
        map.data[index + 3] = 255;
      }
    }
    expect(seenBiomes.size).toBeGreaterThanOrEqual(3);
    expect(BIOMES.length).toBe(15);
    const outDir = process.env.P2_EVIDENCE_DIR;
    if (outDir) {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'p2-002-profile.png'), PNG.sync.write(profile));
      writeFileSync(join(outDir, 'p2-003-biome-map.png'), PNG.sync.write(map));
    }
    console.log(JSON.stringify({ profile: "1280x720", biomeMap: "1280x720", seenBiomes: [...seenBiomes].sort() }));
  }, 30000);

  it('生成峡谷/洞穴/岩浆湖剖面基线图（1280×720）', () => {
    const generator = new WorldGenerator(20261225);
    const chunks = new Map<number, ReturnType<WorldGenerator['generateChunk']>>();
    for (let cx = 0; cx < 16; cx++) chunks.set(cx, generator.generateChunk(cx, 0));
    const png = new PNG({ width: 1280, height: 720 });
    const topY = 150;
    const bottomY = WORLD_MIN_Y;
    const span = topY - bottomY;
    for (let py = 0; py < 720; py++) {
      const worldY = topY - Math.floor((py / 720) * span);
      for (let px = 0; px < 1280; px++) {
        const worldX = Math.floor((px / 1280) * 256);
        const chunk = chunks.get(floorDiv(worldX, 16));
        const stateId = chunk ? chunk.getBlockState(floorMod(worldX, 16), worldY, 0) : 0;
        const name = blocks.state(stateId).block.name;
        let color = COLORS[name] ?? [200, 60, 200];
        if (name === 'lava') color = [235, 90, 30];
        if (name === 'water') color = [48, 96, 200];
        const index = (py * 1280 + px) * 4;
        png.data[index] = color[0];
        png.data[index + 1] = color[1];
        png.data[index + 2] = color[2];
        png.data[index + 3] = 255;
      }
    }
    const outDir = process.env.P2_BASELINE_DIR;
    if (outDir) {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'canyon.png'), PNG.sync.write(png));
    }
    console.log(JSON.stringify({ canyonBaseline: '1280x720' }));
  }, 30000);
});
