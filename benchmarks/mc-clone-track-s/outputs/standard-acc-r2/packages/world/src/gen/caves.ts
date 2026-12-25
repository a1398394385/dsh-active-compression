import { floorDiv } from '@mc/math';

export const CAVE_CHEESE = 1;
export const CAVE_SPAGHETTI = 2;
export const CAVE_NOODLE = 4;
export const CAVE_GRID_STEP = 4;

function hashUnit(ix: number, iy: number, iz: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 1440662683) + seed) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 2147483647.5 - 1;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

export function valueNoise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const ux = smooth(x - ix);
  const uy = smooth(y - iy);
  const uz = smooth(z - iz);
  const c000 = hashUnit(ix, iy, iz, seed);
  const c100 = hashUnit(ix + 1, iy, iz, seed);
  const c010 = hashUnit(ix, iy + 1, iz, seed);
  const c110 = hashUnit(ix + 1, iy + 1, iz, seed);
  const c001 = hashUnit(ix, iy, iz + 1, seed);
  const c101 = hashUnit(ix + 1, iy, iz + 1, seed);
  const c011 = hashUnit(ix, iy + 1, iz + 1, seed);
  const c111 = hashUnit(ix + 1, iy + 1, iz + 1, seed);
  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

export const CHEESE_THRESHOLD = 0.34;
export const SPAGHETTI_THRESHOLD = 0.1;
export const NOODLE_THRESHOLD = 0.085;

const FIELD_COUNT = 5;

function computeNode(gx: number, gy: number, gz: number, seed: number): Float32Array {
  const values = new Float32Array(FIELD_COUNT);
  values[0] = valueNoise3(gx * 0.055, gy * 0.085, gz * 0.055, seed + 1109);
  values[1] = valueNoise3(gx * 0.075, gy * 0.045, gz * 0.075, seed + 1213);
  values[2] = valueNoise3(gx * 0.075, gy * 0.045, gz * 0.075, seed + 1217);
  values[3] = valueNoise3(gx * 0.11, gy * 0.075, gz * 0.11, seed + 1319);
  values[4] = valueNoise3(gx * 0.11, gy * 0.075, gz * 0.11, seed + 1327);
  return values;
}

function fieldsToMask(cheese: number, spagA: number, spagB: number, noodleA: number, noodleB: number): number {
  let mask = 0;
  if (cheese > CHEESE_THRESHOLD) mask |= CAVE_CHEESE;
  if (Math.abs(spagA) < SPAGHETTI_THRESHOLD && Math.abs(spagB) < SPAGHETTI_THRESHOLD) mask |= CAVE_SPAGHETTI;
  if (Math.abs(noodleA) < NOODLE_THRESHOLD && Math.abs(noodleB) < NOODLE_THRESHOLD) mask |= CAVE_NOODLE;
  return mask;
}

function sampleFromCorners(
  c000: Float32Array,
  c100: Float32Array,
  c010: Float32Array,
  c110: Float32Array,
  c001: Float32Array,
  c101: Float32Array,
  c011: Float32Array,
  c111: Float32Array,
  ux: number,
  uy: number,
  uz: number,
): Float32Array {
  const out = new Float32Array(FIELD_COUNT);
  for (let f = 0; f < FIELD_COUNT; f++) {
    const x00 = c000[f]! + (c100[f]! - c000[f]!) * ux;
    const x10 = c010[f]! + (c110[f]! - c010[f]!) * ux;
    const x01 = c001[f]! + (c101[f]! - c001[f]!) * ux;
    const x11 = c011[f]! + (c111[f]! - c011[f]!) * ux;
    const y0 = x00 + (x10 - x00) * uy;
    const y1 = x01 + (x11 - x01) * uy;
    out[f] = y0 + (y1 - y0) * uz;
  }
  return out;
}

