import {
  blockOf,
  blocks,
  CHUNK_SIZE,
  REGION_SIZE,
  SEA_LEVEL,
  WORLD_MAX_Y,
  WORLD_MIN_Y,
} from "@mc/core";
import { Rng, floorDiv, floorMod } from "@mc/math";
import { BIOME, BIOMES, type BiomeSource } from "./biomes";
import type { ChunkColumn } from "../chunk";

export interface StructurePiece {
  id: string;
  type: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
}

export interface StructureStart {
  type: string;
  seed: number;
  regionX: number;
  regionZ: number;
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  pieces: StructurePiece[];
  variant?: string;
}

export interface StructureBlock {
  x: number;
  y: number;
  z: number;
  block: string;
}

export type TerrainHeight = (x: number, z: number) => number;

export interface StructureProvider {
  readonly type: string;
  isAllowedInBiome(biome: number): boolean;
  starts(
    seed: number,
    regionX: number,
    regionZ: number,
    terrainHeight?: TerrainHeight,
  ): StructureStart[];
  buildBlocks(start: StructureStart, terrainHeight?: TerrainHeight): StructureBlock[];
}

const flatTerrain: TerrainHeight = () => SEA_LEVEL + 4;

function mixInt(seed: number, a: number, b: number, c: number): number {
  let h = (seed >>> 0) ^ Math.imul(a | 0, 0x9e3779b1);
  h = Math.imul(h ^ (b | 0), 0x85ebca6b);
  h = Math.imul(h ^ (c | 0), 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function keyOf(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

interface BlockMap {
  map: Map<string, StructureBlock>;
}

function newMap(): BlockMap {
  return { map: new Map() };
}

function setBlock(map: BlockMap, x: number, y: number, z: number, block: string): void {
  if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) return;
  map.map.set(keyOf(x, y, z), {
    x: Math.floor(x),
    y: Math.floor(y),
    z: Math.floor(z),
    block,
  });
}

function fillBox(
  map: BlockMap,
  x0: number,
  y0: number,
  z0: number,
  width: number,
  height: number,
  depth: number,
  block: string,
): void {
  for (let dy = 0; dy < height; dy++) {
    for (let dz = 0; dz < depth; dz++) {
      for (let dx = 0; dx < width; dx++) {
        setBlock(map, x0 + dx, y0 + dy, z0 + dz, block);
      }
    }
  }
}

function hollowBox(
  map: BlockMap,
  x0: number,
  y0: number,
  z0: number,
  width: number,
  height: number,
  depth: number,
  wall: string,
  airBlock = "air",
): void {
  for (let dy = 0; dy < height; dy++) {
    for (let dz = 0; dz < depth; dz++) {
      for (let dx = 0; dx < width; dx++) {
        const edge =
          dx === 0 || dx === width - 1 || dz === 0 || dz === depth - 1 || dy === 0 || dy === height - 1;
        setBlock(map, x0 + dx, y0 + dy, z0 + dz, edge ? wall : airBlock);
      }
    }
  }
}

export function finalizeStructureBlocks(
  map: BlockMap,
  terrainHeight: TerrainHeight,
  supportBlock: string,
): StructureBlock[] {
  const columns = new Map<string, number>();
  for (const block of map.map.values()) {
    if (block.block === "air") continue;
    const key = `${block.x},${block.z}`;
    const existing = columns.get(key);
    if (existing === undefined || block.y < existing) columns.set(key, block.y);
  }
  for (const [key, minY] of columns) {
    const [xs, zs] = key.split(",").map(Number) as [number, number];
    const ground = terrainHeight(xs, zs);
    for (let y = ground + 1; y < minY; y++) {
      const k = keyOf(xs, y, zs);
      if (!map.map.has(k)) {
        map.map.set(k, { x: xs, y, z: zs, block: supportBlock });
      }
    }
  }
  return [...map.map.values()].sort(
    (a, b) => a.x - b.x || a.z - b.z || a.y - b.y,
  );
}

export function countSupportMissing(
  blocksList: readonly StructureBlock[],
  terrainHeight: TerrainHeight,
): number {
  const cols = new Map<string, number>();
  for (const block of blocksList) {
    if (block.block === "air") continue;
    const key = `${block.x},${block.z}`;
    const existing = cols.get(key);
    if (existing === undefined || block.y < existing) cols.set(key, block.y);
  }
  let missing = 0;
  for (const [key, minY] of cols) {
    const [xs, zs] = key.split(",").map(Number) as [number, number];
    if (terrainHeight(xs, zs) < minY - 1) missing++;
  }
  return missing;
}

function chunkCenterStart(
  type: string,
  seed: number,
  regionX: number,
  regionZ: number,
  terrainHeight: TerrainHeight,
  localXOffset = 8,
  localZOffset = 8,
): StructureStart {
  const slot = structureSlot(type, seed, regionX, regionZ);
  const localCx = 1 + 2 * (slot % 4);
  const localCz = 1 + 2 * (Math.floor(slot / 4) % 4);
  const chunkX = regionX * REGION_SIZE + localCx;
  const chunkZ = regionZ * REGION_SIZE + localCz;
  const anchorX = chunkX * CHUNK_SIZE + localXOffset;
  const anchorZ = chunkZ * CHUNK_SIZE + localZOffset;
  const anchorY = Math.floor(terrainHeight(anchorX, anchorZ));
  return { type, seed, regionX, regionZ, anchorX, anchorY, anchorZ, pieces: [] };
}

const TYPE_SLOTS: Record<string, number> = {
  watchtower: 0,
  mineshaft: 1,
  stronghold: 2,
  desert_temple: 3,
  jungle_temple: 4,
  monument: 5,
  shipwreck: 6,
  ocean_ruins: 7,
  buried_treasure: 8,
  fossil: 9,
  amethyst_geode: 10,
  village: 11,
};

function structureSlot(type: string, seed: number, regionX: number, regionZ: number): number {
  const base = TYPE_SLOTS[type];
  if (base === undefined) throw new Error(`未知结构类型槽位: ${type}`);
  const rotation = mixInt(seed, regionX, regionZ, 0x77) % 16;
  return (base + rotation) % 16;
}

function watchtowerPieces(start: StructureStart): StructurePiece[] {
  const baseY = start.anchorY + 1;
  return [
    {
      id: "tower_main",
      type: "tower_main",
      x: start.anchorX - 2,
      y: baseY,
      z: start.anchorZ - 2,
      width: 5,
      height: 10,
      depth: 5,
    },
    {
      id: "tower_east",
      type: "wing",
      x: start.anchorX + 4,
      y: baseY,
      z: start.anchorZ - 1,
      width: 3,
      height: 4,
      depth: 3,
    },
    {
      id: "tower_west",
      type: "wing",
      x: start.anchorX - 6,
      y: baseY,
      z: start.anchorZ - 1,
      width: 3,
      height: 4,
      depth: 3,
    },
    {
      id: "tower_north",
      type: "gate",
      x: start.anchorX - 1,
      y: baseY,
      z: start.anchorZ + 3,
      width: 3,
      height: 3,
      depth: 3,
    },
    {
      id: "tower_south",
      type: "gate",
      x: start.anchorX - 1,
      y: baseY,
      z: start.anchorZ - 5,
      width: 3,
      height: 3,
      depth: 3,
    },
  ];
}

export function piecesOverlap(a: StructurePiece, b: StructurePiece): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y ||
    a.z + a.depth <= b.z ||
    b.z + b.depth <= a.z
  );
}

