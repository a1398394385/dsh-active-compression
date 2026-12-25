import { SEA_LEVEL } from "@mc/core";
import { PerlinNoise, SimplexNoise } from "@mc/math";

export type DensityAxis = "x" | "y" | "z";
export type NoiseAlgorithm = "perlin" | "simplex";

export type DensityNode =
  | { type: "constant"; value: number }
  | { type: "coord"; axis: DensityAxis; scale?: number; offset?: number }
  | {
      type: "noise2d";
      seed: number;
      frequency: number;
      algorithm?: NoiseAlgorithm;
      kind?: string;
    }
  | {
      type: "noise3d";
      seed: number;
      frequency: number;
      algorithm?: NoiseAlgorithm;
      kind?: string;
    }
  | { type: "add"; left: DensityNode; right: DensityNode }
  | { type: "sub"; left: DensityNode; right: DensityNode }
  | { type: "mul"; left: DensityNode; right: DensityNode }
  | { type: "min"; left: DensityNode; right: DensityNode }
  | { type: "max"; left: DensityNode; right: DensityNode }
  | { type: "clamp"; input: DensityNode; min: number; max: number }
  | { type: "cache"; input: DensityNode };

export interface EvalContext {
  cache: Map<string, number>;
  hits: number;
  misses: number;
}

export function createEvalContext(): EvalContext {
  return { cache: new Map<string, number>(), hits: 0, misses: 0 };
}

export function resetEvalContext(ctx: EvalContext): void {
  ctx.cache.clear();
  ctx.hits = 0;
  ctx.misses = 0;
}

export function cacheHitRate(ctx: EvalContext): number {
  const lookups = ctx.hits + ctx.misses;
  return lookups === 0 ? 0 : ctx.hits / lookups;
}

const nodeIds = new WeakMap<object, number>();
let nextNodeId = 1;

function nodeId(node: object): number {
  let id = nodeIds.get(node);
  if (id === undefined) {
    id = nextNodeId++;
    nodeIds.set(node, id);
  }
  return id;
}

const depsCache = new WeakMap<object, number>();

function nodeDeps(node: DensityNode): number {
  const cached = depsCache.get(node);
  if (cached !== undefined) return cached;
  let deps = 0;
  switch (node.type) {
    case "constant":
      deps = 0;
      break;
    case "coord":
      deps = node.axis === "x" ? 1 : node.axis === "y" ? 2 : 4;
      break;
    case "noise2d":
      deps = 1 | 4;
      break;
    case "noise3d":
      deps = 1 | 2 | 4;
      break;
    case "add":
    case "sub":
    case "mul":
    case "min":
    case "max":
      deps = nodeDeps(node.left) | nodeDeps(node.right);
      break;
    case "clamp":
    case "cache":
      deps = nodeDeps(node.input);
      break;
  }
  depsCache.set(node, deps);
  return deps;
}

type AnyNoise = PerlinNoise | SimplexNoise;
const noiseCache = new WeakMap<object, AnyNoise>();

function getNoise(node: Extract<DensityNode, { type: "noise2d" | "noise3d" }>): AnyNoise {
  let instance = noiseCache.get(node);
  if (!instance) {
    instance = node.algorithm === "simplex" ? new SimplexNoise(node.seed) : new PerlinNoise(node.seed);
    noiseCache.set(node, instance);
  }
  return instance;
}

function validateDepth(depth: number): void {
  if (depth > 64) throw new Error("非法密度图：节点嵌套过深（>64）");
}