function sampleScalar(
  c000: Float32Array,
  c100: Float32Array,
  c010: Float32Array,
  c110: Float32Array,
  c001: Float32Array,
  c101: Float32Array,
  c011: Float32Array,
  c111: Float32Array,
  field: number,
  ux: number,
  uy: number,
  uz: number,
): number {
  const x00 = c000[field]! + (c100[field]! - c000[field]!) * ux;
  const x10 = c010[field]! + (c110[field]! - c010[field]!) * ux;
  const x01 = c001[field]! + (c101[field]! - c001[field]!) * ux;
  const x11 = c011[field]! + (c111[field]! - c011[field]!) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

export class CaveChunkGrid {
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly nodesX: number;
  readonly nodesY: number;
  readonly nodesZ: number;
  private readonly nodes: Float32Array;

  constructor(originX: number, originZ: number, minY: number, maxY: number, seed: number) {
    this.originX = floorDiv(originX, CAVE_GRID_STEP) * CAVE_GRID_STEP;
    this.originZ = floorDiv(originZ, CAVE_GRID_STEP) * CAVE_GRID_STEP;
    this.originY = floorDiv(minY, CAVE_GRID_STEP) * CAVE_GRID_STEP;
    this.nodesX = 5;
    this.nodesZ = 5;
    this.nodesY = floorDiv(maxY - this.originY, CAVE_GRID_STEP) + 2;
    this.nodes = new Float32Array(this.nodesX * this.nodesY * this.nodesZ * FIELD_COUNT);
    for (let iy = 0; iy < this.nodesY; iy++) {
      const gy = this.originY + iy * CAVE_GRID_STEP;
      for (let ix = 0; ix < this.nodesX; ix++) {
        const gx = this.originX + ix * CAVE_GRID_STEP;
        for (let iz = 0; iz < this.nodesZ; iz++) {
          const gz = this.originZ + iz * CAVE_GRID_STEP;
          const values = computeNode(gx, gy, gz, seed);
          const base = ((iy * this.nodesX + ix) * this.nodesZ + iz) * FIELD_COUNT;
          this.nodes[base] = values[0]!;
          this.nodes[base + 1] = values[1]!;
          this.nodes[base + 2] = values[2]!;
          this.nodes[base + 3] = values[3]!;
          this.nodes[base + 4] = values[4]!;
        }
      }
    }
  }

  fieldsAt(x: number, y: number, z: number): Float32Array | null {
    if (y < this.originY || y >= this.originY + (this.nodesY - 1) * CAVE_GRID_STEP) return null;
    const gx = floorDiv(x - this.originX, CAVE_GRID_STEP);
    const gy = floorDiv(y - this.originY, CAVE_GRID_STEP);
    const gz = floorDiv(z - this.originZ, CAVE_GRID_STEP);
    if (gx < 0 || gx >= this.nodesX - 1 || gz < 0 || gz >= this.nodesZ - 1 || gy < 0 || gy >= this.nodesY - 1) return null;
    const fx = (x - (this.originX + gx * CAVE_GRID_STEP)) * 0.25;
    const fy = (y - (this.originY + gy * CAVE_GRID_STEP)) * 0.25;
    const fz = (z - (this.originZ + gz * CAVE_GRID_STEP)) * 0.25;
    const out = new Float32Array(FIELD_COUNT);
    this.sampleInto(x, y, z, gx, gy, gz, fx, fy, fz, out);
    return out;
  }

  private sampleInto(
    _x: number,
    _y: number,
    _z: number,
    gx: number,
    gy: number,
    gz: number,
    ux: number,
    uy: number,
    uz: number,
    out: Float32Array,
  ): void {
    const n = this.nodes;
    const nz = this.nodesZ;
    const nx = this.nodesX;
    const base = ((gy * nx + gx) * nz + gz) * FIELD_COUNT;
    const stepX = nz * FIELD_COUNT;
    const stepY = nx * nz * FIELD_COUNT;
    const b000 = base;
    const b100 = base + stepX;
    const b010 = base + stepY;
    const b110 = base + stepY + stepX;
    const b001 = base + FIELD_COUNT;
    const b101 = base + stepX + FIELD_COUNT;
    const b011 = base + stepY + FIELD_COUNT;
    const b111 = base + stepY + stepX + FIELD_COUNT;
    for (let f = 0; f < FIELD_COUNT; f++) {
      const c000 = n[b000 + f]!;
      const c100 = n[b100 + f]!;
      const c010 = n[b010 + f]!;
      const c110 = n[b110 + f]!;
      const c001 = n[b001 + f]!;
      const c101 = n[b101 + f]!;
      const c011 = n[b011 + f]!;
      const c111 = n[b111 + f]!;
      const x00 = c000 + (c100 - c000) * ux;
      const x10 = c010 + (c110 - c010) * ux;
      const x01 = c001 + (c101 - c001) * ux;
      const x11 = c011 + (c111 - c011) * ux;
      const y0 = x00 + (x10 - x00) * uy;
      const y1 = x01 + (x11 - x01) * uy;
      out[f] = y0 + (y1 - y0) * uz;
    }
  }

  maskAt(x: number, y: number, z: number): number {
    const dx = x - this.originX;
    const dz = z - this.originZ;
    const dy = y - this.originY;
    if (dx < 0 || dx >= 16 || dz < 0 || dz >= 16 || dy < 0) return 0;
    const gx = dx >> 2;
    const gy = dy >> 2;
    const gz = dz >> 2;
    if (gx >= this.nodesX - 1 || gz >= this.nodesZ - 1 || gy >= this.nodesY - 1) return 0;
    const ux = (dx & 3) * 0.25;
    const uy = (dy & 3) * 0.25;
    const uz = (dz & 3) * 0.25;
    const n = this.nodes;
    const nz = this.nodesZ;
    const nx = this.nodesX;
    const base = ((gy * nx + gx) * nz + gz) * FIELD_COUNT;
    const stepX = nz * FIELD_COUNT;
    const stepY = nx * nz * FIELD_COUNT;
    const b000 = base;
    const b100 = base + stepX;
    const b010 = base + stepY;
    const b110 = base + stepY + stepX;
    const b001 = base + FIELD_COUNT;
    const b101 = base + stepX + FIELD_COUNT;
    const b011 = base + stepY + FIELD_COUNT;
    const b111 = base + stepY + stepX + FIELD_COUNT;
    let mask = 0;
    for (let f = 0; f < FIELD_COUNT; f++) {
      const c000 = n[b000 + f]!;
      const c100 = n[b100 + f]!;
      const c010 = n[b010 + f]!;
      const c110 = n[b110 + f]!;
      const c001 = n[b001 + f]!;
      const c101 = n[b101 + f]!;
      const c011 = n[b011 + f]!;
      const c111 = n[b111 + f]!;
      const x00 = c000 + (c100 - c000) * ux;
      const x10 = c010 + (c110 - c010) * ux;
      const x01 = c001 + (c101 - c001) * ux;
      const x11 = c011 + (c111 - c011) * ux;
      const y0 = x00 + (x10 - x00) * uy;
      const y1 = x01 + (x11 - x01) * uy;
      const value = y0 + (y1 - y0) * uz;
      if (f === 0) {
        if (value > CHEESE_THRESHOLD) mask |= CAVE_CHEESE;
      } else if (f === 1) {
        if (Math.abs(value) < SPAGHETTI_THRESHOLD) mask |= 8;
      } else if (f === 2) {
        if (Math.abs(value) < SPAGHETTI_THRESHOLD && (mask & 8) !== 0) mask |= CAVE_SPAGHETTI;
        mask &= ~8;
      } else if (f === 3) {
        if (Math.abs(value) < NOODLE_THRESHOLD) mask |= 16;
      } else {
        if (Math.abs(value) < NOODLE_THRESHOLD && (mask & 16) !== 0) mask |= CAVE_NOODLE;
        mask &= ~16;
      }
    }
    return mask;
  }

  cheeseAt(x: number, y: number, z: number): number {
    const dx = x - this.originX;
    const dz = z - this.originZ;
    const dy = y - this.originY;
    if (dx < 0 || dx >= 16 || dz < 0 || dz >= 16 || dy < 0) return 0;
    const gx = dx >> 2;
    const gy = dy >> 2;
    const gz = dz >> 2;
    if (gx >= this.nodesX - 1 || gz >= this.nodesZ - 1 || gy >= this.nodesY - 1) return 0;
    const ux = (dx & 3) * 0.25;
    const uy = (dy & 3) * 0.25;
    const uz = (dz & 3) * 0.25;
    const n = this.nodes;
    const nz = this.nodesZ;
    const nx = this.nodesX;
    const base = ((gy * nx + gx) * nz + gz) * FIELD_COUNT;
    const stepX = nz * FIELD_COUNT;
    const stepY = nx * nz * FIELD_COUNT;
    const c000 = n[base]!;
    const c100 = n[base + stepX]!;
    const c010 = n[base + stepY]!;
    const c110 = n[base + stepY + stepX]!;
    const c001 = n[base + FIELD_COUNT]!;
    const c101 = n[base + stepX + FIELD_COUNT]!;
    const c011 = n[base + stepY + FIELD_COUNT]!;
    const c111 = n[base + stepY + stepX + FIELD_COUNT]!;
    const x00 = c000 + (c100 - c000) * ux;
    const x10 = c010 + (c110 - c010) * ux;
    const x01 = c001 + (c101 - c001) * ux;
    const x11 = c011 + (c111 - c011) * ux;
    const y0 = x00 + (x10 - x00) * uy;
    const y1 = x01 + (x11 - x01) * uy;
    return y0 + (y1 - y0) * uz;
  }
}


export class CaveSampler {
  readonly seed: number;
  private readonly nodeCache = new Map<number, Float32Array>();

  constructor(seed = 12345) {
    this.seed = seed >>> 0;
  }

  private nodeKey(gx: number, gy: number, gz: number): number {
    const bx = (gx >> 2) + 32768;
    const by = (gy >> 2) + 4096;
    const bz = (gz >> 2) + 32768;
    if (bx < 0 || bx > 65535 || by < 0 || by > 65535 || bz < 0 || bz > 65535) return NaN;
    return ((bx * 65536 + by) * 65536 + bz) * 1;
  }

  private nodeAtGrid(gx: number, gy: number, gz: number): Float32Array {
    const key = this.nodeKey(gx, gy, gz);
    if (Number.isNaN(key)) return computeNode(gx, gy, gz, this.seed);
    let node = this.nodeCache.get(key);
    if (!node) {
      node = computeNode(gx, gy, gz, this.seed);
      this.nodeCache.set(key, node);
    }
    return node;
  }

  caveTypes(x: number, y: number, z: number): number {
    const gx = floorDiv(x, CAVE_GRID_STEP) * CAVE_GRID_STEP;
    const gy = floorDiv(y, CAVE_GRID_STEP) * CAVE_GRID_STEP;
    const gz = floorDiv(z, CAVE_GRID_STEP) * CAVE_GRID_STEP;
    const ux = (x - gx) / CAVE_GRID_STEP;
    const uy = (y - gy) / CAVE_GRID_STEP;
    const uz = (z - gz) / CAVE_GRID_STEP;
    const values = sampleFromCorners(
      this.nodeAtGrid(gx, gy, gz),
      this.nodeAtGrid(gx + CAVE_GRID_STEP, gy, gz),
      this.nodeAtGrid(gx, gy + CAVE_GRID_STEP, gz),
      this.nodeAtGrid(gx + CAVE_GRID_STEP, gy + CAVE_GRID_STEP, gz),
      this.nodeAtGrid(gx, gy, gz + CAVE_GRID_STEP),
      this.nodeAtGrid(gx + CAVE_GRID_STEP, gy, gz + CAVE_GRID_STEP),
      this.nodeAtGrid(gx, gy + CAVE_GRID_STEP, gz + CAVE_GRID_STEP),
      this.nodeAtGrid(gx + CAVE_GRID_STEP, gy + CAVE_GRID_STEP, gz + CAVE_GRID_STEP),
      ux,
      uy,
      uz,
    );
    return fieldsToMask(values[0]!, values[1]!, values[2]!, values[3]!, values[4]!);
  }

  chunkGrid(cx: number, cz: number, minY: number, maxY: number): CaveChunkGrid {
    return new CaveChunkGrid(cx * 16, cz * 16, minY, maxY, this.seed);
  }
}