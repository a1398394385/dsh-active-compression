export type BlockRenderType = 'cube' | 'cross' | 'liquid' | 'cutout' | 'translucent';

export interface BlockSoundGroup {
  readonly id: string;
  readonly volume: number;
  readonly pitch: number;
}

export const DEFAULT_SOUND: BlockSoundGroup = Object.freeze({ id: 'stone', volume: 1, pitch: 1 });
export const WOOD_SOUND: BlockSoundGroup = Object.freeze({ id: 'wood', volume: 1, pitch: 1 });
export const GRASS_SOUND: BlockSoundGroup = Object.freeze({ id: 'grass', volume: 1, pitch: 1 });
export const SAND_SOUND: BlockSoundGroup = Object.freeze({ id: 'sand', volume: 1, pitch: 1 });
export const GLASS_SOUND: BlockSoundGroup = Object.freeze({ id: 'glass', volume: 1, pitch: 1 });
export const LIQUID_SOUND: BlockSoundGroup = Object.freeze({ id: 'liquid', volume: 1, pitch: 1 });

export type BlockFace = 'up' | 'down' | 'north' | 'south' | 'east' | 'west';

export interface BlockState {
  readonly id: number;
  readonly block: BlockDefinition;
  readonly variant: number;
  readonly properties: Readonly<Record<string, string>>;
}

export interface BlockDefinition {
  readonly id: string;
  readonly numericId: number;
  readonly sound: BlockSoundGroup;
  readonly render: BlockRenderType;
  readonly solid: boolean;
  readonly liquid: boolean;
  readonly light: number;
  readonly lightFilter: number;
  readonly hardness: number;
  readonly translucent: boolean;
  readonly alphaTest: boolean;
  readonly allowedProps: Readonly<Record<string, readonly string[]>>;
  readonly defaultProps: Readonly<Record<string, string>>;
  readonly states: BlockState[];
  textureFor(props: Record<string, string> | undefined, face: BlockFace): string;
}

interface BlockSpec {
  path: string;
  solid?: boolean;
  liquid?: boolean;
  light?: number;
  lightFilter?: number;
  hardness?: number;
  translucent?: boolean;
  alphaTest?: boolean;
  sound?: BlockSoundGroup;
  render?: BlockRenderType;
  axes?: boolean;
}

const WOOL_COLORS = [
  'white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black',
];