function buildWatchtower(start: StructureStart, terrainHeight: TerrainHeight): StructureBlock[] {
  const map = newMap();
  for (const piece of start.pieces) {
    if (piece.type === "tower_main") {
      hollowBox(map, piece.x, piece.y, piece.z, 5, 10, 5, "cobblestone", "air");
      for (let y = 1; y < 9; y += 3) {
        setBlock(map, piece.x, piece.y + y, piece.z, "cobblestone");
        setBlock(map, piece.x + 4, piece.y + y, piece.z, "cobblestone");
        setBlock(map, piece.x, piece.y + y, piece.z + 4, "cobblestone");
        setBlock(map, piece.x + 4, piece.y + y, piece.z + 4, "cobblestone");
      }
      setBlock(map, piece.x + 4, piece.y + 4, piece.z + 2, "glass");
      setBlock(map, piece.x, piece.y + 4, piece.z + 2, "glass");
      setBlock(map, piece.x + 2, piece.y + 1, piece.z + 2, "torch");
      setBlock(map, piece.x + 2, piece.y + 10, piece.z + 2, "cobblestone");
    } else if (piece.type === "wing") {
      hollowBox(map, piece.x, piece.y, piece.z, 3, 4, 3, "oak_planks", "air");
      setBlock(map, piece.x + 1, piece.y + 1, piece.z + 1, "torch");
      setBlock(map, piece.x + 1, piece.y + 2, piece.z + 1, "glass");
    } else {
      hollowBox(map, piece.x, piece.y, piece.z, 3, 3, 3, "stone_bricks", "air");
      setBlock(map, piece.x + 1, piece.y + 1, piece.z + 1, "torch");
    }
  }
  return finalizeStructureBlocks(map, terrainHeight, "cobblestone");
}