export function validateDensityNode(
  node: unknown,
  stack = new Set<object>(),
  validated = new WeakSet<object>(),
  depth = 0,
): void {
  validateDepth(depth);
  if (node === null || typeof node !== "object") {
    throw new Error("非法密度图：节点必须为对象");
  }
  if (validated.has(node)) return;
  if (stack.has(node)) throw new Error("非法密度图：检测到循环引用");
  stack.add(node);
  const n = node as Record<string, unknown>;
  const type = n.type;
  if (typeof type !== "string") throw new Error("非法密度图：节点缺少 type");
  switch (type) {
    case "constant":
      if (typeof n.value !== "number" || !Number.isFinite(n.value)) {
        throw new Error("非法密度图：常量必须为有限数");
      }
      break;
    case "coord":
      if (n.axis !== "x" && n.axis !== "y" && n.axis !== "z") {
        throw new Error(`非法密度图：坐标轴非法 ${String(n.axis)}`);
      }
      if (n.scale !== undefined && (typeof n.scale !== "number" || !Number.isFinite(n.scale))) {
        throw new Error("非法密度图：坐标缩放必须为有限数");
      }
      if (n.offset !== undefined && (typeof n.offset !== "number" || !Number.isFinite(n.offset))) {
        throw new Error("非法密度图：坐标偏移必须为有限数");
      }
      break;
    case "noise2d":
    case "noise3d":
      if (typeof n.seed !== "number" || !Number.isInteger(n.seed)) {
        throw new Error("非法密度图：噪声种子必须为整数");
      }
      if (typeof n.frequency !== "number" || !Number.isFinite(n.frequency) || n.frequency <= 0) {
        throw new Error("非法密度图：噪声频率必须为正有限数");
      }
      if (n.algorithm !== undefined && n.algorithm !== "perlin" && n.algorithm !== "simplex") {
        throw new Error(`非法密度图：未知噪声算法 ${String(n.algorithm)}`);
      }
      break;
    case "add":
    case "sub":
    case "mul":
    case "min":
    case "max":
      if (n.left === undefined || n.right === undefined) {
        throw new Error("非法密度图：二元运算缺少子节点");
      }
      validateDensityNode(n.left, stack, validated, depth + 1);
      validateDensityNode(n.right, stack, validated, depth + 1);
      break;
    case "clamp":
      if (n.input === undefined) throw new Error("非法密度图：clamp 缺少输入节点");
      if (
        typeof n.min !== "number" ||
        typeof n.max !== "number" ||
        !Number.isFinite(n.min) ||
        !Number.isFinite(n.max) ||
        n.min > n.max
      ) {
        throw new Error("非法密度图：clamp 上下界非法");
      }
      validateDensityNode(n.input, stack, validated, depth + 1);
      break;
    case "cache":
      if (n.input === undefined) throw new Error("非法密度图：cache 缺少输入节点");
      validateDensityNode(n.input, stack, validated, depth + 1);
      break;
    default:
      throw new Error(`非法密度图：未知节点类型 ${type}`);
  }
  stack.delete(node);
  validated.add(node);
}

export function evaluateDensity(
  node: DensityNode,
  ctx: EvalContext,
  x: number,
  y: number,
  z: number,
): number {
  const cacheable = node.type === "noise2d" || node.type === "noise3d" || node.type === "cache";
  let key: string | null = null;
  if (cacheable) {
    const deps = nodeDeps(node);
    key = `${nodeId(node)}|${deps & 1 ? x : ""}|${deps & 2 ? y : ""}|${deps & 4 ? z : ""}`;
    const cached = ctx.cache.get(key);
    if (cached !== undefined) {
      ctx.hits++;
      return cached;
    }
    ctx.misses++;
  }
  let value: number;
  switch (node.type) {
    case "constant":
      value = node.value;
      break;
    case "coord": {
      const raw = node.axis === "x" ? x : node.axis === "y" ? y : z;
      value = raw * (node.scale ?? 1) + (node.offset ?? 0);
      break;
    }
    case "noise2d": {
      const n = getNoise(node);
      value = n.noise2(x * node.frequency, z * node.frequency);
      break;
    }
    case "noise3d": {
      const n = getNoise(node);
      value = n.noise3(x * node.frequency, y * node.frequency, z * node.frequency);
      break;
    }
    case "add":
      value = evaluateDensity(node.left, ctx, x, y, z) + evaluateDensity(node.right, ctx, x, y, z);
      break;
    case "sub":
      value = evaluateDensity(node.left, ctx, x, y, z) - evaluateDensity(node.right, ctx, x, y, z);
      break;
    case "mul":
      value = evaluateDensity(node.left, ctx, x, y, z) * evaluateDensity(node.right, ctx, x, y, z);
      break;
    case "min": {
      const left = evaluateDensity(node.left, ctx, x, y, z);
      const right = evaluateDensity(node.right, ctx, x, y, z);
      value = Math.min(left, right);
      break;
    }
    case "max": {
      const left = evaluateDensity(node.left, ctx, x, y, z);
      const right = evaluateDensity(node.right, ctx, x, y, z);
      value = Math.max(left, right);
      break;
    }
    case "clamp": {
      const input = evaluateDensity(node.input, ctx, x, y, z);
      value = Math.min(node.max, Math.max(node.min, input));
      break;
    }
    case "cache":
      value = evaluateDensity(node.input, ctx, x, y, z);
      break;
  }
  if (key !== null) ctx.cache.set(key, value);
  return value;
}

