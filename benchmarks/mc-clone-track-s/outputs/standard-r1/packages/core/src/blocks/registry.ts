import { LIGHT_MAX } from "../constants";

export interface BlockSoundGroup {
  id: string;
  volume: number;
  pitch: number;
}

export const DEFAULT_SOUND: BlockSoundGroup = Object.freeze({
  id: "mc:stone",
  volume: 1,
  pitch: 1,
});

export type RenderType = "cube" | "cross" | "fluid" | "model" | "custom";
export type PropertyValue = string | number | boolean;

export interface PropertyDef {
  values: readonly PropertyValue[];
  default: PropertyValue;
}

export interface TextureConfig {
  all?: string;
  top?: string;
  bottom?: string;
  side?: string;
  up?: string;
  down?: string;
  north?: string;
  south?: string;
  east?: string;
  west?: string;
  log?: boolean;
}

export interface BlockState {
  id: number;
  block: BlockDefinition;
  properties: Record<string, PropertyValue>;
}

export interface BlockDefinition {
  id: string;
  name: string;
  numericId: number;
  blockIndex: number;
  defaultStateId: number;
  states: BlockState[];
  properties: Record<string, PropertyDef>;
  sound: BlockSoundGroup;
  render: RenderType;
  light: number;
  lightFilter: number;
  hardness: number;
  solid: boolean;
  opaque: boolean;
  liquid: boolean;
  translucent: boolean;
  alphaTest: boolean;
  textures?: TextureConfig;
}

interface BlockSpec {
  name: string;
  properties?: Record<string, PropertyDef>;
  sound?: BlockSoundGroup;
  render?: RenderType;
  light?: number;
  lightFilter?: number;
  hardness?: number;
  solid?: boolean;
  liquid?: boolean;
  translucent?: boolean;
  alphaTest?: boolean;
  textures?: TextureConfig;
}

const AXIS_PROPERTIES: Record<string, PropertyDef> = {
  axis: { values: ["x", "y", "z"], default: "y" },
};

const LOG_TEXTURES: TextureConfig = { log: true };

