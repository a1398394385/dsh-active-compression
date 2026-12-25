// 密度函数图：节点类型、求值上下文、噪声叶缓存与常量折叠。

import { PerlinNoise, fbm2, fbm3 } from '@mc/math';

export type DensityNoiseKind = 'continentalness' | 'erosion' | 'terrainness' | 'temperature' | 'humidity' | 'weirdness' | 'detail' | 'cheese' | 'spaghetti' | 'noodle' | 'canyon';

const TWO_D_NOISE_KINDS: readonly DensityNoiseKind[] = [
  'continentalness', 'erosion', 'terrainness', 'temperature', 'humidity', 'weirdness',
];

export interface DensityConstantNode { type: 'constant'; value: number; }
export interface DensityNoiseNode { type: 'noise'; kind: DensityNoiseKind; frequency: number; amplitude: number; octaves: number; salt: number; }
export interface DensityCoordinateNode { type: 'coordinate'; axis: 'x' | 'y' | 'z'; }
export interface DensityBinaryNode { type: 'add' | 'sub' | 'mul' | 'min' | 'max'; left: DensityNode; right: DensityNode; }
export interface DensityClampNode { type: 'clamp'; input: DensityNode; min: number; max: number; }
export interface DensityAbsNode { type: 'abs'; input: DensityNode; }
export interface DensitySmoothstepNode { type: 'smoothstep'; input: DensityNode; edge0: number; edge1: number; }

export type DensityNode =
  | DensityConstantNode | DensityNoiseNode | DensityCoordinateNode
  | DensityBinaryNode | DensityClampNode | DensityAbsNode | DensitySmoothstepNode;

export interface DensityNoiseOptions {
  frequency?: number;
  amplitude?: number;
  octaves?: number;
  salt?: number;
}

export function densityConstant(value: number): DensityConstantNode { return { type: 'constant', value }; }
export function densityNoise(kind: DensityNoiseKind, options: DensityNoiseOptions = {}): DensityNoiseNode {
  return {
    type: 'noise',
    kind,
    frequency: options.frequency ?? 0.01,
    amplitude: options.amplitude ?? 1,
    octaves: options.octaves ?? 1,
    salt: options.salt ?? 0,
  };
}
export function densityCoordinate(axis: 'x' | 'y' | 'z'): DensityCoordinateNode { return { type: 'coordinate', axis }; }
export function densityAdd(left: DensityNode, right: DensityNode): DensityBinaryNode { return { type: 'add', left, right }; }
export function densitySub(left: DensityNode, right: DensityNode): DensityBinaryNode { return { type: 'sub', left, right }; }
export function densityMul(left: DensityNode, right: DensityNode): DensityBinaryNode { return { type: 'mul', left, right }; }
export function densityMin(left: DensityNode, right: DensityNode): DensityBinaryNode { return { type: 'min', left, right }; }
export function densityMax(left: DensityNode, right: DensityNode): DensityBinaryNode { return { type: 'max', left, right }; }
export function densityClamp(input: DensityNode, min: number, max: number): DensityClampNode { return { type: 'clamp', input, min, max }; }
export function densityAbs(input: DensityNode): DensityAbsNode { return { type: 'abs', input }; }
export function densitySmoothstep(input: DensityNode, edge0: number, edge1: number): DensitySmoothstepNode { return { type: 'smoothstep', input, edge0, edge1 }; }

function isValidNoiseKind(kind: unknown): kind is DensityNoiseKind {
  return typeof kind === 'string' && (TWO_D_NOISE_KINDS as readonly string[]).includes(kind) ||
    kind === 'detail' || kind === 'cheese' || kind === 'spaghetti' || kind === 'noodle' || kind === 'canyon';
}

