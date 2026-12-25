// 程序化纹理图集：16×16 瓦片、1px padding、mipmap、半像素 UV 内缩（与 fx.ts 同口径）与流体动画元数据。

import { blocks, type BlockFace } from '@mc/core';
import { UV_INSET_PIXELS, WATER_FRAME_MS, WATER_FRAMES, LAVA_FRAME_MS, LAVA_FRAMES } from './fx';

export const TILE_SIZE = 16;
export const TILE_PADDING = 1;
export const TILE_CELL_SIZE = TILE_SIZE + TILE_PADDING * 2;

export interface AtlasTileRect {
  name: string;
  index: number;
  col: number;
  row: number;
  x: number;
  y: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface FluidAnimation {
  frames: number;
  frameMs: number;
  tile: string;
}

export interface TextureAtlas {
  size: number;
  tileSize: number;
  padding: number;
  cols: number;
  rows: number;
  tileCount: number;
  mipmap: boolean;
  tileIndex: Record<string, number>;
  tiles: AtlasTileRect[];
  missing: string[];
  data: Uint8Array;
  animations: Record<string, FluidAnimation>;
}

export function collectBlockTextureNames(): string[] {
  const names = new Set<string>();
  const faces: BlockFace[] = ['up', 'down', 'north', 'south', 'east', 'west'];
  for (const definition of blocks.definitions) {
    for (const face of faces) names.add(definition.textures[face]);
  }
  return [...names].sort();
}

function hashName(name: string, x = 0, y = 0): number {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619) >>> 0;
  hash = Math.imul(hash ^ (x * 374761393 + y * 668265263), 1274126177) >>> 0;
  return (hash ^ (hash >>> 15)) >>> 0;
}

function baseColor(name: string): [number, number, number] {
  const has = (...parts: string[]): boolean => parts.some((part) => name.includes(part));
  if (has('water')) return [52, 112, 214];
  if (has('lava')) return [236, 96, 28];
  if (has('grass_block_top', 'grass')) return [96, 168, 78];
  if (has('grass_block_side')) return [128, 116, 75];
  if (has('leaves')) return [64, 140, 62];
  if (has('cherry')) return [228, 150, 188];
  if (has('log')) return [118, 88, 58];
  if (has('planks')) return [188, 152, 96];
  if (has('dirt', 'mud')) return [128, 92, 62];
  if (has('sandstone')) return [214, 198, 138];
  if (has('sand')) return [228, 214, 158];
  if (has('snow')) return [242, 246, 250];
  if (has('ice')) return [164, 206, 234];
  if (has('deepslate')) return [72, 72, 82];
  if (has('stone', 'cobblestone', 'andesite', 'diorite', 'granite', 'gravel', 'tuff', 'basalt')) return [132, 132, 136];
  if (has('glass')) return [190, 222, 236];
  if (has('coral')) return [232, 124, 150];
  if (has('prismarine', 'sea_lantern')) return [92, 188, 168];
  if (has('amethyst')) return [156, 104, 214];
  if (has('gold_block')) return [244, 206, 64];
  if (has('iron_block', 'iron_ore', 'raw_iron')) return [200, 176, 154];
  if (has('coal')) return [56, 56, 60];
  if (has('diamond')) return [110, 224, 228];
  if (has('emerald')) return [64, 196, 112];
  if (has('redstone')) return [196, 52, 52];
  if (has('lapis')) return [62, 88, 196];
  if (has('copper')) return [204, 122, 82];
  if (has('chest')) return [156, 110, 54];
  if (has('torch', 'glowstone', 'lava')) return [248, 196, 76];
  if (has('flower', 'poppy', 'dandelion')) return [214, 96, 108];
  if (has('cactus', 'sugar_cane', 'kelp', 'seagrass', 'bamboo')) return [72, 156, 96];
  if (has('pumpkin', 'hay', 'melon')) return [224, 168, 58];
  if (has('cobweb')) return [220, 224, 228];
  if (has('bedrock')) return [48, 48, 52];
  if (has('terracotta', 'bricks', 'quartz')) return [188, 164, 142];
  if (has('netherrack', 'soul_sand')) return [132, 72, 68];
  if (has('end_stone')) return [220, 220, 156];
  if (has('rail')) return [172, 140, 92];
  return [148, 156, 164];
}

