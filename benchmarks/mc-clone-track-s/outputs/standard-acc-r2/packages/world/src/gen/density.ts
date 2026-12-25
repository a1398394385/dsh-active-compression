import { PerlinNoise } from '@mc/math';

export type DensityAxis = 'x' | 'y' | 'z';

export interface ConstantNode {
  type: 'const';
  value: number;
}

export interface CoordNode {
  type: 'coord';
  axis: DensityAxis;
}

export interface Noise2DNode {
  type: 'noise2d';
  seed: number;
  scale: number;
}

export interface Noise3DNode {
  type: 'noise3d';
  seed: number;
  scale: number;
}

export interface ColumnNode {
  type: 'column';
  child: DensityNode;
}

export interface CacheNode {
  type: 'cache';
  child: DensityNode;
}

export interface OpNode {
  type: 'op';
  op: string;
  inputs: DensityNode[];
}

export type DensityNode =
  | ConstantNode
  | CoordNode
  | Noise2DNode
  | Noise3DNode
  | ColumnNode
  | CacheNode
  | OpNode;

const OP_ARITY: Record<string, number> = {
  add: 2,
  sub: 2,
  mul: 2,
  div: 2,
  min: 2,
  max: 2,
  clamp: 3,
  lerp: 3,
  neg: 1,
  abs: 1,
};

export function constant(value: number): ConstantNode {
  return { type: 'const', value };
}

export function coord(axis: DensityAxis): CoordNode {
  return { type: 'coord', axis };
}

export function noise2d(seed: number, scale: number): Noise2DNode {
  return { type: 'noise2d', seed, scale };
}

export function noise3d(seed: number, scale: number): Noise3DNode {
  return { type: 'noise3d', seed, scale };
}

export function column(child: DensityNode): ColumnNode {
  return { type: 'column', child };
}

export function cache(child: DensityNode): CacheNode {
  return { type: 'cache', child };
}

export function op(name: string, inputs: DensityNode[]): OpNode {
  return { type: 'op', op: name, inputs };
}

export function validateDensityNode(root: DensityNode): void {
  const visiting = new Set<object>();
  const visit = (node: DensityNode): void => {
    if (node === null || typeof node !== 'object') throw new Error('非法密度图结构: 节点不能为空');
    if (visiting.has(node)) throw new Error('非法密度图结构: 检测到循环引用');
    visiting.add(node);
    switch (node.type) {
      case 'const':
        if (typeof node.value !== 'number' || !Number.isFinite(node.value)) {
          throw new Error(`非法密度图结构: 常量必须为有限数值 (${String(node.value)})`);
        }
        break;
      case 'coord':
        if (node.axis !== 'x' && node.axis !== 'y' && node.axis !== 'z') {
          throw new Error(`非法密度图结构: 未知坐标轴 ${String(node.axis)}`);
        }
        break;
      case 'noise2d':
      case 'noise3d':
        if (typeof node.seed !== 'number' || typeof node.scale !== 'number') {
          throw new Error(`非法密度图结构: 噪声节点缺少 seed/scale`);
        }
        break;
      case 'column':
      case 'cache':
        if (!node.child) throw new Error(`非法密度图结构: ${node.type} 节点缺少子节点`);
        visit(node.child);
        break;
      case 'op': {
        const arity = OP_ARITY[node.op];
        if (arity === undefined) throw new Error(`非法密度图结构: 未知运算符 ${String(node.op)}`);
        if (!Array.isArray(node.inputs) || node.inputs.length !== arity) {
          throw new Error(`非法密度图结构: 运算符 ${node.op} 需要 ${arity} 个输入，实际 ${node.inputs?.length ?? 0}`);
        }
        for (const input of node.inputs) visit(input);
        break;
      }
      default:
        throw new Error(`非法密度图结构: 未知节点类型 ${String((node as { type?: unknown }).type)}`);
    }
    visiting.delete(node);
  };
  visit(root);
}

function applyOp(name: string, values: number[]): number {
  switch (name) {
    case 'add':
      return values[0]! + values[1]!;
    case 'sub':
      return values[0]! - values[1]!;
    case 'mul':
      return values[0]! * values[1]!;
    case 'div':
      return values[0]! / values[1]!;
    case 'min':
      return Math.min(values[0]!, values[1]!);
    case 'max':
      return Math.max(values[0]!, values[1]!);
    case 'clamp':
      return Math.min(values[2]!, Math.max(values[1]!, values[0]!));
    case 'lerp':
      return values[0]! + (values[1]! - values[0]!) * values[2]!;
    case 'neg':
      return -values[0]!;
    case 'abs':
      return Math.abs(values[0]!);
    default:
      throw new Error(`非法密度图结构: 未知运算符 ${name}`);
  }
}

let nextNodeId = 1;
const nodeIds = new WeakMap<object, number>();

function nodeId(node: object): number {
  let id = nodeIds.get(node);
  if (id === undefined) {
    id = nextNodeId++;
    nodeIds.set(node, id);
  }
  return id;
}

export interface CacheStats {
  hits: number;
  misses: number;
  hitRate: number;
}

export class DensityContext {
  private readonly noises = new Map<number, PerlinNoise>();
  private readonly columnCache = new Map<string, number>();
  private readonly pointCache = new Map<string, number>();
  hits = 0;
  misses = 0;

  constructor(readonly seed = 0) {}

  noise(seed: number): PerlinNoise {
    let instance = this.noises.get(seed);
    if (!instance) {
      instance = new PerlinNoise(seed >>> 0);
      this.noises.set(seed, instance);
    }
    return instance;
  }

