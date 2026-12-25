import { blockOf, state } from '@mc/core';
import type { Section } from '@mc/world';
import { getDefaultAtlas, type TextureAtlas } from './atlas';

export type MeshChannel = 'opaque' | 'cutout' | 'semi';
export type FaceName = 'up' | 'down' | 'north' | 'south' | 'east' | 'west';

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  tileUvs: Float32Array;
  tileRects: Float32Array;
  lights: Float32Array;
  ao: Uint8Array;
  indices: Uint32Array;
  quads: number;
  vertices: number;
}

export interface SectionMesh {
  sectionIndex: number;
  channels: Record<MeshChannel, MeshData>;
  quads: number;
  faces: number;
  skyLightMax: number;
  vertexLightSum: number;
  opaqueQuads: number;
}

export interface MeshOptions {
  atlas?: TextureAtlas;
  getNeighborState?: (lx: number, ly: number, lz: number) => number;
  smoothLighting?: boolean;
  greedy?: boolean;
  getNeighborSkyLight?: (lx: number, ly: number, lz: number) => number;
  getNeighborBlockLight?: (lx: number, ly: number, lz: number) => number;
}

interface StateInfo {
  readonly opaque: boolean;
  readonly channel: MeshChannel;
  readonly textures: Record<FaceName, string>;
}

const stateInfoCache = new Map<number, StateInfo>();

function stateInfo(stateId: number): StateInfo {
  let info = stateInfoCache.get(stateId);
  if (info) return info;
  const blockState = state(stateId);
  const block = blockState.block;
  const opaque = block.solid && !block.liquid && !block.alphaTest && !block.translucent;
  const channel: MeshChannel = block.liquid ? 'semi' : (block.alphaTest || block.translucent) ? 'cutout' : 'opaque';
  const textures: Record<FaceName, string> = {
    up: block.textureFor(blockState.properties, 'up'),
    down: block.textureFor(blockState.properties, 'down'),
    north: block.textureFor(blockState.properties, 'north'),
    south: block.textureFor(blockState.properties, 'south'),
    east: block.textureFor(blockState.properties, 'east'),
    west: block.textureFor(blockState.properties, 'west'),
  };
  info = { opaque, channel, textures };
  stateInfoCache.set(stateId, info);
  return info;
}

function isOpaqueState(stateId: number): boolean {
  if (stateId === 0) return false;
  return stateInfo(stateId).opaque;
}

interface FaceSpec {
  readonly face: FaceName;
  readonly normal: [number, number, number];
  readonly normalAxis: 0 | 1 | 2;
  readonly nSign: 1 | -1;
  readonly uAxis: 0 | 1 | 2;
  readonly vAxis: 0 | 1 | 2;
}

const FACE_SPECS: readonly FaceSpec[] = [
  { face: 'up', normal: [0, 1, 0], normalAxis: 1, nSign: 1, uAxis: 0, vAxis: 2 },
  { face: 'down', normal: [0, -1, 0], normalAxis: 1, nSign: -1, uAxis: 0, vAxis: 2 },
  { face: 'south', normal: [0, 0, 1], normalAxis: 2, nSign: 1, uAxis: 0, vAxis: 1 },
  { face: 'north', normal: [0, 0, -1], normalAxis: 2, nSign: -1, uAxis: 0, vAxis: 1 },
  { face: 'east', normal: [1, 0, 0], normalAxis: 0, nSign: 1, uAxis: 2, vAxis: 1 },
  { face: 'west', normal: [-1, 0, 0], normalAxis: 0, nSign: -1, uAxis: 2, vAxis: 1 },
];

const PAD = 18;
const PAD_PLANE = PAD * PAD;
const PAD_VOLUME = PAD * PAD * PAD;

function padIndex(x: number, y: number, z: number): number {
  return (y + 1) * PAD_PLANE + (x + 1) * PAD + (z + 1);
}

