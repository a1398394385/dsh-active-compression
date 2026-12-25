import { defaultState } from '@mc/core';
import { WorldGenerator } from '../src/gen/generator';
import {
  type StructureBox,
  type StructureOp,
  type StructurePiece,
  type StructureProvider,
  type StructureStart,
  type StructureTerrain,
  type StructureWriter,
  placeStructureStart,
} from '../src/gen/structures';

export function terrainFor(seed: number): { terrain: StructureTerrain; generator: WorldGenerator } {
  const generator = new WorldGenerator(seed);
  const terrain: StructureTerrain = {
    biomeNameAt: (x, z) => generator.biomeSource.biomeNameAt(x, z),
    heightAt: (x, z) => generator.heightAt(x, z),
  };
  return { terrain, generator };
}

export function findProviderStart(
  provider: StructureProvider,
  seed: number,
  terrain: StructureTerrain,
  range = 3,
): StructureStart | null {
  for (let rz = -range; rz <= range; rz++) {
    for (let rx = -range; rx <= range; rx++) {
      const start = provider.getStart(seed, rx, rz, terrain);
      if (start) return start;
    }
  }
  return null;
}

export function collectStarts(
  provider: StructureProvider,
  seed: number,
  terrain: StructureTerrain,
  range = 3,
): StructureStart[] {
  const starts: StructureStart[] = [];
  for (let rz = -range; rz <= range; rz++) {
    for (let rx = -range; rx <= range; rx++) {
      const start = provider.getStart(seed, rx, rz, terrain);
      if (start) starts.push(start);
    }
  }
  return starts;
}

export class MapWriter implements StructureWriter {
  readonly blocks = new Map<string, number>();

  setBlock(x: number, y: number, z: number, stateId: number): void {
    this.blocks.set(`${x},${y},${z}`, stateId);
  }

  getBlock(x: number, y: number, z: number): number {
    return this.blocks.get(`${x},${y},${z}`) ?? 0;
  }

  fillBoxWater(box: StructureBox): void {
    const water = defaultState('water');
    for (let x = box.minX; x <= box.maxX; x++) {
      for (let y = box.minY; y <= box.maxY; y++) {
        for (let z = box.minZ; z <= box.maxZ; z++) this.blocks.set(`${x},${y},${z}`, water);
      }
    }
  }

  countWaterInBox(box: StructureBox): number {
    const water = defaultState('water');
    let count = 0;
    for (let x = box.minX; x <= box.maxX; x++) {
      for (let y = box.minY; y <= box.maxY; y++) {
        for (let z = box.minZ; z <= box.maxZ; z++) {
          if (this.blocks.get(`${x},${y},${z}`) === water) count++;
        }
      }
    }
    return count;
  }
}

export function opsMap(ops: readonly StructureOp[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const op of ops) map.set(`${op.x},${op.y},${op.z}`, op.stateId);
  return map;
}

export function supportMissing(
  ops: readonly StructureOp[],
  pieces: readonly StructurePiece[],
  terrain: StructureTerrain,
): number {
  const map = opsMap(ops);
  let missing = 0;
  for (const piece of pieces) {
    const box = piece.box;
    const supportY = box.minY - 1;
    for (let x = box.minX; x <= box.maxX; x++) {
      for (let z = box.minZ; z <= box.maxZ; z++) {
        if (terrain.heightAt(x, z) >= supportY) continue;
        const stateId = map.get(`${x},${supportY},${z}`) ?? 0;
        if (stateId === 0) missing++;
      }
    }
  }
  return missing;
}

export function chunkedPlace(
  provider: StructureProvider,
  start: StructureStart,
  terrain: StructureTerrain,
  chunks: Array<[number, number]>,
): MapWriter {
  const writer = new MapWriter();
  for (const [cx, cz] of chunks) {
    placeStructureStart(provider, start, terrain, writer, { chunkX: cx, chunkZ: cz });
  }
  return writer;
}

export function globalPlace(
  provider: StructureProvider,
  start: StructureStart,
  terrain: StructureTerrain,
): MapWriter {
  const writer = new MapWriter();
  placeStructureStart(provider, start, terrain, writer);
  return writer;
}

export function compareWriters(a: MapWriter, b: MapWriter): number {
  let diffs = 0;
  const keys = new Set([...a.blocks.keys(), ...b.blocks.keys()]);
  for (const key of keys) {
    if ((a.blocks.get(key) ?? 0) !== (b.blocks.get(key) ?? 0)) diffs++;
  }
  return diffs;
}