function generateTile(name: string): Uint8Array {
  const tile = new Uint8Array(TILE_SIZE * TILE_SIZE * 4);
  const [br, bg, bb] = baseColor(name);
  const pattern = hashName(name) % 4;
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const noise = (hashName(name, x, y) % 31) - 15;
      let r = br + noise; let g = bg + noise; let b = bb + noise;
      if (pattern === 1 && (y % 4 === 0)) { r -= 18; g -= 18; b -= 18; }
      if (pattern === 2 && (x % 4 === 1)) { r += 14; g += 14; b += 14; }
      if (name.includes('ore') && hashName(name, x / 2 | 0, y / 2 | 0) % 11 === 0) { r = br + 70; g = bg + 70; b = bb + 70; }
      if (name.includes('leaves') && (hashName(name, x, y) % 7 === 0)) { r -= 34; g -= 20; b -= 34; }
      if (name === 'water' && (x + y) % 5 === 0) { r += 18; g += 24; b += 12; }
      if (name === 'lava' && (hashName(name, x >> 1, y >> 1) % 5 === 0)) { r += 16; g += 60; b += 18; }
      const index = (y * TILE_SIZE + x) * 4;
      tile[index] = Math.max(24, Math.min(255, r));
      tile[index + 1] = Math.max(24, Math.min(255, g));
      tile[index + 2] = Math.max(24, Math.min(255, b));
      tile[index + 3] = 255;
    }
  }
  return tile;
}

export function buildAtlas(): TextureAtlas {
  const names = collectBlockTextureNames();
  const side = Math.ceil(Math.sqrt(names.length));
  let size = 64;
  while (side * TILE_CELL_SIZE + TILE_PADDING * 2 > size && size < 2048) size *= 2;
  const cols = Math.floor((size - TILE_PADDING * 2) / TILE_CELL_SIZE);
  const rows = cols;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 16; data[i + 1] = 20; data[i + 2] = 26; data[i + 3] = 255; }
  const tiles: AtlasTileRect[] = [];
  const tileIndex: Record<string, number> = {};
  names.forEach((name, index) => {
    const col = index % cols; const row = Math.floor(index / cols);
    const originX = TILE_PADDING * 2 + col * TILE_CELL_SIZE;
    const originY = TILE_PADDING * 2 + row * TILE_CELL_SIZE;
    const tile = generateTile(name);
    for (let y = -TILE_PADDING; y < TILE_SIZE + TILE_PADDING; y++) {
      for (let x = -TILE_PADDING; x < TILE_SIZE + TILE_PADDING; x++) {
        const sx = Math.max(0, Math.min(TILE_SIZE - 1, x));
        const sy = Math.max(0, Math.min(TILE_SIZE - 1, y));
        const source = (sy * TILE_SIZE + sx) * 4;
        const target = ((originY + y) * size + (originX + x)) * 4;
        data[target] = tile[source]!; data[target + 1] = tile[source + 1]!; data[target + 2] = tile[source + 2]!; data[target + 3] = 255;
      }
    }
    const u0 = originX / size; const v0 = originY / size;
    const u1 = (originX + TILE_SIZE) / size; const v1 = (originY + TILE_SIZE) / size;
    tiles.push({ name, index, col, row, x: originX, y: originY, u0, v0, u1, v1 });
    tileIndex[name] = index;
  });
  const blockTextureNames = collectBlockTextureNames();
  const missing = blockTextureNames.filter((name) => tileIndex[name] === undefined);
  return {
    size, tileSize: TILE_SIZE, padding: TILE_PADDING, cols, rows, tileCount: names.length, mipmap: true,
    tileIndex, tiles, missing, data,
    animations: {
      water: { frames: WATER_FRAMES, frameMs: WATER_FRAME_MS, tile: 'water' },
      lava: { frames: LAVA_FRAMES, frameMs: LAVA_FRAME_MS, tile: 'lava' },
    },
  };
}

let cachedAtlas: TextureAtlas | null = null;

export function getDefaultAtlas(): TextureAtlas {
  if (!cachedAtlas) cachedAtlas = buildAtlas();
  return cachedAtlas;
}

export function resetDefaultAtlasCache(): void { cachedAtlas = null; }

export function tileUvRect(atlas: TextureAtlas, name: string): { u0: number; v0: number; u1: number; v1: number } {
  const index = atlas.tileIndex[name];
  if (index === undefined) throw new Error(`图集中缺少纹理: ${name}`);
  const tile = atlas.tiles[index]!;
  const inset = UV_INSET_PIXELS / atlas.size;
  return { u0: tile.u0 + inset, v0: tile.v0 + inset, u1: tile.u1 - inset, v1: tile.v1 - inset };
}