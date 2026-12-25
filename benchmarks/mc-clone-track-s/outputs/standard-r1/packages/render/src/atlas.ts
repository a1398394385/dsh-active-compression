// 程序化纹理图集：所有瓦片 UV 必须半像素内缩（inset = 0.5px）以防相邻瓦片渗色；mipmap 边界由 padding 复制与 fx.ts 保持同口径。
import { blocks } from "@mc/core";

export const ATLAS_TILE_SIZE = 16;
export const ATLAS_TILE_PADDING = 2;
export const ATLAS_TILE_STRIDE = ATLAS_TILE_SIZE + ATLAS_TILE_PADDING * 2;
export const ATLAS_UV_INSET_PX = 0.5;

export interface AtlasAnimation {
  kind: "water" | "lava";
  frames: number;
  frameMs: number;
  baseTile: number;
  frameTiles: number[];
  column: number;
  startRow: number;
}

export interface AtlasMipLevel {
  width: number;
  height: number;
  pixels: Uint8Array;
}

export interface TextureAtlas {
  width: number;
  height: number;
  tileSize: number;
  tilePadding: number;
  tileStride: number;
  columns: number;
  rows: number;
  tiles: string[];
  tileIndex: Record<string, number>;
  tilePositions: Array<{ column: number; row: number }>;
  missing: string[];
  pixels: Uint8Array;
  mipmaps: AtlasMipLevel[];
  animations: Record<"water" | "lava", AtlasAnimation>;
}

function hashString(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h = Math.imul(h ^ value.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h;
}

function tileColorFast(nameHash: number, x: number, y: number, frame: number): [number, number, number] {
  const baseR = 56 + (nameHash & 0x6f);
  const baseG = 56 + ((nameHash >>> 8) & 0x6f);
  const baseB = 56 + ((nameHash >>> 16) & 0x6f);
  const checker = ((x + y + frame) & 1) === 0 ? 1 : 0;
  const wave = frame === 0 ? 0 : Math.round((Math.sin((x + frame * 3) * 0.8) + 1) * 16);
  return [
    Math.min(255, baseR + checker * 22 + wave),
    Math.min(255, baseG + checker * 14 + Math.round(wave * 0.5)),
    Math.min(255, baseB + checker * 28),
  ];
}

const CUTOUT_TILES = new Set([
  "sugar_cane",
  "dead_bush",
  "kelp",
  "seagrass",
  "grass",
  "fern",
  "dandelion",
  "poppy",
  "blue_orchid",
  "allium",
  "azure_bluet",
  "red_tulip",
  "orange_tulip",
  "white_tulip",
  "pink_tulip",
  "oxeye_daisy",
  "brown_mushroom",
  "red_mushroom",
  "torch",
  "rail",
]);

function tileAlpha(name: string, nameHash: number, tx: number, ty: number): number {
  if (name === "water") return 168;
  if (name === "lava") return 255;
  if (name === "glass" || name === "tinted_glass" || name === "ice") return 120;
  if (name.endsWith("_leaves")) {
    return (tx * 7 + ty * 13 + (nameHash & 15)) % 11 < 4 ? 0 : 255;
  }
  if (CUTOUT_TILES.has(name)) {
    const edge = Math.abs(tx - 7.5) + Math.abs(ty - 9) * 0.55;
    return edge < 6.5 ? 255 : 0;
  }
  return 255;
}

function writeTile(
  pixels: Uint8Array,
  atlasWidth: number,
  column: number,
  row: number,
  name: string,
  frame = 0,
): void {
  const nameHash = hashString(name);
  const x0 = column * ATLAS_TILE_STRIDE;
  const y0 = row * ATLAS_TILE_STRIDE;
  for (let py = 0; py < ATLAS_TILE_STRIDE; py++) {
    for (let px = 0; px < ATLAS_TILE_STRIDE; px++) {
      const tx = Math.max(0, Math.min(ATLAS_TILE_SIZE - 1, px - ATLAS_TILE_PADDING));
      const ty = Math.max(0, Math.min(ATLAS_TILE_SIZE - 1, py - ATLAS_TILE_PADDING));
      const [r, g, b] = tileColorFast(nameHash, tx, ty, frame);
      const offset = ((y0 + py) * atlasWidth + (x0 + px)) * 4;
      pixels[offset] = r;
      pixels[offset + 1] = g;
      pixels[offset + 2] = b;
      pixels[offset + 3] = tileAlpha(name, nameHash, tx, ty);
    }
  }
}

function downsample(pixels: Uint8Array, width: number, height: number): AtlasMipLevel | null {
  if (width <= 1 && height <= 1) return null;
  const nextWidth = Math.max(1, width >> 1);
  const nextHeight = Math.max(1, height >> 1);
  const next = new Uint8Array(nextWidth * nextHeight * 4);
  for (let y = 0; y < nextHeight; y++) {
    for (let x = 0; x < nextWidth; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const sx = Math.min(width - 1, x * 2 + dx);
          const sy = Math.min(height - 1, y * 2 + dy);
          const off = (sy * width + sx) * 4;
          r += pixels[off]!;
          g += pixels[off + 1]!;
          b += pixels[off + 2]!;
          a += pixels[off + 3]!;
          count++;
        }
      }
      const out = (y * nextWidth + x) * 4;
      next[out] = Math.round(r / count);
      next[out + 1] = Math.round(g / count);
      next[out + 2] = Math.round(b / count);
      next[out + 3] = Math.round(a / count);
    }
  }
  return { width: nextWidth, height: nextHeight, pixels: next };
}