export function validateDensityNode(node: unknown, path = 'root'): void {
  if (typeof node !== 'object' || node === null) throw new Error(`非法密度节点: ${path} 必须为对象`);
  const n = node as Record<string, unknown>;
  const type = n.type;
  if (typeof type !== 'string') throw new Error(`非法密度节点: ${path} 缺少 type 字段`);
  switch (type) {
    case 'constant':
      if (typeof n.value !== 'number' || !Number.isFinite(n.value)) throw new Error(`常量节点值必须为有限数: ${path}`);
      return;
    case 'noise':
      if (!isValidNoiseKind(n.kind)) throw new Error(`未知噪声类型: ${String(n.kind)}`);
      if (typeof n.frequency !== 'number' || !Number.isFinite(n.frequency) || n.frequency <= 0) throw new Error(`噪声节点 frequency 必须为正数: ${path}`);
      if (typeof n.amplitude !== 'number' || !Number.isFinite(n.amplitude)) throw new Error(`噪声节点 amplitude 必须为有限数: ${path}`);
      if (typeof n.octaves !== 'number' || !Number.isInteger(n.octaves) || n.octaves <= 0) throw new Error(`噪声节点 octaves 必须为正整数: ${path}`);
      if (typeof n.salt !== 'number' || !Number.isFinite(n.salt)) throw new Error(`噪声节点 salt 必须为有限数: ${path}`);
      return;
    case 'coordinate':
      if (n.axis !== 'x' && n.axis !== 'y' && n.axis !== 'z') throw new Error(`非法坐标轴: ${String(n.axis)}`);
      return;
    case 'add': case 'sub': case 'mul': case 'min': case 'max':
      if (n.left === undefined || n.right === undefined) throw new Error(`密度节点 ${type} 缺少子节点: ${path}`);
      validateDensityNode(n.left, `${path}.left`);
      validateDensityNode(n.right, `${path}.right`);
      return;
    case 'clamp':
      if (n.input === undefined) throw new Error(`clamp 节点缺少 input 子节点: ${path}`);
      if (typeof n.min !== 'number' || !Number.isFinite(n.min) || typeof n.max !== 'number' || !Number.isFinite(n.max)) throw new Error(`clamp 节点 min/max 必须为有限数: ${path}`);
      if (n.min > n.max) throw new Error(`clamp 节点参数非法: min 不能大于 max: ${path}`);
      validateDensityNode(n.input, `${path}.input`);
      return;
    case 'abs':
      if (n.input === undefined) throw new Error(`abs 节点缺少 input 子节点: ${path}`);
      validateDensityNode(n.input, `${path}.input`);
      return;
    case 'smoothstep':
      if (n.input === undefined) throw new Error(`smoothstep 节点缺少 input 子节点: ${path}`);
      if (typeof n.edge0 !== 'number' || !Number.isFinite(n.edge0) || typeof n.edge1 !== 'number' || !Number.isFinite(n.edge1)) throw new Error(`smoothstep 节点 edge 必须为有限数: ${path}`);
      if (n.edge0 >= n.edge1) throw new Error(`smoothstep 节点参数非法: edge0 必须小于 edge1: ${path}`);
      validateDensityNode(n.input, `${path}.input`);
      return;
    default:
      throw new Error(`非法密度节点类型: ${type}`);
  }
}

function hashKind(kind: DensityNoiseKind): number {
  let hash = 2166136261;
  for (let i = 0; i < kind.length; i++) {
    hash = Math.imul(hash ^ kind.charCodeAt(i), 16777619) >>> 0;
  }
  return hash >>> 0;
}

export function createDensityNoiseInstance(seed: number, kind: DensityNoiseKind, salt: number): PerlinNoise {
  const mixed = (Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(hashKind(kind), 0xc2b2ae35) ^ Math.imul(salt | 0, 0x27d4eb2f)) >>> 0;
  return new PerlinNoise(mixed);
}

export class DensityCache {
  readonly values = new Map<string, number>();
  hits = 0;
  misses = 0;

  get size(): number { return this.values.size; }
  get hitRate(): number {
    const total = this.hits + this.misses;
    return total === 0 ? 0 : this.hits / total;
  }

  clear(): void {
    this.values.clear();
    this.hits = 0;
    this.misses = 0;
  }
}

let nextGraphId = 1;

