import {
  blocks,
  blockOf,
  CHUNK_SIZE,
  SECTION_SIZE,
  WORLD_MAX_Y,
  WORLD_MIN_Y,
  type BlockDefinition,
} from "@mc/core";
import type { AABB } from "@mc/math";
import type { ChunkColumn } from "@mc/world";
import { ATLAS_UV_INSET_PX, uvRectForTile, type TextureAtlas } from "./atlas";

export const MESH_VERTEX_STRIDE = 13;
export const ATTR_POS = 0;
export const ATTR_LOCAL_UV = 3;
export const ATTR_TILE_RECT = 5;
export const ATTR_SKY = 9;
export const ATTR_BLOCK = 10;
export const ATTR_AO = 11;
export const ATTR_SHADE = 12;

export type MeshChannelName = "opaque" | "cutout" | "semi";

export interface ChannelMesh {
  quads: number;
  vertices: number;
  interleaved: Float32Array;
}

export interface MeshData {
  faces: number;
  quads: number;
  opaqueQuads: number;
  cutoutQuads: number;
  semiQuads: number;
  vertices: number;
  channels: Record<MeshChannelName, ChannelMesh>;
  bounds: AABB;
  skyMax: number;
  skySum: number;
  aoCounts: [number, number, number, number];
  mergedQuads: number;
  lightMismatchCount: number;
  greedy: boolean;
  smoothLighting: boolean;
}

export interface MeshOptions {
  insetPx?: number;
  greedy?: boolean;
  smoothLighting?: boolean;
  includeGeometry?: boolean;
  neighborStateAt?: (worldX: number, worldY: number, worldZ: number) => number;
  neighborLightAt?: (
    worldX: number,
    worldY: number,
    worldZ: number,
  ) => { sky: number; block: number } | undefined;
}

interface FaceDef {
  name: "up" | "down" | "north" | "south" | "east" | "west";
  dx: number;
  dy: number;
  dz: number;
  shade: number;
  shadeKey: string;
  uAxis: [number, number, number];
  vAxis: [number, number, number];
}

const FACE_DEFS: FaceDef[] = [
  { name: "up", dx: 0, dy: 1, dz: 0, shade: 1, shadeKey: "1.00", uAxis: [1, 0, 0], vAxis: [0, 0, 1] },
  { name: "down", dx: 0, dy: -1, dz: 0, shade: 0.55, shadeKey: "0.55", uAxis: [1, 0, 0], vAxis: [0, 0, 1] },
  { name: "north", dx: 0, dy: 0, dz: -1, shade: 0.8, shadeKey: "0.80", uAxis: [1, 0, 0], vAxis: [0, 1, 0] },
  { name: "south", dx: 0, dy: 0, dz: 1, shade: 0.8, shadeKey: "0.80", uAxis: [1, 0, 0], vAxis: [0, 1, 0] },
  { name: "east", dx: 1, dy: 0, dz: 0, shade: 0.7, shadeKey: "0.70", uAxis: [0, 0, 1], vAxis: [0, 1, 0] },
  { name: "west", dx: -1, dy: 0, dz: 0, shade: 0.7, shadeKey: "0.70", uAxis: [0, 0, 1], vAxis: [0, 1, 0] },
];

const CORNER_SIGNS: Array<[number, number]> = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

function planeCoords(
  face: FaceDef,
  lx: number,
  ly: number,
  lz: number,
): { slice: number; u: number; v: number } {
  if (face.name === "up" || face.name === "down") return { slice: ly, u: lx, v: lz };
  if (face.name === "north" || face.name === "south") return { slice: lz, u: lx, v: ly };
  return { slice: lx, u: lz, v: ly };
}

function channelFor(def: BlockDefinition): MeshChannelName {
  if (def.render === "cross" || def.alphaTest) return "cutout";
  if (def.translucent || def.liquid || def.render === "fluid") return "semi";
  return "opaque";
}