const BLOCK_SPECS: readonly BlockSpec[] = [
  { name: "air", solid: false },
  { name: "stone" },
  { name: "granite" },
  { name: "polished_granite" },
  { name: "diorite" },
  { name: "polished_diorite" },
  { name: "andesite" },
  { name: "polished_andesite" },
  { name: "deepslate" },
  { name: "cobbled_deepslate" },
  { name: "grass_block", textures: { top: "grass_block_top", side: "grass_block_side", bottom: "dirt" } },
  { name: "dirt" },
  { name: "coarse_dirt" },
  { name: "podzol", textures: { top: "podzol_top", side: "podzol_side", bottom: "dirt" } },
  { name: "mycelium", textures: { top: "mycelium_top", side: "mycelium_side", bottom: "dirt" } },
  { name: "cobblestone" },
  { name: "mossy_cobblestone" },
  { name: "stone_bricks" },
  { name: "mossy_stone_bricks" },
  { name: "cracked_stone_bricks" },
  { name: "chiseled_stone_bricks" },
  { name: "oak_planks" },
  { name: "spruce_planks" },
  { name: "birch_planks" },
  { name: "jungle_planks" },
  { name: "acacia_planks" },
  { name: "dark_oak_planks" },
  { name: "bedrock", hardness: -1 },
  { name: "sand" },
  { name: "red_sand" },
  { name: "gravel" },
  { name: "clay" },
  { name: "gold_ore" },
  { name: "iron_ore" },
  { name: "coal_ore" },
  { name: "copper_ore" },
  { name: "diamond_ore" },
  { name: "redstone_ore", light: 9 },
  { name: "lapis_ore" },
  { name: "emerald_ore" },
  { name: "deepslate_gold_ore" },
  { name: "deepslate_iron_ore" },
  { name: "deepslate_coal_ore" },
  { name: "deepslate_copper_ore" },
  { name: "deepslate_diamond_ore" },
  { name: "deepslate_redstone_ore", light: 9 },
  { name: "deepslate_lapis_ore" },
  { name: "deepslate_emerald_ore" },
  { name: "oak_log", properties: AXIS_PROPERTIES, textures: LOG_TEXTURES },
  { name: "spruce_log", properties: AXIS_PROPERTIES, textures: LOG_TEXTURES },
  { name: "birch_log", properties: AXIS_PROPERTIES, textures: LOG_TEXTURES },
  { name: "jungle_log", properties: AXIS_PROPERTIES, textures: LOG_TEXTURES },
  { name: "acacia_log", properties: AXIS_PROPERTIES, textures: LOG_TEXTURES },
  { name: "dark_oak_log", properties: AXIS_PROPERTIES, textures: LOG_TEXTURES },
  { name: "mangrove_log", properties: AXIS_PROPERTIES, textures: LOG_TEXTURES },
  { name: "cherry_log", properties: AXIS_PROPERTIES, textures: LOG_TEXTURES },
  { name: "oak_leaves", alphaTest: true, translucent: true, hardness: 0.2 },
  { name: "spruce_leaves", alphaTest: true, translucent: true, hardness: 0.2 },
  { name: "birch_leaves", alphaTest: true, translucent: true, hardness: 0.2 },
  { name: "jungle_leaves", alphaTest: true, translucent: true, hardness: 0.2 },
  { name: "acacia_leaves", alphaTest: true, translucent: true, hardness: 0.2 },
  { name: "dark_oak_leaves", alphaTest: true, translucent: true, hardness: 0.2 },
  { name: "mangrove_leaves", alphaTest: true, translucent: true, hardness: 0.2 },
  { name: "cherry_leaves", alphaTest: true, translucent: true, hardness: 0.2 },
  { name: "glass", translucent: true, hardness: 0.3, lightFilter: 0 },
  { name: "tinted_glass", translucent: true, hardness: 0.3, lightFilter: 0 },
  { name: "water", liquid: true, solid: false, render: "fluid", translucent: true, hardness: 100, lightFilter: 1 },
  { name: "lava", liquid: true, solid: false, render: "fluid", light: 15, lightFilter: 0, hardness: 100 },
  { name: "sandstone" },
  { name: "smooth_sandstone" },
  { name: "chiseled_sandstone" },
  { name: "rail", solid: false, render: "cross", hardness: 0.7 },
  { name: "prismarine", hardness: 1.5 },
  { name: "prismarine_bricks", hardness: 1.5 },
  { name: "sea_lantern", light: 15, hardness: 0.3 },
  { name: "bone_block" },
  { name: "amethyst_block", hardness: 1.5 },
  { name: "budding_amethyst", hardness: 1.5 },
  { name: "calcite", hardness: 0.75 },
  { name: "smooth_basalt" },
  { name: "bricks" },
  { name: "obsidian" },
  { name: "crafting_table", textures: { top: "crafting_table_top", side: "crafting_table_side", bottom: "oak_planks" } },
  { name: "furnace", textures: { top: "furnace_top", side: "furnace_side", north: "furnace_front" } },
  { name: "chest", textures: { top: "chest_top", side: "chest_side", north: "chest_front" } },
  { name: "dirt_path", hardness: 0.65 },
  { name: "farmland", hardness: 0.6 },
  { name: "snow", hardness: 0.1 },
  { name: "snow_block", hardness: 0.2 },
  { name: "ice", translucent: true, hardness: 0.5, lightFilter: 2 },
  { name: "packed_ice", hardness: 0.5 },
  { name: "cactus", hardness: 0.4 },
  { name: "pumpkin" },
  { name: "melon" },
  { name: "sugar_cane", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "dead_bush", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "kelp", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "seagrass", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "coral_block", hardness: 1.5 },
  { name: "grass", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "fern", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "dandelion", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "poppy", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "blue_orchid", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "allium", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "azure_bluet", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "red_tulip", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "orange_tulip", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "white_tulip", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "pink_tulip", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "oxeye_daisy", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "brown_mushroom", solid: false, render: "cross", alphaTest: true, hardness: 0, light: 1 },
  { name: "red_mushroom", solid: false, render: "cross", alphaTest: true, hardness: 0 },
  { name: "gold_block", hardness: 3 },
  { name: "iron_block", hardness: 5 },
  { name: "diamond_block", hardness: 5 },
  { name: "emerald_block", hardness: 5 },
  { name: "lapis_block", hardness: 3 },
  { name: "redstone_block", hardness: 5 },
  { name: "coal_block", hardness: 5 },
  { name: "quartz_block", hardness: 0.8 },
  { name: "terracotta", hardness: 1.25 },
  { name: "sponge", hardness: 0.6 },
  { name: "wet_sponge", hardness: 0.6 },
  { name: "torch", solid: false, render: "cross", light: 14, hardness: 0 },
  { name: "oak_door", solid: false, render: "model", hardness: 3 },
];