const BLOCK_SPECS: BlockSpec[] = [
  { path: 'air', solid: false, hardness: 0 },
  { path: 'stone' },
  { path: 'dirt' },
  { path: 'grass_block', sound: GRASS_SOUND },
  { path: 'bedrock', hardness: -1 },
  { path: 'sand', sound: SAND_SOUND },
  { path: 'gravel', sound: SAND_SOUND },
  { path: 'water', solid: false, liquid: true, render: 'liquid', sound: LIQUID_SOUND },
  { path: 'lava', solid: false, liquid: true, light: 15, render: 'liquid', sound: LIQUID_SOUND },
  { path: 'glass', translucent: true, sound: GLASS_SOUND },
  { path: 'oak_leaves', alphaTest: true, sound: GRASS_SOUND },
  { path: 'oak_log', axes: true, sound: WOOD_SOUND },
  { path: 'spruce_log', axes: true, sound: WOOD_SOUND },
  { path: 'birch_log', axes: true, sound: WOOD_SOUND },
  { path: 'jungle_log', axes: true, sound: WOOD_SOUND },
  { path: 'acacia_log', axes: true, sound: WOOD_SOUND },
  { path: 'dark_oak_log', axes: true, sound: WOOD_SOUND },
  { path: 'mangrove_log', axes: true, sound: WOOD_SOUND },
  { path: 'cherry_log', axes: true, sound: WOOD_SOUND },
  { path: 'spruce_leaves', alphaTest: true, sound: GRASS_SOUND },
  { path: 'birch_leaves', alphaTest: true, sound: GRASS_SOUND },
  { path: 'jungle_leaves', alphaTest: true, sound: GRASS_SOUND },
  { path: 'acacia_leaves', alphaTest: true, sound: GRASS_SOUND },
  { path: 'dark_oak_leaves', alphaTest: true, sound: GRASS_SOUND },
  { path: 'mangrove_leaves', alphaTest: true, sound: GRASS_SOUND },
  { path: 'cherry_leaves', alphaTest: true, sound: GRASS_SOUND },
  { path: 'oak_planks', sound: WOOD_SOUND },
  { path: 'spruce_planks', sound: WOOD_SOUND },
  { path: 'birch_planks', sound: WOOD_SOUND },
  { path: 'jungle_planks', sound: WOOD_SOUND },
  { path: 'acacia_planks', sound: WOOD_SOUND },
  { path: 'dark_oak_planks', sound: WOOD_SOUND },
  { path: 'coal_ore' },
  { path: 'iron_ore' },
  { path: 'copper_ore' },
  { path: 'gold_ore' },
  { path: 'redstone_ore' },
  { path: 'lapis_ore' },
  { path: 'diamond_ore' },
  { path: 'emerald_ore' },
  { path: 'deepslate_coal_ore' },
  { path: 'deepslate_iron_ore' },
  { path: 'deepslate_copper_ore' },
  { path: 'deepslate_gold_ore' },
  { path: 'deepslate_redstone_ore' },
  { path: 'deepslate_lapis_ore' },
  { path: 'deepslate_diamond_ore' },
  { path: 'deepslate_emerald_ore' },
  { path: 'poppy', solid: false, render: 'cross', alphaTest: true, sound: GRASS_SOUND },
  { path: 'dandelion', solid: false, render: 'cross', alphaTest: true, sound: GRASS_SOUND },
  { path: 'fern', solid: false, render: 'cross', alphaTest: true, sound: GRASS_SOUND },
  { path: 'pumpkin', sound: GRASS_SOUND },
  { path: 'sugar_cane', solid: false, render: 'cross', alphaTest: true, sound: GRASS_SOUND },
  { path: 'cactus', solid: false, render: 'cross', alphaTest: true, sound: GRASS_SOUND },
  { path: 'dead_bush', solid: false, render: 'cross', alphaTest: true, sound: GRASS_SOUND },
  { path: 'seagrass', solid: false, render: 'cross', alphaTest: true, sound: GRASS_SOUND },
  { path: 'kelp', solid: false, render: 'cross', alphaTest: true, sound: GRASS_SOUND },
  { path: 'coral_block' },
  { path: 'rail', solid: false, render: 'cross', alphaTest: true },
  { path: 'chest', sound: WOOD_SOUND },
  { path: 'torch', solid: false, light: 14, render: 'cross', alphaTest: true, sound: WOOD_SOUND },
  { path: 'oak_door', solid: false, render: 'cross', alphaTest: true, sound: WOOD_SOUND },
  { path: 'prismarine' },
  { path: 'prismarine_bricks' },
  { path: 'sea_lantern', light: 15, sound: GLASS_SOUND },
  { path: 'bone_block', sound: SAND_SOUND },
  { path: 'amethyst_block', sound: GLASS_SOUND },
  { path: 'budding_amethyst', sound: GLASS_SOUND },
  { path: 'calcite' },
  { path: 'smooth_basalt' },
  { path: 'chiseled_sandstone', sound: SAND_SOUND },
  { path: 'cut_sandstone', sound: SAND_SOUND },
  { path: 'bookshelf', sound: WOOD_SOUND },
  { path: 'iron_bars', solid: false, render: 'cutout', alphaTest: true, sound: GLASS_SOUND },
  { path: 'ladder', solid: false, render: 'cross', alphaTest: true, sound: WOOD_SOUND },
  { path: 'cobblestone' },
  { path: 'mossy_cobblestone' },
  { path: 'stone_bricks' },
  { path: 'bricks' },
  { path: 'smooth_stone' },
  { path: 'granite' },
  { path: 'diorite' },
  { path: 'andesite' },
  { path: 'sandstone', sound: SAND_SOUND },
  { path: 'red_sandstone', sound: SAND_SOUND },
  { path: 'clay', sound: SAND_SOUND },
  { path: 'snow_block', sound: SAND_SOUND },
  { path: 'ice', translucent: true, sound: GLASS_SOUND },
  { path: 'packed_ice', sound: GLASS_SOUND },
  { path: 'obsidian' },
  { path: 'netherrack' },
  { path: 'glowstone', light: 15, sound: GLASS_SOUND },
  { path: 'terracotta' },
  { path: 'deepslate' },
  { path: 'mycelium', sound: GRASS_SOUND },
  { path: 'magma_block', light: 3 },
  { path: 'white_wool' },
  { path: 'orange_wool' },
  { path: 'magenta_wool' },
  { path: 'light_blue_wool' },
  { path: 'yellow_wool' },
  { path: 'lime_wool' },
  { path: 'pink_wool' },
  { path: 'gray_wool' },
  { path: 'light_gray_wool' },
  { path: 'cyan_wool' },
  { path: 'purple_wool' },
  { path: 'blue_wool' },
  { path: 'brown_wool' },
  { path: 'green_wool' },
  { path: 'red_wool' },
  { path: 'black_wool' },
];

// 确保羊毛颜色表被完整声明，便于后续扩展颜色索引检查
export const WOOL_BLOCK_NAMES: readonly string[] = WOOL_COLORS.map((color) => `mc:${color}_wool`);

const byName = new Map<string, BlockDefinition>();
const byNumericId = new Map<number, BlockDefinition>();
const allBlocks: BlockDefinition[] = [];
const allStates: BlockState[] = [];
let nextStateId = 0;

function normalizeBlockName(name: string): string {
  return name.includes(':') ? name : `mc:${name}`;
}