interface CompiledNoise { is2D: boolean; noise: PerlinNoise; frequency: number; amplitude: number; octaves: number; }

export class DensityGraph {
  readonly seed: number;
  readonly root: DensityNode;
  private readonly graphId: number;
  private readonly compiled = new Map<DensityNode, CompiledNoise>();
  private readonly nodeIds = new Map<DensityNode, number>();
  private nextNodeId = 1;

  constructor(root: DensityNode, seed = 0) {
    validateDensityNode(root);
    this.seed = seed;
    this.root = root;
    this.graphId = nextGraphId++;
    this.compile(root);
  }

  private compile(node: DensityNode): void {
    if (this.nodeIds.has(node)) return;
    this.nodeIds.set(node, this.nextNodeId++);
    if (node.type === 'noise') {
      this.compiled.set(node, {
        is2D: (TWO_D_NOISE_KINDS as readonly string[]).includes(node.kind),
        noise: createDensityNoiseInstance(this.seed, node.kind, node.salt),
        frequency: node.frequency,
        amplitude: node.amplitude,
        octaves: node.octaves,
      });
      return;
    }
    if (node.type === 'add' || node.type === 'sub' || node.type === 'mul' || node.type === 'min' || node.type === 'max') {
      this.compile(node.left);
      this.compile(node.right);
    } else if (node.type === 'clamp' || node.type === 'abs' || node.type === 'smoothstep') {
      this.compile(node.input);
    }
  }

  get nodeCount(): number {
    return this.countNodes(this.root);
  }

  private countNodes(node: DensityNode): number {
    if (node.type === 'constant') return 0;
    if (node.type === 'add' || node.type === 'sub' || node.type === 'mul' || node.type === 'min' || node.type === 'max') {
      return 1 + this.countNodes(node.left) + this.countNodes(node.right);
    }
    if (node.type === 'clamp' || node.type === 'abs' || node.type === 'smoothstep') return 1 + this.countNodes(node.input);
    return 1;
  }

  private noiseValue(node: DensityNoiseNode, x: number, y: number, z: number): number {
    const info = this.compiled.get(node);
    if (!info) throw new Error('密度图噪声节点未编译');
    if (info.is2D) {
      const nx = x * info.frequency;
      const nz = z * info.frequency;
      return fbm2(info.noise, nx, nz, info.octaves) * info.amplitude;
    }
    const nx = x * info.frequency;
    const ny = y * info.frequency;
    const nz = z * info.frequency;
    return fbm3(info.noise, nx, ny, nz, info.octaves) * info.amplitude;
  }

  private evalNode(node: DensityNode, x: number, y: number, z: number, cache?: DensityCache): number {
    if (node.type === 'constant') return node.value;
    if (node.type === 'coordinate') return node.axis === 'x' ? x : node.axis === 'y' ? y : z;
    if (node.type === 'noise') {
      if (cache) {
        const info = this.compiled.get(node);
        const id = this.nodeIds.get(node);
        const key = info?.is2D
          ? `${this.graphId}:${id}:${x}:${z}`
          : `${this.graphId}:${id}:${x}:${y}:${z}`;
        const cached = cache.values.get(key);
        if (cached !== undefined) {
          cache.hits++;
          return cached;
        }
        cache.misses++;
        const value = this.noiseValue(node, x, y, z);
        cache.values.set(key, value);
        return value;
      }
      return this.noiseValue(node, x, y, z);
    }
    if (node.type === 'add') return this.evalNode(node.left, x, y, z, cache) + this.evalNode(node.right, x, y, z, cache);
    if (node.type === 'sub') return this.evalNode(node.left, x, y, z, cache) - this.evalNode(node.right, x, y, z, cache);
    if (node.type === 'mul') return this.evalNode(node.left, x, y, z, cache) * this.evalNode(node.right, x, y, z, cache);
    if (node.type === 'min') return Math.min(this.evalNode(node.left, x, y, z, cache), this.evalNode(node.right, x, y, z, cache));
    if (node.type === 'max') return Math.max(this.evalNode(node.left, x, y, z, cache), this.evalNode(node.right, x, y, z, cache));
    if (node.type === 'clamp') {
      const value = this.evalNode(node.input, x, y, z, cache);
      return Math.min(node.max, Math.max(node.min, value));
    }
    if (node.type === 'abs') return Math.abs(this.evalNode(node.input, x, y, z, cache));
    if (node.type === 'smoothstep') {
      const value = this.evalNode(node.input, x, y, z, cache);
      const t = Math.min(1, Math.max(0, (value - node.edge0) / (node.edge1 - node.edge0)));
      return t * t * (3 - 2 * t);
    }
    throw new Error('非法密度节点类型');
  }