function buildingBox(
  start: StructureStart,
  map: BlockMap,
  options: {
    width: number;
    height: number;
    depth: number;
    wall: string;
    floor: string;
    roof: string;
    accent: string;
    air?: boolean;
  },
): void {
  const x0 = start.anchorX - Math.floor(options.width / 2);
  const y0 = start.anchorY + 1;
  const z0 = start.anchorZ - Math.floor(options.depth / 2);
  hollowBox(map, x0, y0, z0, options.width, options.height, options.depth, options.wall, "air");
  for (let dx = 0; dx < options.width; dx++) {
    for (let dz = 0; dz < options.depth; dz++) {
      setBlock(map, x0 + dx, y0, z0 + dz, options.floor);
      setBlock(map, x0 + dx, y0 + options.height - 1, z0 + dz, options.roof);
    }
  }
  setBlock(map, x0, y0 + 1, z0, options.accent);
  setBlock(map, x0 + options.width - 1, y0 + 1, z0, options.accent);
  setBlock(map, x0, y0 + 1, z0 + options.depth - 1, options.accent);
  setBlock(map, x0 + options.width - 1, y0 + 1, z0 + options.depth - 1, options.accent);
}

function buildMineshaft(start: StructureStart, terrainHeight: TerrainHeight): StructureBlock[] {
  const map = newMap();
  const baseY = Math.max(WORLD_MIN_Y + 8, start.anchorY - 12);
  for (let dx = 0; dx < 12; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      setBlock(map, start.anchorX + dx, baseY, start.anchorZ + dz, "oak_planks");
      setBlock(map, start.anchorX + dx, baseY + 3, start.anchorZ + dz, "oak_planks");
      for (let dy = 1; dy <= 2; dy++) {
        setBlock(map, start.anchorX + dx, baseY + dy, start.anchorZ + dz, "air");
      }
    }
    if (dx % 4 === 0) {
      setBlock(map, start.anchorX + dx, baseY + 1, start.anchorZ - 1, "cobblestone");
      setBlock(map, start.anchorX + dx, baseY + 2, start.anchorZ - 1, "cobblestone");
      setBlock(map, start.anchorX + dx, baseY + 1, start.anchorZ + 1, "cobblestone");
      setBlock(map, start.anchorX + dx, baseY + 2, start.anchorZ + 1, "cobblestone");
    }
    if (dx % 4 === 2) {
      setBlock(map, start.anchorX + dx, baseY + 2, start.anchorZ, "torch");
    }
    setBlock(map, start.anchorX + dx, baseY + 1, start.anchorZ, "rail");
  }
  return finalizeStructureBlocks(map, terrainHeight, "stone");
}

function buildStronghold(start: StructureStart, terrainHeight: TerrainHeight): StructureBlock[] {
  const map = newMap();
  const y = Math.max(20, Math.min(35, start.anchorY - 18));
  hollowBox(map, start.anchorX - 4, y, start.anchorZ - 4, 9, 5, 9, "stone_bricks", "air");
  setBlock(map, start.anchorX, y + 1, start.anchorZ, "torch");
  setBlock(map, start.anchorX + 3, y + 1, start.anchorZ + 3, "chest");
  setBlock(map, start.anchorX, y, start.anchorZ, "stone_bricks");
  return finalizeStructureBlocks(
    map,
    (x, z) => Math.max(20, terrainHeight(x, z)),
    "stone_bricks",
  );
}

function buildTemple(
  start: StructureStart,
  terrainHeight: TerrainHeight,
  wall: string,
  floor: string,
  roof: string,
  accent: string,
): StructureBlock[] {
  const map = newMap();
  buildingBox(start, map, {
    width: 9,
    height: 6,
    depth: 9,
    wall,
    floor,
    roof,
    accent,
  });
  setBlock(map, start.anchorX, start.anchorY + 1, start.anchorZ, "torch");
  setBlock(map, start.anchorX + 2, start.anchorY + 1, start.anchorZ + 2, "chest");
  setBlock(map, start.anchorX - 2, start.anchorY + 2, start.anchorZ - 2, "torch");
  return finalizeStructureBlocks(map, terrainHeight, floor);
}