for (const spec of BLOCK_SPECS) {
  const fullId = `mc:${spec.path}`;
  const numericId = nextStateId;
  const definition: BlockDefinition = {
    id: fullId,
    numericId,
    sound: spec.sound ?? DEFAULT_SOUND,
    render: spec.render ?? 'cube',
    solid: spec.solid ?? true,
    liquid: spec.liquid ?? false,
    light: spec.light ?? 0,
    lightFilter: spec.lightFilter ?? 15,
    hardness: spec.hardness ?? 1,
    translucent: spec.translucent ?? false,
    alphaTest: spec.alphaTest ?? false,
    allowedProps: spec.axes ? { axis: ['x', 'y', 'z'] } : {},
    defaultProps: spec.axes ? { axis: 'y' } : {},
    states: [],
    textureFor: (props, face) => {
      if (!spec.axes) return spec.path;
      const axis = props?.axis ?? 'y';
      const isEnd =
        (axis === 'y' && (face === 'up' || face === 'down')) ||
        (axis === 'x' && (face === 'east' || face === 'west')) ||
        (axis === 'z' && (face === 'north' || face === 'south'));
      return isEnd ? `${spec.path}_top` : `${spec.path}_side`;
    },
  };
  const propCombos: Array<Record<string, string>> = spec.axes ? [{ axis: 'y' }, { axis: 'x' }, { axis: 'z' }] : [{}];
  for (let variant = 0; variant < propCombos.length; variant++) {
    const properties = Object.freeze(propCombos[variant]!);
    const state: BlockState = {
      id: nextStateId++,
      block: definition,
      variant,
      properties,
    };
    definition.states.push(state);
    allStates.push(state);
  }
  allBlocks.push(definition);
  byName.set(fullId, definition);
  byName.set(spec.path, definition);
  byNumericId.set(numericId, definition);
}

export const BLOCKS: readonly BlockDefinition[] = allBlocks;
export const BLOCK_COUNT = allBlocks.length;
export const STATE_COUNT = allStates.length;
export const AIR_STATE = 0;
export const AIR_BLOCK_NAME = 'mc:air';

export function blockByName(name: string): BlockDefinition | undefined {
  return byName.get(normalizeBlockName(name));
}

export function blockById(numericId: number): BlockDefinition | undefined {
  return byNumericId.get(numericId);
}

export function requireBlock(name: string): BlockDefinition {
  const block = blockByName(name);
  if (!block) throw new Error(`未知方块: ${name}`);
  return block;
}

export function blockIdByName(name: string): number {
  return requireBlock(name).numericId;
}

export function blockOf(numericId: number): BlockDefinition {
  const block = byNumericId.get(numericId);
  if (!block) throw new RangeError(`未知方块数字 id: ${numericId}`);
  return block;
}

export function defaultState(name: string): number {
  return requireBlock(name).numericId;
}

export function state(stateId: number): BlockState {
  if (!Number.isInteger(stateId) || stateId < 0 || stateId >= allStates.length) {
    throw new RangeError(`非法状态 id: ${stateId}`);
  }
  return allStates[stateId]!;
}

export function stateOf(name: string, properties: Record<string, string> = {}): BlockState {
  const block = requireBlock(name);
  for (const key of Object.keys(properties)) {
    const allowed = block.allowedProps[key];
    if (!allowed) throw new Error(`未知方块属性: ${name}.${key}`);
    const value = properties[key]!;
    if (!allowed.includes(value)) {
      throw new Error(`非法方块状态: ${name} ${key}=${value}`);
    }
  }
  const merged: Record<string, string> = { ...block.defaultProps, ...properties };
  const found = block.states.find((candidate) => {
    const keys = Object.keys(candidate.properties);
    if (keys.length !== Object.keys(merged).length) return false;
    return keys.every((key) => candidate.properties[key] === merged[key]);
  });
  if (!found) throw new Error(`非法方块状态: ${name} ${JSON.stringify(properties)}`);
  return found;
}

export function textureFor(
  blockOrName: BlockDefinition | string,
  props: Record<string, string> | undefined,
  face: BlockFace,
): string {
  const block = typeof blockOrName === 'string' ? requireBlock(blockOrName) : blockOrName;
  return block.textureFor(props, face);
}

export function encodeStateId(blockNumericId: number, variant = 0): number {
  if (!Number.isInteger(blockNumericId) || blockNumericId < 0) {
    throw new RangeError(`非法方块数字 id: ${blockNumericId}`);
  }
  if (!Number.isInteger(variant) || variant < 0 || variant > 255) {
    throw new RangeError(`非法状态变体序号: ${variant}`);
  }
  return blockNumericId * 256 + variant;
}

export function decodeStateId(encoded: number): { blockId: number; variant: number } {
  if (!Number.isInteger(encoded) || encoded < 0) throw new RangeError(`非法编码状态 id: ${encoded}`);
  return { blockId: Math.floor(encoded / 256), variant: encoded % 256 };
}

export function encodeBlockState(blockState: BlockState): number {
  return encodeStateId(blockState.block.numericId, blockState.variant);
}

export function decodeBlockState(encoded: number): BlockState {
  const { blockId, variant } = decodeStateId(encoded);
  const block = blockOf(blockId);
  const found = block.states.find((candidate) => candidate.variant === variant);
  if (!found) throw new RangeError(`方块 ${block.id} 不存在变体 ${variant}`);
  return found;
}

export const blocks = {
  states: allStates,
  state,
  stateOf,
  all: allBlocks,
  count: BLOCK_COUNT,
  stateCount: STATE_COUNT,
};