function enumerateCombinations(
  properties: Record<string, PropertyDef>,
): Array<Record<string, PropertyValue>> {
  const keys = Object.keys(properties).sort();
  let combos: Array<Record<string, PropertyValue>> = [{}];
  for (const key of keys) {
    const def = properties[key]!;
    const next: Array<Record<string, PropertyValue>> = [];
    for (const combo of combos) {
      for (const value of def.values) {
        next.push({ ...combo, [key]: value });
      }
    }
    combos = next;
  }
  return combos;
}

interface BuiltRegistry {
  allBlocks: BlockDefinition[];
  states: BlockState[];
  byName: Map<string, BlockDefinition>;
  byId: Map<string, BlockDefinition>;
}

function buildRegistry(): BuiltRegistry {
  const allBlocks: BlockDefinition[] = [];
  const states: BlockState[] = [];
  const byName = new Map<string, BlockDefinition>();
  const byId = new Map<string, BlockDefinition>();
  for (let blockIndex = 0; blockIndex < BLOCK_SPECS.length; blockIndex++) {
    const spec = BLOCK_SPECS[blockIndex]!;
    if (byName.has(spec.name)) throw new Error(`重复方块名: ${spec.name}`);
    const properties = spec.properties ?? {};
    const block: BlockDefinition = {
      id: `mc:${spec.name}`,
      name: spec.name,
      numericId: 0,
      blockIndex,
      defaultStateId: 0,
      states: [],
      properties,
      sound: spec.sound ?? DEFAULT_SOUND,
      render: spec.render ?? "cube",
      light: spec.light ?? 0,
      lightFilter: spec.lightFilter ?? LIGHT_MAX,
      hardness: spec.hardness ?? 1,
      solid: spec.solid ?? !(spec.liquid ?? false),
      opaque:
        (spec.solid ?? !(spec.liquid ?? false)) &&
        !(spec.translucent ?? false) &&
        !(spec.alphaTest ?? false) &&
        (spec.render ?? "cube") === "cube",
      liquid: spec.liquid ?? false,
      translucent: spec.translucent ?? false,
      alphaTest: spec.alphaTest ?? false,
      ...(spec.textures ? { textures: spec.textures } : {}),
    };
    const defaults: Record<string, PropertyValue> = {};
    for (const key of Object.keys(properties)) defaults[key] = properties[key]!.default;
    let defaultStateId = -1;
    for (const combo of enumerateCombinations(properties)) {
      const id = states.length;
      const state: BlockState = { id, block, properties: combo };
      states.push(state);
      block.states.push(state);
      const isDefault = Object.keys(defaults).every((key) => combo[key] === defaults[key]);
      if (isDefault) defaultStateId = id;
    }
    if (defaultStateId < 0) throw new Error(`方块缺少默认状态: ${spec.name}`);
    block.defaultStateId = defaultStateId;
    block.numericId = defaultStateId;
    allBlocks.push(block);
    byName.set(block.name, block);
    byId.set(block.id, block);
  }
  return { allBlocks, states, byName, byId };
}

const registry = buildRegistry();

export const BLOCK_COUNT = registry.allBlocks.length;
export const STATE_COUNT = registry.states.length;

function normalizeBlockKey(nameOrId: string): string {
  return nameOrId.startsWith("mc:") ? nameOrId.slice(3) : nameOrId;
}

export function requireBlock(nameOrId: string): BlockDefinition {
  const block = registry.byName.get(normalizeBlockKey(nameOrId));
  if (!block) throw new Error(`未知方块: ${nameOrId}`);
  return block;
}

export function getBlockDefinition(nameOrId: string): BlockDefinition | undefined {
  return registry.byName.get(normalizeBlockKey(nameOrId));
}