function buildMonument(start: StructureStart, terrainHeight: TerrainHeight): StructureBlock[] {
  const map = newMap();
  const baseY = Math.max(WORLD_MIN_Y + 4, start.anchorY - 4);
  hollowBox(map, start.anchorX - 4, baseY, start.anchorZ - 4, 9, 6, 9, "prismarine_bricks", "air");
  for (let dx = 0; dx < 9; dx++) {
    for (let dz = 0; dz < 9; dz++) {
      setBlock(map, start.anchorX - 4 + dx, baseY, start.anchorZ - 4 + dz, "prismarine");
      setBlock(map, start.anchorX - 4 + dx, baseY + 5, start.anchorZ - 4 + dz, "prismarine");
    }
  }
  for (let dx = -4; dx <= 4; dx += 4) {
    for (let dz = -4; dz <= 4; dz += 4) {
      for (let dy = 0; dy < 6; dy++) {
        setBlock(
          map,
          start.anchorX + dx,
          baseY + dy,
          start.anchorZ + dz,
          dy % 2 === 0 ? "prismarine" : "prismarine_bricks",
        );
      }
    }
  }
  setBlock(map, start.anchorX, baseY + 2, start.anchorZ, "sea_lantern");
  setBlock(map, start.anchorX + 2, baseY + 2, start.anchorZ, "sea_lantern");
  setBlock(map, start.anchorX - 2, baseY + 2, start.anchorZ, "sea_lantern");
  setBlock(map, start.anchorX, baseY + 3, start.anchorZ, "glass");
  return finalizeStructureBlocks(
    map,
    (x, z) => Math.max(baseY, terrainHeight(x, z)),
    "prismarine_bricks",
  );
}

function buildShipwreck(start: StructureStart, terrainHeight: TerrainHeight): StructureBlock[] {
  const map = newMap();
  const baseY = Math.max(WORLD_MIN_Y + 4, start.anchorY - 4);
  hollowBox(map, start.anchorX - 4, baseY, start.anchorZ - 2, 9, 4, 5, "oak_planks", "air");
  setBlock(map, start.anchorX, baseY + 1, start.anchorZ, "chest");
  setBlock(map, start.anchorX + 2, baseY + 1, start.anchorZ, "chest");
  setBlock(map, start.anchorX - 2, baseY + 3, start.anchorZ, "spruce_planks");
  return finalizeStructureBlocks(
    map,
    (x, z) => Math.max(baseY, terrainHeight(x, z)),
    "oak_planks",
  );
}

function buildOceanRuins(start: StructureStart, terrainHeight: TerrainHeight): StructureBlock[] {
  const map = newMap();
  const baseY = Math.max(WORLD_MIN_Y + 4, start.anchorY - 4);
  hollowBox(map, start.anchorX - 4, baseY, start.anchorZ - 4, 9, 5, 9, "stone_bricks", "air");
  for (let i = 0; i < 8; i++) {
    const px = start.anchorX - 4 + (i % 4) * 2;
    const pz = start.anchorZ - 4 + Math.floor(i / 4) * 8;
    for (let dy = 0; dy < 5; dy++) {
      setBlock(map, px, baseY + dy, pz, "mossy_cobblestone");
    }
  }
  for (let i = 0; i < 6; i++) {
    setBlock(map, start.anchorX - 3 + i, baseY + 4, start.anchorZ - 4, "air");
  }
  setBlock(map, start.anchorX, baseY + 1, start.anchorZ, "torch");
  setBlock(map, start.anchorX + 2, baseY + 1, start.anchorZ, "mossy_cobblestone");
  return finalizeStructureBlocks(
    map,
    (x, z) => Math.max(baseY, terrainHeight(x, z)),
    "stone_bricks",
  );
}

function buildBuriedTreasure(start: StructureStart, terrainHeight: TerrainHeight): StructureBlock[] {
  const map = newMap();
  const chestY = start.anchorY - 4;
  hollowBox(map, start.anchorX - 2, chestY - 1, start.anchorZ - 2, 5, 3, 5, "stone", "air");
  setBlock(map, start.anchorX, chestY, start.anchorZ, "chest");
  return finalizeStructureBlocks(map, terrainHeight, "stone");
}