interface FaceDescriptor {
  face: FaceDef;
  slice: number;
  u: number;
  v: number;
  channel: MeshChannelName;
  textureName: string;
  tileRect: [number, number, number, number];
  sky0: number;
  sky1: number;
  sky2: number;
  sky3: number;
  block0: number;
  block1: number;
  block2: number;
  block3: number;
  ao0: number;
  ao1: number;
  ao2: number;
  ao3: number;
  shade: number;
  uniformLight: boolean;
  uUniform: boolean;
  vUniform: boolean;
  mergeable: boolean;
}

const descriptorPool: FaceDescriptor[] = [];
let descriptorPoolCursor = 0;

function acquireDescriptor(): FaceDescriptor {
  const existing = descriptorPool[descriptorPoolCursor];
  descriptorPoolCursor++;
  if (existing) return existing;
  const created: FaceDescriptor = {
    face: FACE_DEFS[0]!,
    slice: 0,
    u: 0,
    v: 0,
    channel: "opaque",
    textureName: "",
    tileRect: [0, 0, 0, 0],
    sky0: 0,
    sky1: 0,
    sky2: 0,
    sky3: 0,
    block0: 0,
    block1: 0,
    block2: 0,
    block3: 0,
    ao0: 3,
    ao1: 3,
    ao2: 3,
    ao3: 3,
    shade: 1,
    uniformLight: false,
    uUniform: false,
    vUniform: false,
    mergeable: false,
  };
  descriptorPool.push(created);
  return created;
}

const SAMPLE_CACHE_SIZE = 18 * 18 * 18;
const sampleStamp = new Uint32Array(SAMPLE_CACHE_SIZE);
const sampleStateCache = new Int32Array(SAMPLE_CACHE_SIZE);
const sampleOpaqueCache = new Uint8Array(SAMPLE_CACHE_SIZE);
const sampleSkyCache = new Float32Array(SAMPLE_CACHE_SIZE);
const sampleBlockCache = new Float32Array(SAMPLE_CACHE_SIZE);
let activeMeshStamp = 0;

function sameFaceSignature(a: FaceDescriptor, b: FaceDescriptor): boolean {
  if (!a.mergeable || !b.mergeable) return false;
  if (a.channel !== b.channel || a.textureName !== b.textureName || a.shade !== b.shade) {
    return false;
  }
  return (
    a.sky0 === b.sky0 &&
    a.sky1 === b.sky1 &&
    a.sky2 === b.sky2 &&
    a.sky3 === b.sky3 &&
    a.block0 === b.block0 &&
    a.block1 === b.block1 &&
    a.block2 === b.block2 &&
    a.block3 === b.block3 &&
    a.ao0 === b.ao0 &&
    a.ao1 === b.ao1 &&
    a.ao2 === b.ao2 &&
    a.ao3 === b.ao3
  );
}