class GrowableFloat32 {
  data = new Float32Array(256);
  length = 0;
  private ensure(extra: number): void {
    const needed = this.length + extra;
    if (needed <= this.data.length) return;
    let cap = this.data.length * 2;
    while (cap < needed) cap *= 2;
    const next = new Float32Array(cap);
    next.set(this.data.subarray(0, this.length));
    this.data = next;
  }
  push1(a: number): void { this.ensure(1); this.data[this.length++] = a; }
  push2(a: number, b: number): void { this.ensure(2); const d = this.data; let i = this.length; d[i++] = a; d[i++] = b; this.length = i; }
  push3(a: number, b: number, c: number): void { this.ensure(3); const d = this.data; let i = this.length; d[i++] = a; d[i++] = b; d[i++] = c; this.length = i; }
  push4(a: number, b: number, c: number, d0: number): void { this.ensure(4); const d = this.data; let i = this.length; d[i++] = a; d[i++] = b; d[i++] = c; d[i++] = d0; this.length = i; }
  view(): Float32Array { return this.data.subarray(0, this.length); }
}

class GrowableUint8 {
  data = new Uint8Array(256);
  length = 0;
  push1(a: number): void {
    if (this.length >= this.data.length) {
      const next = new Uint8Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = a;
  }
  view(): Uint8Array { return this.data.subarray(0, this.length); }
}

class GrowableUint32 {
  data = new Uint32Array(256);
  length = 0;
  push6(a: number, b: number, c: number, d: number, e: number, f: number): void {
    if (this.length + 6 > this.data.length) {
      let cap = this.data.length * 2;
      while (cap < this.length + 6) cap *= 2;
      const next = new Uint32Array(cap);
      next.set(this.data);
      this.data = next;
    }
    const arr = this.data;
    let i = this.length;
    arr[i++] = a; arr[i++] = b; arr[i++] = c; arr[i++] = d; arr[i++] = e; arr[i++] = f;
    this.length = i;
  }
  view(): Uint32Array { return this.data.subarray(0, this.length); }
}

interface ChannelBuilder {
  positions: GrowableFloat32;
  normals: GrowableFloat32;
  tileUvs: GrowableFloat32;
  tileRects: GrowableFloat32;
  lights: GrowableFloat32;
  ao: GrowableUint8;
  indices: GrowableUint32;
  quads: number;
  vertexLightSum: number;
  skyLightMax: number;
}

function createBuilder(): ChannelBuilder {
  return {
    positions: new GrowableFloat32(),
    normals: new GrowableFloat32(),
    tileUvs: new GrowableFloat32(),
    tileRects: new GrowableFloat32(),
    lights: new GrowableFloat32(),
    ao: new GrowableUint8(),
    indices: new GrowableUint32(),
    quads: 0, vertexLightSum: 0, skyLightMax: 0,
  };
}

function finalizeBuilder(builder: ChannelBuilder): MeshData {
  return {
    positions: builder.positions.view(),
    normals: builder.normals.view(),
    tileUvs: builder.tileUvs.view(),
    tileRects: builder.tileRects.view(),
    lights: builder.lights.view(),
    ao: builder.ao.view(),
    indices: builder.indices.view(),
    quads: builder.quads,
    vertices: builder.positions.length / 3,
  };
}

interface SliceCell {
  present: boolean;
  stateId: number;
  info: StateInfo | null;
  tileIndex: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  sky: [number, number, number, number];
  block: [number, number, number, number];
  ao: [number, number, number, number];
}

function emptyCell(): SliceCell {
  return {
    present: false,
    stateId: 0,
    info: null,
    tileIndex: 0,
    u0: 0,
    v0: 0,
    u1: 1,
    v1: 1,
    sky: [0, 0, 0, 0],
    block: [0, 0, 0, 0],
    ao: [3, 3, 3, 3],
  };
}

function sameSignature(a: SliceCell, b: SliceCell): boolean {
  if (a.stateId !== b.stateId) return false;
  if (a.tileIndex !== b.tileIndex) return false;
  for (let i = 0; i < 4; i++) {
    if (a.sky[i] !== b.sky[i] || a.block[i] !== b.block[i] || a.ao[i] !== b.ao[i]) return false;
  }
  return true;
}

export function meshSection(
  section: Section | null,
  options: MeshOptions = {},
): SectionMesh {
  const atlas = options.atlas ?? getDefaultAtlas();
  const builders: Record<MeshChannel, ChannelBuilder> = {
    opaque: createBuilder(),
    cutout: createBuilder(),
    semi: createBuilder(),
  };
  const sectionIndex = section?.sectionIndex ?? 0;
  if (!section) {
    const empty = () => finalizeBuilder(createBuilder());
    return {
      sectionIndex,
      channels: { opaque: empty(), cutout: empty(), semi: empty() },
      quads: 0,
      faces: 0,
      skyLightMax: 0,
      vertexLightSum: 0,
      opaqueQuads: 0,
    };
  }
  const greedy = options.greedy ?? false;
  const smooth = options.smoothLighting ?? true;
  const statesPad = new Uint16Array(PAD_VOLUME);
  const opaquePad = new Uint8Array(PAD_VOLUME);
  const skyPad = new Uint8Array(PAD_VOLUME);
  const blockPad = new Uint8Array(PAD_VOLUME);
  for (let y = -1; y <= 16; y++) {
    for (let x = -1; x <= 16; x++) {
      for (let z = -1; z <= 16; z++) {
        const idx = padIndex(x, y, z);
        const inside = x >= 0 && x < 16 && y >= 0 && y < 16 && z >= 0 && z < 16;
        if (inside) {
          const local = (y * 16 + x) * 16 + z;
          const stateId = section.getLocalByIndex(local);
          statesPad[idx] = stateId;
          opaquePad[idx] = isOpaqueState(stateId) ? 1 : 0;
          skyPad[idx] = section.getSkyLight(x, y, z);
          blockPad[idx] = section.getBlockLight(x, y, z);
        } else {
          const stateId = options.getNeighborState?.(x, y, z) ?? 0;
          statesPad[idx] = stateId;
          opaquePad[idx] = isOpaqueState(stateId) ? 1 : 0;
          skyPad[idx] = options.getNeighborSkyLight?.(x, y, z) ?? 0;
          blockPad[idx] = options.getNeighborBlockLight?.(x, y, z) ?? 0;
        }
      }
    }
  }
  const cells: SliceCell[] = new Array(256);
  for (let i = 0; i < 256; i++) cells[i] = emptyCell();
  let totalQuads = 0;
  let totalFaces = 0;
  let vertexLightSum = 0;
  let skyLightMax = 0;
  const cornerU: [number, number, number, number] = [0, 1, 1, 0];
  const cornerV: [number, number, number, number] = [0, 0, 1, 1];
  for (const spec of FACE_SPECS) {
    const n = spec.normal;
    for (let slice = 0; slice < 16; slice++) {
      for (let i = 0; i < 256; i++) cells[i]!.present = false;
      for (let u = 0; u < 16; u++) {
        for (let v = 0; v < 16; v++) {
          let lx: number;
          let ly: number;
          let lz: number;
          if (spec.normalAxis === 1) {
            lx = u;
            ly = slice;
            lz = v;
          } else if (spec.normalAxis === 2) {
            lx = u;
            ly = v;
            lz = slice;
          } else {
            lx = slice;
            ly = v;
            lz = u;
          }
          const idx = padIndex(lx, ly, lz);
          const stateId = statesPad[idx]!;
          if (stateId === 0) continue;
          const nx = lx + n[0];
          const ny = ly + n[1];
          const nz = lz + n[2];
          const nIdx = padIndex(nx, ny, nz);
          if (opaquePad[nIdx]) continue;
          const info = stateInfo(stateId);
          const textureName = info.textures[spec.face];
          const tile = atlas.tileIndex[textureName];
          const skyCenter = skyPad[nIdx]! / 15;
          const blockCenter = blockPad[nIdx]! / 15;
          const cell = cells[u * 16 + v]!;
          cell.present = true;
          cell.stateId = stateId;
          cell.info = info;
          cell.tileIndex = tile?.index ?? -1;
          cell.u0 = tile?.u0 ?? 0;
          cell.v0 = tile?.v0 ?? 0;
          cell.u1 = tile?.u1 ?? 1;
          cell.v1 = tile?.v1 ?? 1;
          if (!smooth) {
            for (let c = 0; c < 4; c++) {
              cell.sky[c] = skyCenter;
              cell.block[c] = blockCenter;
              cell.ao[c] = 3;
            }
          } else {
            for (let c = 0; c < 4; c++) {
              const du = cornerU[c]! === 0 ? -1 : 1;
              const dv = cornerV[c]! === 0 ? -1 : 1;
              const uIsX = spec.uAxis === 0;
              const uIsY = spec.uAxis === 1;
              const vIsX = spec.vAxis === 0;
              const vIsY = spec.vAxis === 1;
              const s1x = nx + (uIsX ? du : 0);
              const s1y = ny + (uIsY ? du : 0);
              const s1z = nz + (!uIsX && !uIsY ? du : 0);
              const s2x = nx + (vIsX ? dv : 0);
              const s2y = ny + (vIsY ? dv : 0);
              const s2z = nz + (!vIsX && !vIsY ? dv : 0);
              const cIdx = padIndex(nx + (uIsX ? du : 0) + (vIsX ? dv : 0), ny + (uIsY ? du : 0) + (vIsY ? dv : 0), nz + (!uIsX && !uIsY ? du : 0) + (!vIsX && !vIsY ? dv : 0));
              const s1Idx = padIndex(s1x, s1y, s1z);
              const s2Idx = padIndex(s2x, s2y, s2z);
              const s1 = opaquePad[s1Idx]!;
              const s2 = opaquePad[s2Idx]!;
              const cc = opaquePad[cIdx]!;
              cell.ao[c] = s1 && s2 ? 0 : 3 - (s1 + s2 + cc);
              let skySum = 0;
              let blockSum = 0;
              let count = 0;
              if (!opaquePad[nIdx]) {
                skySum += skyPad[nIdx]!;
                blockSum += blockPad[nIdx]!;
                count++;
              }
              if (!s1) {
                skySum += skyPad[s1Idx]!;
                blockSum += blockPad[s1Idx]!;
                count++;
              }
              if (!s2) {
                skySum += skyPad[s2Idx]!;
                blockSum += blockPad[s2Idx]!;
                count++;
              }
              if (!cc) {
                skySum += skyPad[cIdx]!;
                blockSum += blockPad[cIdx]!;
                count++;
              }
              cell.sky[c] = count > 0 ? (skySum / count) / 15 : skyCenter;
              cell.block[c] = count > 0 ? (blockSum / count) / 15 : blockCenter;
            }
          }
        }
      }
      const used = new Uint8Array(256);
      for (let u = 0; u < 16; u++) {
        for (let v = 0; v < 16; v++) {
          const cellIndex = u * 16 + v;
          if (!cells[cellIndex]!.present || used[cellIndex]) continue;
          const origin = cells[cellIndex]!;
          let w = 1;
          let h = 1;
          if (greedy) {
            while (u + w < 16) {
              const nextIndex = (u + w) * 16 + v;
              const cell = cells[nextIndex]!;
              if (used[nextIndex] || !cell.present || !sameSignature(origin, cell)) break;
              w++;
            }
            outer: while (v + h < 16) {
              for (let uu = u; uu < u + w; uu++) {
                const nextIndex = uu * 16 + (v + h);
                const cell = cells[nextIndex]!;
                if (used[nextIndex] || !cell.present || !sameSignature(origin, cell)) break outer;
              }
              h++;
            }
          }
          for (let uu = u; uu < u + w; uu++) {
            for (let vv = v; vv < v + h; vv++) used[uu * 16 + vv] = 1;
          }
          totalFaces += w * h;
          const builder = builders[origin.info!.channel];
          const corners: Array<{ p: [number, number, number]; cu: number; cv: number }> = [
            { p: [0, 0, 0], cu: 0, cv: 0 },
            { p: [0, 0, 0], cu: w, cv: 0 },
            { p: [0, 0, 0], cu: w, cv: h },
            { p: [0, 0, 0], cu: 0, cv: h },
          ];
          const cornerSpecs: Array<[number, number]> = [[0, 0], [w, 0], [w, h], [0, h]];
          for (let c = 0; c < 4; c++) {
            const [cu, cv] = cornerSpecs[c]!;
            const uu = u + cu;
            const vv = v + cv;
            let px: number;
            let py: number;
            let pz: number;
            if (spec.normalAxis === 1) {
              px = uu;
              py = slice + (spec.nSign === 1 ? 1 : 0);
              pz = vv;
            } else if (spec.normalAxis === 2) {
              px = uu;
              py = vv;
              pz = slice + (spec.nSign === 1 ? 1 : 0);
            } else {
              px = slice + (spec.nSign === 1 ? 1 : 0);
              py = vv;
              pz = uu;
            }
            corners[c]!.p = [px, py, pz];
            corners[c]!.cu = cu;
            corners[c]!.cv = cv;
          }
          const baseVertex = builder.positions.length / 3;
          for (let c = 0; c < 4; c++) {
            const corner = corners[c]!;
            builder.positions.push3(corner.p[0], corner.p[1], corner.p[2]);
            builder.normals.push3(spec.normal[0], spec.normal[1], spec.normal[2]);
            builder.tileUvs.push2(corner.cu, corner.cv);
            builder.tileRects.push4(origin.u0, origin.v0, origin.u1, origin.v1);
            const skyVal = origin.sky[c]!;
            const blockVal = origin.block[c]!;
            builder.lights.push2(skyVal, blockVal);
            builder.ao.push1(origin.ao[c]!);
            vertexLightSum += skyVal;
            if (skyVal > skyLightMax) skyLightMax = skyVal;
          }
          builder.indices.push6(baseVertex, baseVertex + 1, baseVertex + 2, baseVertex, baseVertex + 2, baseVertex + 3);
          builder.quads++;
          totalQuads++;
        }
      }
    }
  }
  // Reset loop correctness for greedy: we mutated u inside v loop; ensure used flag approach instead
  const opaque = finalizeBuilder(builders.opaque);
  const cutout = finalizeBuilder(builders.cutout);
  const semi = finalizeBuilder(builders.semi);
  return {
    sectionIndex,
    channels: { opaque, cutout, semi },
    quads: totalQuads,
    faces: totalFaces,
    skyLightMax,
    vertexLightSum,
    opaqueQuads: opaque.quads,
  };
}

export interface ChunkMeshSummary {
  sections: Map<number, SectionMesh>;
  quads: number;
  faces: number;
}

export function meshColumnSections(
  sections: readonly (Section | null | undefined)[],
  options: MeshOptions = {},
): ChunkMeshSummary {
  const result = new Map<number, SectionMesh>();
  let quads = 0;
  let faces = 0;
  for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    const section = sections[sectionIndex];
    if (!section || section.nonAirCount === 0) continue;
    const mesh = meshSection(section, options);
    result.set(sectionIndex, mesh);
    quads += mesh.quads;
    faces += mesh.faces;
  }
  return { sections: result, quads, faces };
}