export function countNodes(node: DensityNode): number {
  switch (node.type) {
    case "constant":
      return 0;
    case "coord":
    case "noise2d":
    case "noise3d":
      return 1;
    case "add":
    case "sub":
    case "mul":
    case "min":
    case "max":
      return 1 + countNodes(node.left) + countNodes(node.right);
    case "clamp":
    case "cache":
      return 1 + countNodes(node.input);
  }
}

function applyBinary(type: "add" | "sub" | "mul" | "min" | "max", a: number, b: number): number {
  switch (type) {
    case "add":
      return a + b;
    case "sub":
      return a - b;
    case "mul":
      return a * b;
    case "min":
      return Math.min(a, b);
    case "max":
      return Math.max(a, b);
  }
}

export function foldConstants(node: DensityNode): DensityNode {
  switch (node.type) {
    case "constant":
    case "coord":
    case "noise2d":
    case "noise3d":
      return node;
    case "add":
    case "sub":
    case "mul":
    case "min":
    case "max": {
      const left = foldConstants(node.left);
      const right = foldConstants(node.right);
      if (left.type === "constant" && right.type === "constant") {
        return { type: "constant", value: applyBinary(node.type, left.value, right.value) };
      }
      return { type: node.type, left, right };
    }
    case "clamp": {
      const input = foldConstants(node.input);
      if (input.type === "constant") {
        return {
          type: "constant",
          value: Math.min(node.max, Math.max(node.min, input.value)),
        };
      }
      return { type: "clamp", input, min: node.min, max: node.max };
    }
    case "cache": {
      const input = foldConstants(node.input);
      if (input.type === "constant") return input;
      return { type: "cache", input };
    }
  }
}

export interface DensityGraphOptions {
  fold?: boolean;
}

export class DensityGraph {
  readonly root: DensityNode;
  readonly nodeCount: number;

  constructor(root: DensityNode, options: DensityGraphOptions = {}) {
    validateDensityNode(root);
    this.root = options.fold === false ? root : foldConstants(root);
    this.nodeCount = countNodes(this.root);
  }

  createContext(): EvalContext {
    return createEvalContext();
  }

  evaluate(x: number, y: number, z: number, ctx?: EvalContext): number {
    return evaluateDensity(this.root, ctx ?? createEvalContext(), x, y, z);
  }

  sample(x: number, y: number, z: number, ctx?: EvalContext): number {
    return this.evaluate(x, y, z, ctx);
  }

  isDense(x: number, y: number, z: number, ctx?: EvalContext, threshold = 0): boolean {
    return this.evaluate(x, y, z, ctx) > threshold;
  }
}

const CONST = (value: number): DensityNode => ({ type: "constant", value });
const ADD = (left: DensityNode, right: DensityNode): DensityNode => ({ type: "add", left, right });
const SUB = (left: DensityNode, right: DensityNode): DensityNode => ({ type: "sub", left, right });
const MUL = (left: DensityNode, right: DensityNode): DensityNode => ({ type: "mul", left, right });
const MAX = (left: DensityNode, right: DensityNode): DensityNode => ({ type: "max", left, right });

export const TERRAIN_FORMULA = {
  contSaltA: 0x11,
  contFreqA: 0.004,
  contAmpA: 1.8,
  contSaltB: 0x12,
  contFreqB: 0.012,
  contAmpB: 0.35,
  erosionSalt: 0x21,
  erosionFreq: 0.005,
  erosionAmp: 1.4,
  erosionOffset: -0.1,
  mountainSaltA: 0x31,
  mountainFreqA: 0.007,
  mountainAmpA: 1.5,
  mountainSaltB: 0x32,
  mountainFreqB: 0.02,
  mountainAmpB: 0.25,
  fineSalt: 0x41,
  fineFreq: 0.05,
  fineAmp: 2,
  densitySalt: 0x51,
  densityFreq: 0.03,
  densityAmp: 4,
  heightContAmp: 26,
  heightErosionAmp: 11,
  heightMountainAmp: 110,
} as const;