export function buildSectionMesh(
  chunk: ChunkColumn,
  sectionIndex: number,
  atlas?: TextureAtlas,
  options: MeshOptions = {},
): MeshData {
  descriptorPoolCursor = 0;
  const insetPx = options.insetPx ?? ATLAS_UV_INSET_PX;
  const greedy = options.greedy ?? true;
  const smoothLighting = options.smoothLighting ?? true;
  const includeGeometry = options.includeGeometry ?? true;
  const baseWorldY = WORLD_MIN_Y + sectionIndex * SECTION_SIZE;
  const worldX0 = chunk.cx * CHUNK_SIZE;
  const worldZ0 = chunk.cz * CHUNK_SIZE;

  activeMeshStamp = (activeMeshStamp + 1) >>> 0;
  if (activeMeshStamp === 0) {
    sampleStamp.fill(0);
    activeMeshStamp = 1;
  }
  const stamp = activeMeshStamp;
  const sampleIndex = (lx: number, ly: number, lz: number): number => {
    const cacheIndex = (ly + 1) * 324 + (lz + 1) * 18 + (lx + 1);
    if (sampleStamp[cacheIndex] === stamp) return cacheIndex;
    const wy = baseWorldY + ly;
    let state = 0;
    let opaque = 0;
    let sky = 0;
    let block = 0;
    if (wy >= WORLD_MIN_Y && wy < WORLD_MAX_Y) {
      if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE) {
        state = chunk.getBlockState(lx, wy, lz);
        const def = state !== 0 ? blockOf(state) : null;
        opaque = def !== null && def.opaque ? 1 : 0;
        sky = chunk.getSkyLight(lx, wy, lz) / 15;
        block = chunk.getBlockLight(lx, wy, lz) / 15;
        if (sky === 0 && opaque === 0 && state === 0) {
          const rawSurface = chunk.surface[(lz << 4) | lx] ?? 0;
          if (rawSurface > 0) {
            const surfaceY = rawSurface - 1 + WORLD_MIN_Y;
            if (wy > surfaceY) sky = 1;
          }
        }
      } else {
        const wx = worldX0 + lx;
        const wz = worldZ0 + lz;
        state = options.neighborStateAt ? options.neighborStateAt(wx, wy, wz) : 0;
        opaque = state !== 0 && blockOf(state).opaque ? 1 : 0;
        const light = options.neighborLightAt?.(wx, wy, wz);
        sky = light?.sky ?? 0;
        block = light?.block ?? 0;
      }
    }
    sampleStateCache[cacheIndex] = state;
    sampleOpaqueCache[cacheIndex] = opaque;
    sampleSkyCache[cacheIndex] = sky;
    sampleBlockCache[cacheIndex] = block;
    sampleStamp[cacheIndex] = stamp;
    return cacheIndex;
  };

  const textureNameCache = new Map<number, string[]>();
  const textureNamesFor = (stateId: number): string[] => {
    let names = textureNameCache.get(stateId);
    if (!names) {
      names = atlas
        ? FACE_DEFS.map((face) => blocks.textureFor(stateId, face.name))
        : ["", "", "", "", "", ""];
      textureNameCache.set(stateId, names);
    }
    return names;
  };
  const rectCache = new Map<string, [number, number, number, number]>();
  const tileRectFor = (name: string): [number, number, number, number] => {
    let cached = rectCache.get(name);
    if (!cached) {
      if (atlas) {
        const resolved = atlas.tileIndex[name] === undefined ? "stone" : name;
        const r = uvRectForTile(atlas, resolved, insetPx);
        cached = [r.u0, r.v0, r.u1 - r.u0, r.v1 - r.v0];
      } else {
        cached = [0, 0, 1, 1];
      }
      rectCache.set(name, cached);
    }
    return cached;
  };

  const planeGrid: Array<Array<FaceDescriptor | undefined> | undefined> = new Array(6 * 16);
  const extraPlanes: Array<Array<FaceDescriptor | undefined>> = [];
  const grid: number[] = new Array<number>(9);
  const scratchSky = [0, 0, 0, 0];
  const scratchBlock = [0, 0, 0, 0];
  const scratchAo = [3, 3, 3, 3];
  let sourceFaces = 0;

  for (let ly = 0; ly < SECTION_SIZE; ly++) {
    const worldY = baseWorldY + ly;
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const stateId = chunk.getBlockState(lx, worldY, lz);
        if (stateId === 0) continue;
        const def = blockOf(stateId);
        if (def.render === "cross") {
          const channel = channelFor(def);
          const textureName = textureNamesFor(stateId)[0]!;
          const tileRect = tileRectFor(textureName);
          for (let fi = 0; fi < FACE_DEFS.length; fi++) {
          const face = FACE_DEFS[fi]!;
            sourceFaces++;
            const { slice, u, v } = planeCoords(face, lx, ly, lz);
            const descriptor = acquireDescriptor();
            descriptor.face = face;
            descriptor.slice = slice;
            descriptor.u = u;
            descriptor.v = v;
            descriptor.channel = channel;
            descriptor.textureName = textureName;
            descriptor.tileRect = tileRect;
            descriptor.sky0 = 0;
            descriptor.sky1 = 0;
            descriptor.sky2 = 0;
            descriptor.sky3 = 0;
            descriptor.block0 = 0;
            descriptor.block1 = 0;
            descriptor.block2 = 0;
            descriptor.block3 = 0;
            descriptor.ao0 = 3;
            descriptor.ao1 = 3;
            descriptor.ao2 = 3;
            descriptor.ao3 = 3;
            descriptor.shade = face.shade;
            descriptor.uniformLight = false;
            descriptor.uUniform = false;
            descriptor.vUniform = false;
            descriptor.mergeable = false;
            const crossCells = new Array<FaceDescriptor | undefined>(256);
            crossCells[u + v * 16] = descriptor;
            extraPlanes.push(crossCells);
          }
          continue;
        }
        const channel = channelFor(def);
        for (let fi = 0; fi < FACE_DEFS.length; fi++) {
          const face = FACE_DEFS[fi]!;
          const nx = lx + face.dx;
          const ny = ly + face.dy;
          const nz = lz + face.dz;
          const centerIdx = sampleIndex(nx, ny, nz);
          const centerState = sampleStateCache[centerIdx]!;
          const centerOpaque = sampleOpaqueCache[centerIdx] === 1;
          const centerSky = sampleSkyCache[centerIdx]!;
          const centerBlock = sampleBlockCache[centerIdx]!;
          const nbDef = centerState !== 0 ? blockOf(centerState) : null;
          if (nbDef && nbDef.opaque) continue;
          if (
            centerState === stateId &&
            (def.liquid || def.translucent || def.render === "fluid" || def.alphaTest)
          ) {
            continue;
          }
          sourceFaces++;
          const ux = face.uAxis[0];
          const uy = face.uAxis[1];
          const uz = face.uAxis[2];
          const vx = face.vAxis[0];
          const vy = face.vAxis[1];
          const vz = face.vAxis[2];
          if (!smoothLighting) {
            for (let i = 0; i < 4; i++) {
              scratchSky[i] = centerSky;
              scratchBlock[i] = centerBlock;
              scratchAo[i] = 3;
            }
          } else {
            grid[4] = centerIdx;
            for (let du = -1; du <= 1; du++) {
              for (let dv = -1; dv <= 1; dv++) {
                if (du === 0 && dv === 0) continue;
                grid[(du + 1) * 3 + (dv + 1)] = sampleIndex(
                  nx + du * ux + dv * vx,
                  ny + du * uy + dv * vy,
                  nz + du * uz + dv * vz,
                );
              }
            }
            for (let i = 0; i < 4; i++) {
              const [su, sv] = CORNER_SIGNS[i]!;
              const side1Idx = grid[(su + 1) * 3 + 1]!;
              const side2Idx = grid[3 + (sv + 1)]!;
              const cornerIdx = grid[(su + 1) * 3 + (sv + 1)]!;
              const side1 = sampleOpaqueCache[side1Idx] === 1;
              const side2 = sampleOpaqueCache[side2Idx] === 1;
              const cornerOcc = sampleOpaqueCache[cornerIdx] === 1;
              scratchAo[i] = side1 && side2 ? 0 : 3 - (Number(side1) + Number(side2) + Number(cornerOcc));
              let skySum = centerSky;
              let blockSum = centerBlock;
              let sampleCount = 1;
              if (!side1) {
                skySum += sampleSkyCache[side1Idx]!;
                blockSum += sampleBlockCache[side1Idx]!;
                sampleCount++;
              }
              if (!side2) {
                skySum += sampleSkyCache[side2Idx]!;
                blockSum += sampleBlockCache[side2Idx]!;
                sampleCount++;
              }
              if (!cornerOcc) {
                skySum += sampleSkyCache[cornerIdx]!;
                blockSum += sampleBlockCache[cornerIdx]!;
                sampleCount++;
              }
              scratchSky[i] = skySum / sampleCount;
              scratchBlock[i] = blockSum / sampleCount;
            }
          }
          const { slice, u, v } = planeCoords(face, lx, ly, lz);
          const textureName = textureNamesFor(stateId)[fi]!;
          const sky0 = scratchSky[0]!;
          const sky1 = scratchSky[1]!;
          const sky2 = scratchSky[2]!;
          const sky3 = scratchSky[3]!;
          const block0 = scratchBlock[0]!;
          const block1 = scratchBlock[1]!;
          const block2 = scratchBlock[2]!;
          const block3 = scratchBlock[3]!;
          const ao0 = scratchAo[0]!;
          const ao1 = scratchAo[1]!;
          const ao2 = scratchAo[2]!;
          const ao3 = scratchAo[3]!;
          const uniformLight =
            sky0 === sky1 &&
            sky0 === sky2 &&
            sky0 === sky3 &&
            block0 === block1 &&
            block0 === block2 &&
            block0 === block3 &&
            ao0 === ao1 &&
            ao0 === ao2 &&
            ao0 === ao3;
          const uUniform =
            sky0 === sky1 &&
            sky3 === sky2 &&
            block0 === block1 &&
            block3 === block2 &&
            ao0 === ao1 &&
            ao3 === ao2;
          const vUniform =
            sky0 === sky3 &&
            sky1 === sky2 &&
            block0 === block3 &&
            block1 === block2 &&
            ao0 === ao3 &&
            ao1 === ao2;
          const descriptor = acquireDescriptor();
          descriptor.face = face;
          descriptor.slice = slice;
          descriptor.u = u;
          descriptor.v = v;
          descriptor.channel = channel;
          descriptor.textureName = textureName;
          descriptor.tileRect = tileRectFor(textureName);
          descriptor.sky0 = sky0;
          descriptor.sky1 = sky1;
          descriptor.sky2 = sky2;
          descriptor.sky3 = sky3;
          descriptor.block0 = block0;
          descriptor.block1 = block1;
          descriptor.block2 = block2;
          descriptor.block3 = block3;
          descriptor.ao0 = ao0;
          descriptor.ao1 = ao1;
          descriptor.ao2 = ao2;
          descriptor.ao3 = ao3;
          descriptor.shade = face.shade;
          descriptor.uniformLight = uniformLight;
          descriptor.uUniform = uUniform;
          descriptor.vUniform = vUniform;
          descriptor.mergeable = true;
          const planeIdx = fi * 16 + slice;
          let cells = planeGrid[planeIdx];
          if (!cells) {
            cells = new Array<FaceDescriptor | undefined>(256);
            planeGrid[planeIdx] = cells;
          }
          cells[u + v * 16] = descriptor;
        }
      }
    }
  }

  const buffers: Record<MeshChannelName, number[]> = { opaque: [], cutout: [], semi: [] };
  const counts: Record<MeshChannelName, { quads: number; vertices: number }> = {
    opaque: { quads: 0, vertices: 0 },
    cutout: { quads: 0, vertices: 0 },
    semi: { quads: 0, vertices: 0 },
  };
  const aoCounts: [number, number, number, number] = [0, 0, 0, 0];
  let skyMax = 0;
  let skySum = 0;
  let mergedQuads = 0;
  let lightMismatchCount = 0;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  const emitQuad = (
    desc: FaceDescriptor,
    u0: number,
    v0: number,
    width: number,
    height: number,
    merged: boolean,
  ): void => {
    if (merged) {
      mergedQuads++;
      if ((width > 1 && !desc.uUniform) || (height > 1 && !desc.vUniform)) {
        lightMismatchCount++;
      }
    }
    let olx = 0;
    let oly = 0;
    let olz = 0;
    switch (desc.face.name) {
      case "up":
        olx = u0;
        oly = desc.slice + 1;
        olz = v0;
        break;
      case "down":
        olx = u0;
        oly = desc.slice;
        olz = v0;
        break;
      case "north":
        olx = u0;
        oly = v0;
        olz = desc.slice;
        break;
      case "south":
        olx = u0;
        oly = v0;
        olz = desc.slice + 1;
        break;
      case "east":
        olx = desc.slice + 1;
        oly = v0;
        olz = u0;
        break;
      case "west":
        olx = desc.slice;
        oly = v0;
        olz = u0;
        break;
    }
    const ox = worldX0 + olx;
    const oy = baseWorldY + oly;
    const oz = worldZ0 + olz;
    const ux = desc.face.uAxis[0];
    const uy = desc.face.uAxis[1];
    const uz = desc.face.uAxis[2];
    const vx = desc.face.vAxis[0];
    const vy = desc.face.vAxis[1];
    const vz = desc.face.vAxis[2];
    const uwx = ux * width;
    const uwy = uy * width;
    const uwz = uz * width;
    const vhx = vx * height;
    const vhy = vy * height;
    const vhz = vz * height;
    const channelBuffer = buffers[desc.channel];
    const rect0 = desc.tileRect[0];
    const rect1 = desc.tileRect[1];
    const rect2 = desc.tileRect[2];
    const rect3 = desc.tileRect[3];
    for (let k = 0; k < 6; k++) {
      const ci = k === 0 ? 0 : k === 1 ? 1 : k === 2 ? 2 : k === 3 ? 0 : k === 4 ? 2 : 3;
      const cu = ci === 1 || ci === 2 ? 1 : 0;
      const cv = ci === 2 || ci === 3 ? 1 : 0;
      const px = ox + cu * uwx + cv * vhx;
      const py = oy + cu * uwy + cv * vhy;
      const pz = oz + cu * uwz + cv * vhz;
      let sky: number;
      let block: number;
      let aoVal: number;
      if (ci === 0) {
        sky = desc.sky0;
        block = desc.block0;
        aoVal = desc.ao0;
      } else if (ci === 1) {
        sky = desc.sky1;
        block = desc.block1;
        aoVal = desc.ao1;
      } else if (ci === 2) {
        sky = desc.sky2;
        block = desc.block2;
        aoVal = desc.ao2;
      } else {
        sky = desc.sky3;
        block = desc.block3;
        aoVal = desc.ao3;
      }
      if (sky > skyMax) skyMax = sky;
      skySum += sky;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (pz < minZ) minZ = pz;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      if (pz > maxZ) maxZ = pz;
      if (includeGeometry) {
        channelBuffer.push(
          px,
          py,
          pz,
          cu * width,
          cv * height,
          rect0,
          rect1,
          rect2,
          rect3,
          sky,
          block,
          aoVal,
          desc.shade,
        );
      }
    }
    for (let i = 0; i < 4; i++) {
      const rawAo = i === 0 ? desc.ao0 : i === 1 ? desc.ao1 : i === 2 ? desc.ao2 : desc.ao3;
      const level = Math.max(0, Math.min(3, Math.round(rawAo)));
      aoCounts[level] = (aoCounts[level] ?? 0) + 1;
    }
    counts[desc.channel].quads++;
    counts[desc.channel].vertices += 6;
  };

  const planes: Array<Array<FaceDescriptor | undefined>> = [];
  for (const cells of planeGrid) {
    if (cells) planes.push(cells);
  }
  for (const cells of extraPlanes) planes.push(cells);
  for (const cells of planes) {
    if (greedy) {
      const used = new Uint8Array(256);
      for (let v0 = 0; v0 < 16; v0++) {
        for (let u0 = 0; u0 < 16; u0++) {
          const idx = u0 + v0 * 16;
          const desc = cells[idx];
          if (!desc || used[idx]) continue;
          let width = 1;
          while (desc.uUniform && u0 + width < 16) {
            const nextIdx = u0 + width + v0 * 16;
            const next = cells[nextIdx];
            if (!next || used[nextIdx] || !sameFaceSignature(next, desc)) break;
            width++;
          }
          let height = 1;
          outer: while (desc.vUniform && v0 + height < 16) {
            for (let du = 0; du < width; du++) {
              const nextIdx = u0 + du + (v0 + height) * 16;
              const next = cells[nextIdx];
              if (!next || used[nextIdx] || !sameFaceSignature(next, desc)) break outer;
            }
            height++;
          }
          for (let dv = 0; dv < height; dv++) {
            for (let du = 0; du < width; du++) used[u0 + du + (v0 + dv) * 16] = 1;
          }
          emitQuad(desc, u0, v0, width, height, width > 1 || height > 1);
        }
      }
    } else {
      for (let v = 0; v < 16; v++) {
        for (let u = 0; u < 16; u++) {
          const desc = cells[u + v * 16];
          if (desc) emitQuad(desc, u, v, 1, 1, false);
        }
      }
    }
  }

  const channels: Record<MeshChannelName, ChannelMesh> = {
    opaque: {
      quads: counts.opaque.quads,
      vertices: counts.opaque.vertices,
      interleaved: includeGeometry ? new Float32Array(buffers.opaque) : new Float32Array(0),
    },
    cutout: {
      quads: counts.cutout.quads,
      vertices: counts.cutout.vertices,
      interleaved: includeGeometry ? new Float32Array(buffers.cutout) : new Float32Array(0),
    },
    semi: {
      quads: counts.semi.quads,
      vertices: counts.semi.vertices,
      interleaved: includeGeometry ? new Float32Array(buffers.semi) : new Float32Array(0),
    },
  };
  const quads = counts.opaque.quads + counts.cutout.quads + counts.semi.quads;
  const vertices = counts.opaque.vertices + counts.cutout.vertices + counts.semi.vertices;
  const hasGeometry = vertices > 0 && includeGeometry;
  const bounds: AABB = hasGeometry
    ? { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } }
    : { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
  return {
    faces: sourceFaces,
    quads,
    opaqueQuads: counts.opaque.quads,
    cutoutQuads: counts.cutout.quads,
    semiQuads: counts.semi.quads,
    vertices,
    channels,
    bounds,
    skyMax,
    skySum,
    aoCounts,
    mergedQuads,
    lightMismatchCount,
    greedy,
    smoothLighting,
  };
}