  sample(x: number, y: number, z: number, cache?: DensityCache): number {
    return this.evalNode(this.root, x, y, z, cache);
  }

  isDense(x: number, y: number, z: number, threshold = 0, cache?: DensityCache): boolean {
    return this.sample(x, y, z, cache) > threshold;
  }

  fold(): DensityGraph {
    const folded = foldDensityNode(this.root);
    return new DensityGraph(folded, this.seed);
  }
}

export function foldDensityNode(node: DensityNode): DensityNode {
  if (node.type === 'add' || node.type === 'sub' || node.type === 'mul' || node.type === 'min' || node.type === 'max') {
    const left = foldDensityNode(node.left);
    const right = foldDensityNode(node.right);
    if (left.type === 'constant' && right.type === 'constant') {
      switch (node.type) {
        case 'add': return densityConstant(left.value + right.value);
        case 'sub': return densityConstant(left.value - right.value);
        case 'mul': return densityConstant(left.value * right.value);
        case 'min': return densityConstant(Math.min(left.value, right.value));
        case 'max': return densityConstant(Math.max(left.value, right.value));
      }
    }
    return { ...node, left, right };
  }
  if (node.type === 'clamp') {
    const input = foldDensityNode(node.input);
    if (input.type === 'constant') return densityConstant(Math.min(node.max, Math.max(node.min, input.value)));
    return { ...node, input };
  }
  if (node.type === 'abs') {
    const input = foldDensityNode(node.input);
    if (input.type === 'constant') return densityConstant(Math.abs(input.value));
    return { ...node, input };
  }
  if (node.type === 'smoothstep') {
    const input = foldDensityNode(node.input);
    if (input.type === 'constant') {
      const t = Math.min(1, Math.max(0, (input.value - node.edge0) / (node.edge1 - node.edge0)));
      return densityConstant(t * t * (3 - 2 * t));
    }
    return { ...node, input };
  }
  return node;
}

export function createTerrainDensityGraph(seed: number): DensityGraph {
  const continental = densityNoise('continentalness', { frequency: 0.0035, amplitude: 95, octaves: 3, salt: 1 });
  const erosion = densityNoise('erosion', { frequency: 0.005, amplitude: 36, octaves: 2, salt: 2 });
  const terrain = densityNoise('terrainness', { frequency: 0.006, amplitude: 52, octaves: 2, salt: 3 });
  const temperature = densityNoise('temperature', { frequency: 0.01, amplitude: 5, octaves: 2, salt: 4 });
  const humidity = densityNoise('humidity', { frequency: 0.01, amplitude: 5, octaves: 2, salt: 5 });
  const weirdness = densityNoise('weirdness', { frequency: 0.012, amplitude: 8, octaves: 2, salt: 6 });
  const detail = densityNoise('detail', { frequency: 0.02, amplitude: 13, octaves: 2, salt: 7 });
  const base = densityAdd(
    densityAdd(
      densityAdd(
        densityAdd(
          densityAdd(densityAdd(continental, erosion), terrain),
          temperature,
        ),
        densityMul(humidity, densityConstant(-1)),
      ),
      weirdness,
    ),
    densityConstant(88),
  );
  const height = densitySub(base, densityCoordinate('y'));
  const root = densityAdd(height, detail);
  return new DensityGraph(root, seed);
}