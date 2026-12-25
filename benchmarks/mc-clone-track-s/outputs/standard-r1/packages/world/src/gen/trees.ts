import { SEA_LEVEL, WORLD_MAX_Y, WORLD_MIN_Y } from "@mc/core";
import { Rng } from "@mc/math";
import { BIOME } from "./biomes";
import { surfaceBlockFor } from "./surface";

export const TREE_SPECIES = [
  "oak",
  "birch",
  "spruce",
  "jungle",
  "acacia",
  "dark_oak",
  "mangrove",
  "cherry",
] as const;

export type TreeSpecies = (typeof TREE_SPECIES)[number];

export interface TreeBlock {
  dx: number;
  dy: number;
  dz: number;
  block: string;
}

export interface TreeAnchor {
  species: TreeSpecies;
  x: number;
  y: number;
  z: number;
  blocks: TreeBlock[];
}

export const TREE_ATTEMPTS_PER_CHUNK = 8;

function logBlock(species: TreeSpecies): string {
  return `${species}_log`;
}

function leavesBlock(species: TreeSpecies): string {
  return `${species}_leaves`;
}

export function treeBlocks(species: TreeSpecies, rng: Rng): TreeBlock[] {
  const map = new Map<string, TreeBlock>();
  const key = (dx: number, dy: number, dz: number): string => `${dx},${dy},${dz}`;
  const log = (dx: number, dy: number, dz: number): void => {
    const k = key(dx, dy, dz);
    const existing = map.get(k);
    if (existing && !existing.block.endsWith("_leaves")) return;
    map.set(k, { dx, dy, dz, block: logBlock(species) });
  };
  const leaves = (dx: number, dy: number, dz: number): void => {
    const k = key(dx, dy, dz);
    if (map.has(k)) return;
    map.set(k, { dx, dy, dz, block: leavesBlock(species) });
  };
  const layer = (
    centerX: number,
    centerZ: number,
    dy: number,
    radius: number,
    square = true,
  ): void => {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (!square && Math.abs(dx) + Math.abs(dz) > radius) continue;
        if (radius >= 2 && Math.abs(dx) === radius && Math.abs(dz) === radius) continue;
        leaves(centerX + dx, dy, centerZ + dz);
      }
    }
  };

  switch (species) {
    case "oak": {
      const height = 4 + rng.nextInt(2);
      for (let y = 1; y <= height; y++) log(0, y, 0);
      layer(0, 0, height - 1, 2);
      layer(0, 0, height, 2);
      layer(0, 0, height + 1, 1);
      leaves(0, height + 2, 0);
      break;
    }
    case "birch": {
      const height = 5 + rng.nextInt(2);
      for (let y = 1; y <= height; y++) log(0, y, 0);
      layer(0, 0, height - 1, 1);
      layer(0, 0, height, 1);
      layer(0, 0, height + 1, 1);
      leaves(0, height + 2, 0);
      break;
    }
    case "spruce": {
      const height = 6 + rng.nextInt(3);
      for (let y = 1; y <= height; y++) log(0, y, 0);
      for (let y = 2; y <= height + 1; y++) {
        const radius = y >= height ? 0 : Math.max(0, Math.floor((height - y) / 2));
        layer(0, 0, y, Math.min(2, radius));
      }
      leaves(0, height + 2, 0);
      break;
    }
    case "jungle": {
      const height = 8 + rng.nextInt(5);
      for (let y = 1; y <= height; y++) log(0, y, 0);
      layer(0, 0, height - 2, 3);
      layer(0, 0, height - 1, 3);
      layer(0, 0, height, 2);
      layer(0, 0, height + 1, 1);
      log(1, height - 3, 0);
      break;
    }
    case "acacia": {
      const height = 3 + rng.nextInt(2);
      for (let y = 1; y <= height; y++) log(0, y, 0);
      log(1, height, 0);
      log(2, height + 1, 0);
      layer(2, 0, height + 2, 2, false);
      layer(2, 0, height + 1, 1, false);
      break;
    }
    case "dark_oak": {
      const height = 5 + rng.nextInt(2);
      for (let y = 1; y <= height; y++) {
        log(0, y, 0);
        log(1, y, 0);
        log(0, y, 1);
        log(1, y, 1);
      }
      layer(0, 0, height - 1, 3);
      layer(0, 0, height, 3);
      layer(1, 1, height + 1, 2);
      break;
    }
    case "mangrove": {
      const height = 4 + rng.nextInt(2);
      log(1, 1, 0);
      log(-1, 1, 0);
      log(0, 1, 1);
      log(0, 1, -1);
      for (let y = 2; y <= height + 1; y++) log(0, y, 0);
      layer(0, 0, height, 2);
      layer(0, 0, height + 1, 2);
      layer(0, 0, height + 2, 1);
      break;
    }
    case "cherry": {
      const height = 4 + rng.nextInt(3);
      for (let y = 1; y <= height; y++) log(0, y, 0);
      log(1, height, 0);
      log(-1, height, 0);
      layer(0, 0, height + 1, 3);
      layer(0, 0, height + 2, 2);
      layer(1, 0, height + 3, 1);
      break;
    }
  }
  return [...map.values()].sort((a, b) => a.dy - b.dy || a.dz - b.dz || a.dx - b.dx);
}