function buildFossil(start: StructureStart, terrainHeight: TerrainHeight): StructureBlock[] {
  const map = newMap();
  const baseY = start.anchorY + 1;
  for (let dx = -4; dx <= 4; dx++) {
    setBlock(map, start.anchorX + dx, baseY, start.anchorZ, "bone_block");
  }
  for (let i = 0; i < 5; i++) {
    const rx = start.anchorX - 4 + i * 2;
    for (let dy = 1; dy <= 4; dy++) {
      setBlock(map, rx, baseY + dy, start.anchorZ, "bone_block");
    }
  }
  fillBox(map, start.anchorX + 5, baseY, start.anchorZ - 1, 3, 4, 3, "bone_block");
  return finalizeStructureBlocks(map, terrainHeight, "stone");
}

function buildGeode(start: StructureStart, terrainHeight: TerrainHeight): StructureBlock[] {
  const map = newMap();
  const baseY = Math.max(WORLD_MIN_Y + 8, start.anchorY - 12);
  for (let dx = -3; dx <= 3; dx++) {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dz = -3; dz <= 3; dz++) {
        const dist = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
        if (dist > 5) continue;
        const block =
          dist >= 4
            ? "smooth_basalt"
            : dist >= 2
              ? dist >= 3
                ? "calcite"
                : "amethyst_block"
              : "budding_amethyst";
        setBlock(map, start.anchorX + dx, baseY + dy, start.anchorZ + dz, block);
      }
    }
  }
  return finalizeStructureBlocks(map, terrainHeight, "stone");
}

function makeProvider(
  type: string,
  options: {
    allow: (biome: number) => boolean;
    pieces?: (start: StructureStart) => StructurePiece[];
    build: (start: StructureStart, terrainHeight: TerrainHeight) => StructureBlock[];
    localXOffset?: number;
    localZOffset?: number;
  },
): StructureProvider {
  return {
    type,
    isAllowedInBiome: options.allow,
    starts(seed, regionX, regionZ, terrainHeight = flatTerrain) {
      const start = chunkCenterStart(
        type,
        seed,
        regionX,
        regionZ,
        terrainHeight,
        options.localXOffset ?? 8,
        options.localZOffset ?? 8,
      );
      start.pieces = options.pieces ? options.pieces(start) : [
        {
          id: `${type}_main`,
          type,
          x: start.anchorX - 4,
          y: start.anchorY + 1,
          z: start.anchorZ - 4,
          width: 9,
          height: 6,
          depth: 9,
        },
      ];
      return [start];
    },
    buildBlocks(start, terrainHeight = flatTerrain) {
      return options.build(start, terrainHeight);
    },
  };
}

function isLand(biome: number): boolean {
  return biome !== BIOME.OCEAN && biome !== BIOME.DEEP_OCEAN;
}

function isOcean(biome: number): boolean {
  return biome === BIOME.OCEAN || biome === BIOME.DEEP_OCEAN || biome === BIOME.BEACH || biome === BIOME.RIVER;
}

export const STRUCTURE_PROVIDERS: readonly StructureProvider[] = [
  makeProvider("watchtower", {
    allow: isLand,
    localXOffset: 4,
    pieces: watchtowerPieces,
    build: buildWatchtower,
  }),
  makeProvider("mineshaft", { allow: isLand, build: buildMineshaft }),
  makeProvider("stronghold", { allow: isLand, build: buildStronghold }),
  makeProvider("desert_temple", {
    allow: (biome) => biome === BIOME.DESERT,
    build: (start, terrain) =>
      buildTemple(start, terrain, "sandstone", "smooth_sandstone", "chiseled_sandstone", "chiseled_sandstone"),
  }),
  makeProvider("jungle_temple", {
    allow: (biome) => biome === BIOME.JUNGLE,
    build: (start, terrain) =>
      buildTemple(start, terrain, "cobblestone", "mossy_cobblestone", "mossy_stone_bricks", "mossy_cobblestone"),
  }),
  makeProvider("monument", { allow: isOcean, build: buildMonument }),
  makeProvider("shipwreck", { allow: isOcean, build: buildShipwreck }),
  makeProvider("ocean_ruins", { allow: isOcean, build: buildOceanRuins }),
  makeProvider("buried_treasure", { allow: isOcean, build: buildBuriedTreasure }),
  makeProvider("fossil", { allow: isLand, build: buildFossil }),
  makeProvider("amethyst_geode", { allow: () => true, build: buildGeode }),
];