  clearCache(): void {
    this.columnCache.clear();
    this.pointCache.clear();
    this.hits = 0;
    this.misses = 0;
  }

  get stats(): CacheStats {
    const total = this.hits + this.misses;
    return { hits: this.hits, misses: this.misses, hitRate: total === 0 ? 0 : this.hits / total };
  }

  eval(node: DensityNode, x: number, y: number, z: number): number {
    switch (node.type) {
      case 'const':
        return node.value;
      case 'coord':
        return node.axis === 'x' ? x : node.axis === 'y' ? y : z;
      case 'noise2d':
        return this.noise(node.seed).noise2(x * node.scale, z * node.scale);
      case 'noise3d':
        return this.noise(node.seed).noise3(x * node.scale, y * node.scale, z * node.scale);
      case 'column': {
        const key = `${nodeId(node)}:${x},${z}`;
        const cached = this.columnCache.get(key);
        if (cached !== undefined) {
          this.hits++;
          return cached;
        }
        this.misses++;
        const value = this.eval(node.child, x, 0, z);
        this.columnCache.set(key, value);
        return value;
      }
      case 'cache': {
        const key = `${nodeId(node)}:${x},${y},${z}`;
        const cached = this.pointCache.get(key);
        if (cached !== undefined) {
          this.hits++;
          return cached;
        }
        this.misses++;
        const value = this.eval(node.child, x, y, z);
        this.pointCache.set(key, value);
        return value;
      }
      case 'op': {
        const values: number[] = [];
        for (const input of node.inputs) values.push(this.eval(input, x, y, z));
        return applyOp(node.op, values);
      }
    }
  }
}

export function evaluateDensity(node: DensityNode, context: DensityContext, x: number, y: number, z: number): number {
  return context.eval(node, x, y, z);
}

export function foldConstants(root: DensityNode): DensityNode {
  validateDensityNode(root);
  const fold = (node: DensityNode): DensityNode => {
    switch (node.type) {
      case 'const':
      case 'coord':
      case 'noise2d':
      case 'noise3d':
        return node;
      case 'column': {
        const child = fold(node.child);
        return child.type === 'const' ? child : { type: 'column', child };
      }
      case 'cache': {
        const child = fold(node.child);
        return child.type === 'const' ? child : { type: 'cache', child };
      }
      case 'op': {
        const inputs = node.inputs.map(fold);
        if (inputs.every((input) => input.type === 'const')) {
          const value = applyOp(
            node.op,
            inputs.map((input) => (input as ConstantNode).value),
          );
          return { type: 'const', value };
        }
        return { type: 'op', op: node.op, inputs };
      }
    }
  };
  return fold(root);
}

export function nodeCount(root: DensityNode): number {
  switch (root.type) {
    case 'const':
      return 0;
    case 'coord':
    case 'noise2d':
    case 'noise3d':
      return 1;
    case 'column':
    case 'cache':
      return 1 + nodeCount(root.child);
    case 'op':
      return 1 + root.inputs.reduce((sum, input) => sum + nodeCount(input), 0);
  }
}

export function totalNodeCount(root: DensityNode): number {
  switch (root.type) {
    case 'const':
    case 'coord':
    case 'noise2d':
    case 'noise3d':
      return 1;
    case 'column':
    case 'cache':
      return 1 + totalNodeCount(root.child);
    case 'op':
      return 1 + root.inputs.reduce((sum, input) => sum + totalNodeCount(input), 0);
  }
}

export class DensityFunction {
  root: DensityNode;
  readonly context: DensityContext;

  constructor(root: DensityNode, readonly seed = 0) {
    validateDensityNode(root);
    this.root = root;
    this.context = new DensityContext(seed);
  }

  sample(x: number, y: number, z: number): number {
    return this.context.eval(this.root, x, y, z);
  }

  isDense(x: number, y: number, z: number): boolean {
    return this.sample(x, y, z) > 0;
  }

  fold(): this {
    this.root = foldConstants(this.root);
    return this;
  }

  get nodeCount(): number {
    return nodeCount(this.root);
  }

  get cacheStats(): CacheStats {
    return this.context.stats;
  }

  resetCache(): void {
    this.context.clearCache();
  }
}

export function terrainNoiseSeeds(seed: number): { continent: number; erosion: number; mountain: number; detail: number } {
  return {
    continent: (seed + 101) >>> 0,
    erosion: (seed + 211) >>> 0,
    mountain: (seed + 307) >>> 0,
    detail: (seed + 409) >>> 0,
  };
}

export function createTerrainDensityNode(seed: number): DensityNode {
  const seeds = terrainNoiseSeeds(seed);
  const continent = column(noise2d(seeds.continent, 0.002));
  const erosion = column(noise2d(seeds.erosion, 0.004));
  const mountain = column(noise2d(seeds.mountain, 0.008));
  const height = column(
    op('add', [
      op('add', [
        op('add', [constant(64), op('mul', [continent, constant(32)])]),
        op('mul', [erosion, constant(16)]),
      ]),
      op('mul', [mountain, constant(8)]),
    ]),
  );
  const detail = noise3d(seeds.detail, 0.03);
  return op('add', [
    op('div', [op('sub', [height, coord('y')]), constant(64)]),
    op('mul', [detail, constant(0.25)]),
  ]);
}

export function createTerrainDensity(seed: number): DensityFunction {
  return new DensityFunction(createTerrainDensityNode(seed), seed);
}