export function defaultState(nameOrId: string): number {
  return requireBlock(nameOrId).defaultStateId;
}

export function state(stateId: number): BlockState {
  if (!Number.isInteger(stateId) || stateId < 0 || stateId >= registry.states.length) {
    throw new RangeError(`非法状态 id: ${stateId}（范围 0..${registry.states.length - 1}）`);
  }
  return registry.states[stateId]!;
}

export function blockOf(stateId: number): BlockDefinition {
  return state(stateId).block;
}

export function stateOf(
  nameOrId: string,
  props: Record<string, PropertyValue> = {},
): BlockState {
  const block = requireBlock(nameOrId);
  const full: Record<string, PropertyValue> = {};
  for (const key of Object.keys(block.properties)) {
    full[key] = block.properties[key]!.default;
  }
  for (const key of Object.keys(props)) {
    const def = block.properties[key];
    if (!def) throw new Error(`方块 ${block.id} 不存在属性 ${key}`);
    const value = props[key]!;
    if (!def.values.includes(value)) {
      throw new Error(`方块 ${block.id} 属性 ${key} 非法值: ${String(value)}`);
    }
    full[key] = value;
  }
  const found = block.states.find((candidate) =>
    Object.keys(full).every((key) => candidate.properties[key] === full[key]),
  );
  if (!found) throw new Error(`无法定位状态: ${block.id} ${JSON.stringify(full)}`);
  return found;
}

const FACES = ["up", "down", "north", "south", "east", "west"] as const;

function resolveTexture(
  block: BlockDefinition,
  properties: Record<string, PropertyValue>,
  face: string,
): string {
  if (!(FACES as readonly string[]).includes(face)) {
    throw new RangeError(`非法方块面: ${face}`);
  }
  const tex = block.textures;
  if (!tex) return block.name;
  if (tex.log) {
    const axis = String(properties.axis ?? "y");
    const isEnd =
      (axis === "y" && (face === "up" || face === "down")) ||
      (axis === "x" && (face === "east" || face === "west")) ||
      (axis === "z" && (face === "north" || face === "south"));
    return isEnd ? `${block.name}_top` : `${block.name}_side`;
  }
  const direct =
    face === "up"
      ? tex.up
      : face === "down"
        ? tex.down
        : face === "north"
          ? tex.north
          : face === "south"
            ? tex.south
            : face === "east"
              ? tex.east
              : tex.west;
  if (direct) return direct;
  if (face === "up" && tex.top) return tex.top;
  if (face === "down" && tex.bottom) return tex.bottom;
  if (face !== "up" && face !== "down" && tex.side) return tex.side;
  if (tex.all) return tex.all;
  return block.name;
}

export function textureFor(
  target: string | number | BlockState,
  propsOrFace?: Record<string, PropertyValue> | string,
  maybeFace?: string,
): string {
  let blockState: BlockState;
  let face: string;
  if (typeof target === "object") {
    blockState = target;
    if (typeof propsOrFace !== "string") throw new Error("textureFor 缺少面参数");
    face = propsOrFace;
  } else if (typeof target === "number") {
    blockState = state(target);
    if (typeof propsOrFace !== "string") throw new Error("textureFor 缺少面参数");
    face = propsOrFace;
  } else if (typeof propsOrFace === "string" || propsOrFace === undefined) {
    blockState = stateOf(target, {});
    face = propsOrFace ?? maybeFace ?? "";
  } else {
    blockState = stateOf(target, propsOrFace);
    face = maybeFace ?? "";
  }
  return resolveTexture(blockState.block, blockState.properties, face);
}

export const AIR_STATE = defaultState("air");

export function encodeState(blockState: BlockState): number {
  return blockState.id;
}

export function decodeState(stateId: number): BlockState {
  return state(stateId);
}

export const blocks = {
  states: registry.states,
  all: (): BlockDefinition[] => registry.allBlocks.slice(),
  require: requireBlock,
  get: getBlockDefinition,
  defaultState,
  state,
  blockOf,
  stateOf,
  textureFor,
  encodeState,
  decodeState,
  byName: registry.byName,
  byId: registry.byId,
};