export function buildChunkSurfaceMeshes(
  chunk: ChunkColumn,
  atlas: TextureAtlas,
  maxSections = 3,
  neighborStateAt?: (worldX: number, worldY: number, worldZ: number) => number,
  options: MeshOptions = {},
): Array<{ sectionIndex: number; mesh: MeshData }> {
  const out: Array<{ sectionIndex: number; mesh: MeshData }> = [];
  for (let si = 23; si >= 0 && out.length < maxSections; si--) {
    const section = chunk.sections[si];
    if (!section || section.nonAirCount === 0) continue;
    const mesh = buildSectionMesh(chunk, si, atlas, { ...options, neighborStateAt });
    if (mesh.quads > 0) out.push({ sectionIndex: si, mesh });
  }
  return out.reverse();
}

export function mergeRatioOf(mesh: MeshData): number {
  return mesh.faces === 0 ? 1 : mesh.quads / mesh.faces;
}

export function meshToCombinedInterleaved(mesh: MeshData): Float32Array {
  const total =
    mesh.channels.opaque.interleaved.length +
    mesh.channels.cutout.interleaved.length +
    mesh.channels.semi.interleaved.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const name of ["opaque", "cutout", "semi"] as const) {
    const arr = mesh.channels[name].interleaved;
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

export { blockOf };