export function terrainNoiseSeed(seed: number, salt: number): number {
  return (Math.imul(seed >>> 0, 0x9e3779b1) ^ salt) >>> 0;
}

export interface TerrainDensityFactors {
  continentalness: DensityNode;
  erosion: DensityNode;
  mountain: DensityNode;
  height: DensityNode;
  density3d: DensityNode;
}

export function createTerrainDensityNodes(seed: number): TerrainDensityFactors {
  const f = TERRAIN_FORMULA;
  const n2 = (salt: number, frequency: number): DensityNode => ({
    type: "noise2d",
    seed: terrainNoiseSeed(seed, salt),
    frequency,
    algorithm: "perlin",
  });
  const continentalness = ADD(
    MUL(n2(f.contSaltA, f.contFreqA), CONST(f.contAmpA)),
    MUL(n2(f.contSaltB, f.contFreqB), CONST(f.contAmpB)),
  );
  const erosion = ADD(
    MUL(n2(f.erosionSalt, f.erosionFreq), CONST(f.erosionAmp)),
    CONST(f.erosionOffset),
  );
  const mountain = MAX(
    CONST(0),
    ADD(
      MUL(n2(f.mountainSaltA, f.mountainFreqA), CONST(f.mountainAmpA)),
      MUL(n2(f.mountainSaltB, f.mountainFreqB), CONST(f.mountainAmpB)),
    ),
  );
  const base = ADD(CONST(SEA_LEVEL), MUL(continentalness, CONST(f.heightContAmp)));
  const withErosion = ADD(base, MUL(erosion, CONST(f.heightErosionAmp)));
  const withMountain = ADD(
    MUL(mountain, CONST(f.heightMountainAmp)),
    MUL(n2(f.fineSalt, f.fineFreq), CONST(f.fineAmp)),
  );
  const height = ADD(withErosion, withMountain);
  const density3d = ADD(
    SUB(height, { type: "coord", axis: "y" }),
    MUL(
      {
        type: "noise3d",
        seed: terrainNoiseSeed(seed, f.densitySalt),
        frequency: f.densityFreq,
        algorithm: "simplex",
      },
      CONST(f.densityAmp),
    ),
  );
  return { continentalness, erosion, mountain, height, density3d };
}

export class TerrainDensitySampler {
  readonly seed: number;
  readonly factors: TerrainDensityFactors;
  readonly heightGraph: DensityGraph;
  readonly densityGraph: DensityGraph;
  private lastContext: EvalContext | null = null;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.factors = createTerrainDensityNodes(this.seed);
    this.heightGraph = new DensityGraph(this.factors.height);
    this.densityGraph = new DensityGraph(this.factors.density3d);
  }

  createContext(): EvalContext {
    return createEvalContext();
  }

  markContext(ctx: EvalContext): void {
    this.lastContext = ctx;
  }

  lastCacheHitRate(): number {
    return this.lastContext ? cacheHitRate(this.lastContext) : 0;
  }

  lastCacheStats(): { hits: number; misses: number; hitRate: number } {
    const ctx = this.lastContext;
    if (!ctx) return { hits: 0, misses: 0, hitRate: 0 };
    return { hits: ctx.hits, misses: ctx.misses, hitRate: cacheHitRate(ctx) };
  }

  sampleHeight(x: number, z: number, ctx?: EvalContext): number {
    return this.heightGraph.sample(x, 0, z, ctx);
  }

  sampleDensity(x: number, y: number, z: number, ctx?: EvalContext): number {
    return this.densityGraph.sample(x, y, z, ctx);
  }

  isDense(x: number, y: number, z: number, ctx?: EvalContext, threshold = 0): boolean {
    return this.densityGraph.isDense(x, y, z, ctx, threshold);
  }
}
