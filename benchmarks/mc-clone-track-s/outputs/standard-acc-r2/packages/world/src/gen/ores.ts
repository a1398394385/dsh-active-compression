import { Rng } from '@mc/math';
import { ChunkColumn } from '../chunk';

export interface OreSpec {
  readonly name: string;
  readonly veins: number;
  readonly size: number;
  readonly veinsPerChunk: number;
  readonly veinSize: number;
  readonly minY: number;
  readonly maxY: number;
  readonly block: string;
  readonly deepslateBlock: string;
}

function ore(
  name: string,
  veins: number,
  size: number,
  minY: number,
  maxY: number,
): OreSpec {
  return Object.freeze({
    name,
    veins,
    size,
    veinsPerChunk: veins,
    veinSize: size,
    minY,
    maxY,
    block: `mc:${name}_ore`,
    deepslateBlock: `mc:deepslate_${name}_ore`,
  });
}

export const ORES: readonly OreSpec[] = Object.freeze([
  ore('coal', 18, 9, 0, 128),
  ore('iron', 14, 7, -40, 70),
  ore('copper', 8, 8, -16, 100),
  ore('gold', 4, 6, -56, 32),
  ore('redstone', 7, 7, -60, -8),
  ore('lapis', 2, 5, -56, 40),
  ore('diamond', 2, 5, -62, -12),
  ore('emerald', 1, 3, -16, 120),
]);

export interface OrePlacementResult {
  ores: number;
  veins: number;
  deepslateOres: number;
  byOre: Record<string, number>;
}

export function placeOres(
  column: ChunkColumn,
  cx: number,
  cz: number,
  seed: number,
  stateIdFor: (name: string) => number,
): OrePlacementResult {
  const stone = stateIdFor('mc:stone');
  const deepslate = stateIdFor('mc:deepslate');
  const byOre: Record<string, number> = {};
  let ores = 0;
  let deepslateOres = 0;
  let veinsPlaced = 0;
  for (let oreIndex = 0; oreIndex < ORES.length; oreIndex++) {
    const spec = ORES[oreIndex]!;
    const normal = stateIdFor(spec.block);
    const deep = stateIdFor(spec.deepslateBlock);
    let count = 0;
    const chunkSeed =
      (seed ^ Math.imul(cx + 0x9e37, 73856093) ^ Math.imul(cz + 0x85eb, 19349663) ^ Math.imul(oreIndex + 1, 83492791)) >>> 0;
    const rng = new Rng(chunkSeed);
    for (let v = 0; v < spec.veins; v++) {
      let lx = rng.nextInt(16);
      let lz = rng.nextInt(16);
      const span = spec.maxY - spec.minY + 1;
      let y = spec.minY + rng.nextInt(span);
      let placedAny = false;
      for (let s = 0; s < spec.size; s++) {
        if (lx >= 0 && lx < 16 && lz >= 0 && lz < 16 && y >= spec.minY && y <= spec.maxY) {
          const current = column.getBlockState(lx, y, lz);
          if (current === stone || current === deepslate) {
            const target = y < 0 ? deep : normal;
            column.setBlockState(lx, y, lz, target);
            count++;
            ores++;
            if (y < 0) deepslateOres++;
            placedAny = true;
          }
        }
        lx = Math.max(0, Math.min(15, lx + rng.nextInt(3) - 1));
        lz = Math.max(0, Math.min(15, lz + rng.nextInt(3) - 1));
        y = Math.max(spec.minY, Math.min(spec.maxY, y + rng.nextInt(3) - 1));
      }
      if (placedAny) veinsPlaced++;
    }
    byOre[spec.name] = count;
  }
  return { ores, veins: veinsPlaced, deepslateOres, byOre };
}
