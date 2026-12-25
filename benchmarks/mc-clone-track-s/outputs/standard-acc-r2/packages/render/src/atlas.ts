// 图集与 fx 流体动画共用半像素 UV 内缩约定，避免相邻瓦片采样渗色。
import { BLOCKS, type BlockFace } from '@mc/core';

export const ATLAS_TILE_SIZE = 16;
export const ATLAS_UV_INSET_PX = 0.5;

const FACES: readonly BlockFace[] = ['up', 'down', 'north', 'south', 'east', 'west'];

export interface AtlasTile {
  readonly index: number;
  readonly name: string;
  readonly tileX: number;
  readonly tileY: number;
  readonly x: number;
  readonly y: number;
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

export interface TextureAtlas {
  readonly width: number;
  readonly height: number;
  readonly tileSize: number;
  readonly cols: number;
  readonly rows: number;
  readonly paddingPx: number;
  readonly mipmapLevels: number;
  readonly pixelData: Uint8Array;
  readonly tiles: readonly AtlasTile[];
  readonly textureNames: readonly string[];
  readonly tileIndex: Readonly<Record<string, AtlasTile>>;
  readonly missing: readonly string[];
  readonly fluidAnimations: {
    readonly water: { readonly frames: number; readonly frameTime: number };
    readonly lava: { readonly frames: number; readonly frameTime: number };
  };
}

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pseudo(seed: number, x: number, y: number): number {
  let h = seed ^ Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263);
  h = Math.imul(h ^ (h >>> 15), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function baseColor(name: string): [number, number, number] {
  const n = name.toLowerCase();
  if (n.includes('water')) return [54, 110, 214];
  if (n.includes('lava')) return [232, 92, 28];
  if (n.includes('grass')) return [94, 159, 53];
  if (n.includes('leaves') || n.includes('fern') || n.includes('seagrass') || n.includes('kelp')) return [62, 132, 48];
  if (n.includes('sand')) return [219, 207, 163];
  if (n.includes('gravel') || n.includes('clay')) return [142, 138, 134];
  if (n.includes('snow') || n.includes('ice') || n.includes('calcite')) return [235, 242, 248];
  if (n.includes('dirt') || n.includes('mycelium')) return [123, 86, 57];
  if (n.includes('deepslate') || n.includes('basalt')) return [72, 72, 78];
  if (n.includes('log') || n.includes('planks') || n.includes('chest') || n.includes('bookshelf')) return [156, 117, 70];
  if (n.includes('ore') || n.includes('amethyst') || n.includes('coral')) return [143, 112, 178];
  if (n.includes('bedrock') || n.includes('obsidian') || n.includes('coal')) return [42, 42, 48];
  if (n.includes('lamp') || n.includes('glowstone') || n.includes('torch') || n.includes('magma')) return [244, 198, 92];
  if (n.includes('prismarine')) return [82, 168, 158];
  if (n.includes('cactus') || n.includes('pumpkin') || n.includes('sugar_cane')) return [93, 148, 62];
  if (n.includes('redstone') || n.includes('brick') || n.includes('terracotta')) return [170, 86, 72];
  if (n.includes('poppy') || n.includes('cherry')) return [196, 92, 116];
  if (n.includes('dandelion') || n.includes('gold')) return [222, 186, 63];
  if (n.includes('lapis')) return [52, 80, 182];
  if (n.includes('diamond')) return [106, 212, 214];
  if (n.includes('emerald')) return [76, 188, 92];
  if (n.includes('iron')) return [198, 188, 176];
  if (n.includes('copper')) return [190, 118, 78];
  if (n.includes('glass')) return [180, 218, 230];
  if (n.includes('wool')) {
    const colors: Record<string, [number, number, number]> = {
      white: [234, 236, 236], orange: [240, 118, 19], magenta: [189, 68, 179],
      light_blue: [58, 175, 217], yellow: [248, 198, 39], lime: [112, 185, 26],
      pink: [237, 141, 172], gray: [62, 68, 71], light_gray: [142, 142, 134],
      cyan: [21, 137, 145], purple: [121, 42, 172], blue: [53, 57, 157],
      brown: [114, 71, 40], green: [84, 109, 27], red: [161, 39, 34], black: [25, 25, 30],
    };
    for (const [key, value] of Object.entries(colors)) if (n.includes(key)) return value;
  }
  if (n.includes('stone') || n.includes('cobble')) return [126, 126, 126];
  if (n.includes('sandstone')) return [216, 203, 155];
  const h = hashString(name);
  return [70 + (h & 127), 70 + ((h >> 8) & 127), 70 + ((h >> 16) & 127)];
}

function createTilePixels(name: string, tileIndex: number): Uint8Array {
  const pixels = new Uint8Array(ATLAS_TILE_SIZE * ATLAS_TILE_SIZE * 4);
  const [br, bg, bb] = baseColor(name);
  const seed = hashString(name);
  const n = name.toLowerCase();
  const fluid = n.includes('water') || n.includes('lava');
  for (let y = 0; y < ATLAS_TILE_SIZE; y++) {
    for (let x = 0; x < ATLAS_TILE_SIZE; x++) {
      const idx = (y * ATLAS_TILE_SIZE + x) * 4;
      let r = br;
      let g = bg;
      let b = bb;
      const noise = pseudo(seed + tileIndex, x, y);
      const delta = Math.floor((noise - 0.5) * 34);
      r += delta;
      g += delta;
      b += delta;
      if (fluid) {
        const wave = Math.sin((x + tileIndex * 3) * 0.8 + y * 0.45) * 18;
        r += wave * 0.3;
        g += wave * 0.5;
        b += wave;
      } else if (n.includes('ore')) {
        if (pseudo(seed ^ 0x9e37, x * 3, y * 3) > 0.72) {
          r = 228;
          g = 220;
          b = 198;
        }
      } else if (n.includes('planks') || n.includes('log') || n.includes('chest')) {
        const stripe = (y + (n.includes('log') ? 0 : 0)) % 4;
        const grain = x % 5 === 0 ? -16 : 0;
        r += grain + stripe;
        g += grain + stripe;
        b += grain + stripe;
      } else if (n.includes('leaves') || n.includes('grass') || n.includes('fern')) {
        if (pseudo(seed ^ 0x51ed, x, y) > 0.78) {
          r -= 24;
          g -= 18;
          b -= 12;
        }
      }
      pixels[idx] = Math.max(0, Math.min(255, Math.round(r)));
      pixels[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      pixels[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      pixels[idx + 3] = 255;
    }
  }
  return pixels;
}

export function blockTextureNames(): string[] {
  const names = new Set<string>();
  for (const block of BLOCKS) {
    for (const state of block.states) {
      for (const face of FACES) names.add(block.textureFor(state.properties, face));
    }
  }
  names.add('water');
  names.add('lava');
  return [...names].sort();
}

export function generateAtlas(): TextureAtlas {
  const textureNames = blockTextureNames();
  const tileCount = textureNames.length;
  const cols = 16;
  const rows = Math.ceil(tileCount / cols);
  const tileSize = ATLAS_TILE_SIZE;
  const width = cols * tileSize;
  const height = rows * tileSize;
  if (width > 2048 || height > 2048) {
    throw new RangeError(`纹理图集超限: ${width}×${height}`);
  }
  const pixelData = new Uint8Array(width * height * 4);
  const tiles: AtlasTile[] = [];
  const tileIndex: Record<string, AtlasTile> = {};
  for (let index = 0; index < tileCount; index++) {
    const name = textureNames[index]!;
    const tileX = index % cols;
    const tileY = Math.floor(index / cols);
    const x = tileX * tileSize;
    const y = tileY * tileSize;
    const pixels = createTilePixels(name, index);
    for (let py = 0; py < tileSize; py++) {
      for (let px = 0; px < tileSize; px++) {
        const src = (py * tileSize + px) * 4;
        const dst = ((y + py) * width + (x + px)) * 4;
        pixelData[dst] = pixels[src]!;
        pixelData[dst + 1] = pixels[src + 1]!;
        pixelData[dst + 2] = pixels[src + 2]!;
        pixelData[dst + 3] = pixels[src + 3]!;
      }
    }
    const u0 = (x + ATLAS_UV_INSET_PX) / width;
    const v0 = (y + ATLAS_UV_INSET_PX) / height;
    const u1 = (x + tileSize - ATLAS_UV_INSET_PX) / width;
    const v1 = (y + tileSize - ATLAS_UV_INSET_PX) / height;
    const tile: AtlasTile = { index, name, tileX, tileY, x, y, u0, v0, u1, v1 };
    tiles.push(tile);
    tileIndex[name] = tile;
  }
  const missing = textureNames.filter((name) => !tileIndex[name]);
  return {
    width,
    height,
    tileSize,
    cols,
    rows,
    paddingPx: 0,
    mipmapLevels: 1,
    pixelData,
    tiles,
    textureNames,
    tileIndex,
    missing,
    fluidAnimations: {
      water: { frames: 32, frameTime: 0.1 },
      lava: { frames: 20, frameTime: 0.15 },
    },
  };
}

let defaultAtlas: TextureAtlas | null = null;

export function getDefaultAtlas(): TextureAtlas {
  if (!defaultAtlas) defaultAtlas = generateAtlas();
  return defaultAtlas;
}
