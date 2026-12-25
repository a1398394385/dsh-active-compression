// 方块注册表与全局 BlockState 编码/解码：属性组合展开、默认状态、贴图与声音组。

export type BlockRenderType = 'cube' | 'cross' | 'model' | 'fluid' | 'custom';
export type BlockFace = 'up' | 'down' | 'north' | 'south' | 'east' | 'west';

export interface BlockSoundGroup {
  id: string;
  volume: number;
  pitch: number;
}

export const DEFAULT_SOUND: BlockSoundGroup = Object.freeze({ id: 'stone', volume: 1, pitch: 1 });

export interface BlockDefinition {
  id: string;
  name: string;
  numericId: number;
  defaultStateId: number;
  minStateId: number;
  maxStateId: number;
  hardness: number;
  explosionResistance: number;
  light: number;
  lightFilter: number;
  render: BlockRenderType;
  solid: boolean;
  liquid: boolean;
  translucent: boolean;
  alphaTest: boolean;
  replaceable: boolean;
  sound: BlockSoundGroup;
  textures: Record<BlockFace, string>;
  textureTop: string;
  textureSide: string;
  axisTexture: boolean;
  propertyValues: Record<string, readonly string[]>;
}

export interface BlockState {
  id: number;
  block: BlockDefinition;
  properties: Record<string, string>;
}

export type PropertyMap = Record<string, string | number | boolean>;

export interface BlockInput {
  name: string;
  properties?: Record<string, readonly string[]>;
  hardness?: number;
  explosionResistance?: number;
  light?: number;
  lightFilter?: number;
  render?: BlockRenderType;
  solid?: boolean;
  liquid?: boolean;
  translucent?: boolean;
  alphaTest?: boolean;
  replaceable?: boolean;
  sound?: BlockSoundGroup;
  texture?: string | Partial<Record<BlockFace | 'side', string>>;
  axisTexture?: boolean;
}

function resolveTextures(name: string, texture: BlockInput['texture']): { textures: Record<BlockFace, string>; top: string; side: string } {
  if (typeof texture === 'string') {
    const textures: Record<BlockFace, string> = { up: texture, down: texture, north: texture, south: texture, east: texture, west: texture };
    return { textures, top: texture, side: texture };
  }
  const partial = texture ?? {};
  const side = partial.side ?? partial.north ?? partial.east ?? partial.south ?? partial.west ?? name;
  const top = partial.up ?? side;
  const bottom = partial.down ?? side;
  const textures: Record<BlockFace, string> = {
    up: top,
    down: bottom,
    north: partial.north ?? side,
    south: partial.south ?? side,
    east: partial.east ?? side,
    west: partial.west ?? side,
  };
  return { textures, top, side };
}

export class BlockRegistry {
  readonly definitions: BlockDefinition[] = [];
  readonly states: BlockState[] = [];
  private readonly byName = new Map<string, BlockDefinition>();
  private readonly lookup = new Map<string, Map<string, number>>();

  register(input: BlockInput): BlockDefinition {
    const name = input.name;
    if (this.byName.has(name)) throw new Error(`方块重复注册: ${name}`);
    const propertyValues: Record<string, readonly string[]> = {};
    const defaults: Record<string, string> = {};
    const propNames = Object.keys(input.properties ?? {});
    for (const prop of propNames) {
      const values = input.properties?.[prop] ?? [];
      if (values.length === 0) throw new Error(`方块 ${name} 属性 ${prop} 缺少取值`);
      propertyValues[prop] = [...values];
      defaults[prop] = values[0] as string;
    }
    const defaultStateId = this.states.length;
    const resolved = resolveTextures(name, input.texture);
    const block: BlockDefinition = {
      id: `mc:${name}`,
      name,
      numericId: defaultStateId,
      defaultStateId,
      minStateId: defaultStateId,
      maxStateId: defaultStateId,
      hardness: input.hardness ?? 1,
      explosionResistance: input.explosionResistance ?? 1,
      light: input.light ?? 0,
      lightFilter: input.lightFilter ?? 15,
      render: input.render ?? 'cube',
      solid: input.solid ?? true,
      liquid: input.liquid ?? false,
      translucent: input.translucent ?? false,
      alphaTest: input.alphaTest ?? false,
      replaceable: input.replaceable ?? false,
      sound: input.sound ?? DEFAULT_SOUND,
      textures: resolved.textures,
      textureTop: resolved.top,
      textureSide: resolved.side,
      axisTexture: input.axisTexture ?? false,
      propertyValues,
    };
    const stateLookup = new Map<string, number>();
    const combos: Array<Record<string, string>> = propNames.length === 0 ? [{}] : [{}];
    for (const prop of propNames) {
      const values = propertyValues[prop] as readonly string[];
      const next: Array<Record<string, string>> = [];
      for (const combo of combos) {
        for (const value of values) next.push({ ...combo, [prop]: value });
      }
      combos.length = 0;
      combos.push(...next);
    }
    for (const properties of combos) {
      const id = this.states.length;
      const full: Record<string, string> = {};
      for (const prop of propNames) full[prop] = properties[prop] ?? defaults[prop] ?? '';
      this.states.push({ id, block, properties: full });
      stateLookup.set(this.propertyKey(propNames, full), id);
    }
    block.maxStateId = this.states.length - 1;
    this.definitions.push(block);
    this.byName.set(name, block);
    this.lookup.set(name, stateLookup);
    return block;
  }