export function getStructureProvider(type: string): StructureProvider {
  const provider = STRUCTURE_PROVIDERS.find((p) => p.type === type);
  if (!provider) throw new Error(`未知结构类型: ${type}`);
  return provider;
}

export function canPlaceStructure(type: string, biome: number): boolean {
  if (type === "village") return isVillageBiome(biome);
  return getStructureProvider(type).isAllowedInBiome(biome);
}

export interface VillageBuildingInfo {
  x: number;
  z: number;
  width: number;
  depth: number;
  floorY: number;
}

export interface VillageResult {
  variant: "plains" | "desert";
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  buildings: VillageBuildingInfo[];
  pieces: StructurePiece[];
  blocks: StructureBlock[];
}

export function isVillageBiome(biome: number): boolean {
  return biome === BIOME.PLAINS || biome === BIOME.SAVANNA || biome === BIOME.DESERT;
}

export function placeVillageStart(
  seed: number,
  anchorX: number,
  anchorZ: number,
  biome: number,
  terrainHeight: TerrainHeight = flatTerrain,
): VillageResult {
  const variant = biome === BIOME.DESERT ? "desert" : "plains";
  const rng = new Rng(mixInt(seed, anchorX, anchorZ, 0x51a6));
  const buildingCount = 3 + rng.nextInt(3);
  const slotOffsets: Array<[number, number]> = [
    [-10, 0],
    [8, 0],
    [-10, 12],
    [8, 12],
    [-1, -12],
  ];
  const slots = slotOffsets.slice(0, buildingCount);
  const wall = variant === "desert" ? "sandstone" : "oak_planks";
  const floorBlock = variant === "desert" ? "smooth_sandstone" : "oak_planks";
  const roof = variant === "desert" ? "chiseled_sandstone" : "oak_planks";
  const accent = variant === "desert" ? "chiseled_sandstone" : "cobblestone";
  const support = variant === "desert" ? "sandstone" : "dirt";
  const roadBlock = variant === "desert" ? "sandstone" : "dirt_path";
  const map = newMap();
  const anchors = new Map<number, { x: number; z: number }>();
  const anchorY = Math.floor(terrainHeight(anchorX, anchorZ));

  // 道路沿村庄中轴铺设，先写道路再由建筑覆盖重叠位置。
  for (let dz = -18; dz <= 20; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = anchorX + dx;
      const z = anchorZ + dz;
      const y = Math.floor(terrainHeight(x, z));
      setBlock(map, x, y, z, roadBlock);
    }
  }

  const buildings: VillageBuildingInfo[] = [];
  const pieces: StructurePiece[] = [];
  for (let i = 0; i < buildingCount; i++) {
    const [dx, dz] = slots[i]!;
    const bx = anchorX + dx;
    const bz = anchorZ + dz;
    anchors.set(i, { x: bx, z: bz });
    let maxTerrain = terrainHeight(bx, bz);
    for (let ox = -2; ox <= 2; ox++) {
      for (let oz = -2; oz <= 2; oz++) {
        maxTerrain = Math.max(maxTerrain, terrainHeight(bx + ox, bz + oz));
      }
    }
    const floorY = Math.floor(maxTerrain) + 1;
    const x0 = bx - 2;
    const z0 = bz - 2;
    for (let ox = 0; ox < 5; ox++) {
      for (let oz = 0; oz < 5; oz++) {
        const wx = x0 + ox;
        const wz = z0 + oz;
        const groundTop = Math.floor(terrainHeight(wx, wz));
        for (let y = groundTop + 1; y < floorY - 2; y++) {
          setBlock(map, wx, y, wz, support);
        }
        setBlock(map, wx, floorY - 2, wz, "cobblestone");
        setBlock(map, wx, floorY - 1, wz, "cobblestone");
        setBlock(map, wx, floorY, wz, floorBlock);
      }
    }
    for (let dy = 1; dy <= 3; dy++) {
      for (let ox = 0; ox < 5; ox++) {
        for (let oz = 0; oz < 5; oz++) {
          const edge = ox === 0 || ox === 4 || oz === 0 || oz === 4;
          if (!edge) continue;
          const wx = x0 + ox;
          const wz = z0 + oz;
          let block = wall;
          if ((ox === 0 || ox === 4) && (oz === 0 || oz === 4)) block = accent;
          if (dy === 2 && (ox === 2 && (oz === 0 || oz === 4))) block = "glass";
          if (dy === 2 && (oz === 2 && (ox === 0 || ox === 4))) block = "glass";
          setBlock(map, wx, floorY + dy, wz, block);
        }
      }
    }
    setBlock(map, bx, floorY + 1, z0, "oak_door");
    setBlock(map, bx, floorY + 2, z0, "oak_door");
    for (let ox = 0; ox < 5; ox++) {
      for (let oz = 0; oz < 5; oz++) {
        setBlock(map, x0 + ox, floorY + 4, z0 + oz, roof);
      }
    }
    setBlock(map, bx, floorY + 1, bz, "torch");
    setBlock(map, bx + 1, floorY + 2, bz + 1, "torch");
    buildings.push({ x: bx, z: bz, width: 5, depth: 5, floorY });
    pieces.push({
      id: `village_house_${i}`,
      type: variant,
      x: x0,
      y: floorY - 2,
      z: z0,
      width: 5,
      height: 7,
      depth: 5,
    });
  }
  void anchors;
  return {
    variant,
    anchorX,
    anchorY,
    anchorZ,
    buildings,
    pieces,
    blocks: finalizeStructureBlocks(map, terrainHeight, support),
  };
}