export function collectBlockTextureNames(): string[] {
  const names = new Set<string>();
  const faces = ["up", "down", "north", "south", "east", "west"] as const;
  for (const state of blocks.states) {
    for (const face of faces) names.add(blocks.textureFor(state.id, face));
  }
  return [...names].sort();
}

export function generateAtlas(): TextureAtlas {
  const baseNames = collectBlockTextureNames();
  const missing = baseNames.filter((name) => name.length === 0);
  const baseColumns = 12;
  const baseCount = baseNames.length;
  const baseRows = Math.ceil(baseCount / baseColumns);
  const waterColumn = baseColumns;
  const lavaColumn = baseColumns + 1;
  const columns = baseColumns + 2;
  const rows = Math.max(baseRows, 32);
  const width = columns * ATLAS_TILE_STRIDE;
  const height = rows * ATLAS_TILE_STRIDE;
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const off = i * 4;
    pixels[off] = 18;
    pixels[off + 1] = 22;
    pixels[off + 2] = 28;
    pixels[off + 3] = 255;
  }
  const tiles: string[] = [];
  const tileIndex: Record<string, number> = {};
  const tilePositions: Array<{ column: number; row: number }> = [];
  for (let i = 0; i < baseCount; i++) {
    const name = baseNames[i]!;
    const column = i % baseColumns;
    const row = Math.floor(i / baseColumns);
    writeTile(pixels, width, column, row, name, 0);
    tileIndex[name] = tiles.length;
    tiles.push(name);
    tilePositions.push({ column, row });
  }
  const waterFrames: number[] = [];
  for (let f = 0; f < 32; f++) {
    const name = `water#${f}`;
    writeTile(pixels, width, waterColumn, f, "water", f);
    const index = tiles.length;
    tileIndex[name] = index;
    tiles.push(name);
    tilePositions.push({ column: waterColumn, row: f });
    if (f === 0) {
      tileIndex["water#base"] = index;
    }
    waterFrames.push(index);
  }
  const lavaFrames: number[] = [];
  for (let f = 0; f < 20; f++) {
    const name = `lava#${f}`;
    writeTile(pixels, width, lavaColumn, f, "lava", f);
    const index = tiles.length;
    tileIndex[name] = index;
    tiles.push(name);
    tilePositions.push({ column: lavaColumn, row: f });
    if (f === 0) tileIndex["lava#base"] = index;
    lavaFrames.push(index);
  }
  const mipmaps: AtlasMipLevel[] = [];
  let mip = downsample(pixels, width, height);
  while (mip) {
    mipmaps.push(mip);
    mip = downsample(mip.pixels, mip.width, mip.height);
  }
  return {
    width,
    height,
    tileSize: ATLAS_TILE_SIZE,
    tilePadding: ATLAS_TILE_PADDING,
    tileStride: ATLAS_TILE_STRIDE,
    columns,
    rows,
    tiles,
    tileIndex,
    tilePositions,
    missing,
    pixels,
    mipmaps,
    animations: {
      water: {
        kind: "water",
        frames: 32,
        frameMs: 100,
        baseTile: waterFrames[0]!,
        frameTiles: waterFrames,
        column: waterColumn,
        startRow: 0,
      },
      lava: {
        kind: "lava",
        frames: 20,
        frameMs: 150,
        baseTile: lavaFrames[0]!,
        frameTiles: lavaFrames,
        column: lavaColumn,
        startRow: 0,
      },
    },
  };
}

export interface UvRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export function uvRectForTile(
  atlas: TextureAtlas,
  name: string,
  insetPx = ATLAS_UV_INSET_PX,
): UvRect {
  const index = atlas.tileIndex[name];
  if (index === undefined) throw new Error(`atlas 缺少瓦片: ${name}`);
  const pos = atlas.tilePositions[index]!;
  const x0 = pos.column * atlas.tileStride + atlas.tilePadding;
  const y0 = pos.row * atlas.tileStride + atlas.tilePadding;
  return {
    u0: (x0 + insetPx) / atlas.width,
    v0: (y0 + insetPx) / atlas.height,
    u1: (x0 + atlas.tileSize - insetPx) / atlas.width,
    v1: (y0 + atlas.tileSize - insetPx) / atlas.height,
  };
}