  private propertyKey(propNames: readonly string[], props: Record<string, string>): string {
    return propNames.map((prop) => `${prop}=${props[prop] ?? ''}`).join(';');
  }

  get blockCount(): number { return this.definitions.length; }
  get stateCount(): number { return this.states.length; }

  require(name: string): BlockDefinition {
    const key = name.startsWith('mc:') ? name.slice(3) : name;
    const block = this.byName.get(key);
    if (!block) throw new Error(`未知方块: ${name}`);
    return block;
  }

  state(stateId: number): BlockState {
    if (!Number.isInteger(stateId) || stateId < 0 || stateId >= this.states.length) {
      throw new RangeError(`非法方块状态 id: ${stateId}`);
    }
    return this.states[stateId] as BlockState;
  }

  stateOf(name: string, props: PropertyMap = {}): number {
    const block = this.require(name);
    const propNames = Object.keys(block.propertyValues);
    const full: Record<string, string> = {};
    for (const prop of propNames) full[prop] = block.propertyValues[prop]?.[0] ?? '';
    for (const [prop, value] of Object.entries(props)) {
      const allowed = block.propertyValues[prop];
      if (!allowed) throw new Error(`非法方块状态: ${block.name} 不存在属性 ${prop}`);
      const text = String(value);
      if (!allowed.includes(text)) throw new Error(`非法方块状态: ${block.name} 属性 ${prop}=${text}`);
      full[prop] = text;
    }
    const lookup = this.lookup.get(block.name);
    const id = lookup?.get(this.propertyKey(propNames, full));
    if (id === undefined) throw new Error(`非法方块状态: ${block.name} ${JSON.stringify(full)}`);
    return id;
  }

  blockOf(stateId: number): BlockDefinition {
    return this.state(stateId).block;
  }

  decode(stateId: number): BlockState {
    return this.state(stateId);
  }

  encode(state: BlockState): number {
    return this.state(state.id).id;
  }

  textureFor(stateId: number, face: BlockFace): string {
    const state = this.state(stateId);
    const block = state.block;
    if (block.axisTexture) {
      const axis = state.properties.axis;
      if (axis === 'y' && (face === 'up' || face === 'down')) return block.textureTop;
      if (axis === 'x' && (face === 'east' || face === 'west')) return block.textureTop;
      if (axis === 'z' && (face === 'north' || face === 'south')) return block.textureTop;
      return block.textureSide;
    }
    return block.textures[face] ?? block.textureSide;
  }
}