export function treeSpeciesForBiome(biome: number): TreeSpecies | null {
  switch (biome) {
    case BIOME.PLAINS:
      return "oak";
    case BIOME.FOREST:
      return "dark_oak";
    case BIOME.BIRCH_FOREST:
      return "birch";
    case BIOME.TAIGA:
    case BIOME.SNOWY_TAIGA:
      return "spruce";
    case BIOME.JUNGLE:
      return "jungle";
    case BIOME.SAVANNA:
      return "acacia";
    case BIOME.SWAMP:
      return "mangrove";
    case BIOME.CHERRY_GROVE:
      return "cherry";
    default:
      return null;
  }
}

export interface TreeAnchorContext {
  seed: number;
  biomeAtCell: (x: number, z: number) => number;
  topSolidAt: (x: number, z: number) => number;
}

export function treeAnchorsForChunk(
  ctx: TreeAnchorContext,
  cx: number,
  cz: number,
): TreeAnchor[] {
  const rng = new Rng(
    ((ctx.seed >>> 0) ^
      Math.imul(cx, 0x9e3779b1) ^
      Math.imul(cz, 0x85ebca6b)) >>>
      0,
  ).fork(0x7a11);
  const anchors: TreeAnchor[] = [];
  for (let i = 0; i < TREE_ATTEMPTS_PER_CHUNK; i++) {
    const lx = rng.nextInt(16);
    const lz = rng.nextInt(16);
    const wx = cx * 16 + lx;
    const wz = cz * 16 + lz;
    const biome = ctx.biomeAtCell(wx, wz);
    const species = treeSpeciesForBiome(biome);
    if (!species) continue;
    const top = ctx.topSolidAt(wx, wz);
    if (top < SEA_LEVEL || top > 120) continue;
    if (surfaceBlockFor(biome, top, 0, wx, wz) !== "grass_block") continue;
    const blocks = treeBlocks(species, rng);
    anchors.push({ species, x: wx, y: top, z: wz, blocks });
  }
  return anchors;
}

export function maxTreeHorizontalRadius(blocks: readonly TreeBlock[]): number {
  let max = 0;
  for (const b of blocks) {
    const r = Math.max(Math.abs(b.dx), Math.abs(b.dz));
    if (r > max) max = r;
  }
  return max;
}

export function treeBlocksWithinWorld(
  anchor: TreeAnchor,
): Array<{ x: number; y: number; z: number; block: string }> {
  const out: Array<{ x: number; y: number; z: number; block: string }> = [];
  for (const b of anchor.blocks) {
    const y = anchor.y + b.dy;
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) continue;
    out.push({ x: anchor.x + b.dx, y, z: anchor.z + b.dz, block: b.block });
  }
  return out;
}