export function applyStructureBlocksToChunk(
  chunk: ChunkColumn,
  blocksList: readonly StructureBlock[],
  cache?: Map<string, number>,
): number {
  const stateCache = cache ?? new Map<string, number>();
  const cx = chunk.cx;
  const cz = chunk.cz;
  let applied = 0;
  for (const block of blocksList) {
    if (floorDiv(block.x, CHUNK_SIZE) !== cx || floorDiv(block.z, CHUNK_SIZE) !== cz) continue;
    const lx = floorMod(block.x, CHUNK_SIZE);
    const lz = floorMod(block.z, CHUNK_SIZE);
    if (block.block === "air") {
      if (chunk.getBlockState(lx, block.y, lz) !== 0) {
        chunk.setBlockStateRaw(lx, block.y, lz, 0);
        applied++;
      }
      continue;
    }
    let stateId = stateCache.get(block.block);
    if (stateId === undefined) {
      stateId = blocks.defaultState(block.block);
      stateCache.set(block.block, stateId);
    }
    chunk.setBlockStateRaw(lx, block.y, lz, stateId);
    applied++;
  }
  return applied;
}

export interface StructurePlacementResult {
  applied: number;
  diffs: number;
  missing: number;
}

export function verifyChunkAgainstReference(
  blocksList: readonly StructureBlock[],
  chunk: ChunkColumn,
): { diffs: number; checked: number } {
  let diffs = 0;
  let checked = 0;
  for (const block of blocksList) {
    if (floorDiv(block.x, CHUNK_SIZE) !== chunk.cx || floorDiv(block.z, CHUNK_SIZE) !== chunk.cz) {
      continue;
    }
    checked++;
    const lx = floorMod(block.x, CHUNK_SIZE);
    const lz = floorMod(block.z, CHUNK_SIZE);
    const state = chunk.getBlockState(lx, block.y, lz);
    const actual = state === 0 ? "air" : blockOf(state).name;
    if (actual !== block.block) diffs++;
  }
  return { diffs, checked };
}

export function buildVillageAtStart(
  seed: number,
  regionX: number,
  regionZ: number,
  biome: number,
  terrainHeight: TerrainHeight = flatTerrain,
): VillageResult {
  const anchor = villageAnchorForRegion(seed, regionX, regionZ);
  return placeVillageStart(seed, anchor.anchorX, anchor.anchorZ, biome, terrainHeight);
}

export function villageAnchorForRegion(
  seed: number,
  regionX: number,
  regionZ: number,
): { anchorX: number; anchorZ: number } {
  const slot = structureSlot("village", seed, regionX, regionZ);
  const localCx = 1 + 2 * (slot % 4);
  const localCz = 1 + 2 * (Math.floor(slot / 4) % 4);
  const chunkX = regionX * REGION_SIZE + localCx;
  const chunkZ = regionZ * REGION_SIZE + localCz;
  return {
    anchorX: chunkX * CHUNK_SIZE + 8,
    anchorZ: chunkZ * CHUNK_SIZE + 8,
  };
}

export { BIOMES, type BiomeSource };