export function createDefaultRegistry(): BlockRegistry {
  const registry = new BlockRegistry();
  registry.register({ name: 'air', hardness: 0, solid: false, replaceable: true, lightFilter: 0, render: 'custom', texture: 'air' });
  const simpleBlocks = [
    'stone', 'granite', 'diorite', 'andesite', 'deepslate', 'cobblestone', 'mossy_cobblestone', 'stone_bricks',
    'dirt', 'coarse_dirt', 'podzol', 'mycelium', 'sand', 'red_sand', 'sandstone', 'red_sandstone',
    'gravel', 'clay', 'coal_ore', 'iron_ore', 'copper_ore', 'gold_ore', 'redstone_ore', 'lapis_ore',
    'diamond_ore', 'emerald_ore', 'deepslate_iron_ore', 'deepslate_diamond_ore', 'deepslate_gold_ore', 'deepslate_copper_ore',
    'oak_planks', 'birch_planks', 'spruce_planks', 'jungle_planks', 'acacia_planks', 'dark_oak_planks',
    'snow_block', 'snow', 'ice', 'packed_ice', 'moss_block', 'mud', 'obsidian', 'netherrack', 'soul_sand',
    'glowstone', 'end_stone', 'basalt', 'blackstone', 'deepslate_bricks', 'tuff', 'calcite', 'dripstone_block',
    'crafting_table', 'furnace', 'chest', 'bookshelf', 'hay_block', 'melon', 'pumpkin', 'cactus',
    'sugar_cane', 'bamboo', 'cobweb', 'sponge', 'terracotta', 'bricks', 'quartz_block', 'prismarine',
    'deepslate_coal_ore', 'deepslate_redstone_ore', 'deepslate_lapis_ore', 'deepslate_emerald_ore',
    'coral_block', 'coral_fan', 'amethyst_block', 'budding_amethyst', 'amethyst_cluster',
    'smooth_basalt', 'cracked_stone_bricks', 'mossy_stone_bricks', 'iron_bars', 'sea_lantern',
    'chiseled_sandstone', 'cut_sandstone', 'gold_block', 'lapis_block', 'redstone_block',
    'emerald_block', 'diamond_block', 'coal_block', 'raw_iron_block', 'mangrove_roots',
    'prismarine_bricks', 'dark_prismarine', 'bone_block',
  ];
  for (const name of simpleBlocks) registry.register({ name, texture: name });
  registry.register({ name: 'grass_block', hardness: 0.6, texture: { up: 'grass_block_top', side: 'grass_block_side', down: 'dirt' }, sound: { id: 'grass', volume: 0.8, pitch: 1 } });
  registry.register({ name: 'bedrock', hardness: -1, explosionResistance: 3600000 });
  registry.register({ name: 'glass', hardness: 0.3, translucent: true, lightFilter: 0, sound: { id: 'glass', volume: 0.9, pitch: 1.1 } });
  registry.register({ name: 'water', hardness: 100, liquid: true, solid: false, replaceable: true, render: 'fluid', lightFilter: 1 });
  registry.register({ name: 'lava', hardness: 100, liquid: true, solid: false, replaceable: true, render: 'fluid', light: 15, lightFilter: 1 });
  for (const log of ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'cherry_log', 'mangrove_log']) {
    registry.register({ name: log, hardness: 2, properties: { axis: ['y', 'x', 'z'] }, axisTexture: true, texture: { up: `${log}_top`, side: `${log}_side`, down: `${log}_top` }, sound: { id: 'wood', volume: 0.9, pitch: 1 } });
  }
  for (const leaves of ['oak_leaves', 'birch_leaves', 'spruce_leaves', 'jungle_leaves', 'acacia_leaves', 'dark_oak_leaves', 'cherry_leaves', 'mangrove_leaves']) {
    registry.register({ name: leaves, hardness: 0.2, alphaTest: true, translucent: false, lightFilter: 1, sound: { id: 'grass', volume: 0.7, pitch: 1.2 } });
  }
  for (const plant of ['grass', 'tall_grass', 'fern', 'dandelion', 'poppy', 'dead_bush', 'kelp', 'seagrass']) {
    registry.register({ name: plant, hardness: 0, solid: false, replaceable: true, render: 'cross', lightFilter: 0, sound: { id: 'grass', volume: 0.6, pitch: 1.3 } });
  }
  registry.register({ name: 'torch', hardness: 0, solid: false, light: 14, lightFilter: 0, render: 'cross' });
  registry.register({ name: 'rail', hardness: 0.7, solid: false, render: 'cross' });
  registry.register({ name: 'oak_door', hardness: 3, solid: false, render: 'custom' });
  return registry;
}

export const blocks = createDefaultRegistry();
export const BLOCK_COUNT = blocks.blockCount;
export const STATE_COUNT = blocks.stateCount;
export const AIR_STATE = 0;

export function requireBlock(name: string): BlockDefinition {
  return blocks.require(name);
}

export function require(name: string): BlockDefinition {
  return blocks.require(name);
}

export function defaultState(name: string): number {
  return blocks.require(name).defaultStateId;
}

export function stateOf(name: string, props: PropertyMap = {}): number {
  return blocks.stateOf(name, props);
}

export function state(stateId: number): BlockState {
  return blocks.state(stateId);
}

export function blockOf(stateId: number): BlockDefinition {
  return blocks.blockOf(stateId);
}

export function textureFor(stateId: number, face: BlockFace): string {
  return blocks.textureFor(stateId, face);
}