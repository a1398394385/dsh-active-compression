import { PerlinNoise } from '@mc/math';

export type BiomeSurfaceBlock = 'grass_block' | 'sand' | 'gravel' | 'stone' | 'snow_block';

export interface BiomeDefinition {
  readonly id: number;
  readonly name: string;
  readonly temperature: number;
  readonly humidity: number;
  readonly continentalness: number;
  readonly erosion: number;
  readonly weirdness: number;
  readonly surface: BiomeSurfaceBlock;
  readonly subSurface: string;
  readonly underWater: string;
}

export const BIOME_NAMES = [
  'ocean',
  'deep_ocean',
  'beach',
  'plains',
  'forest',
  'birch_forest',
  'taiga',
  'snowy_taiga',
  'desert',
  'savanna',
  'jungle',
  'swamp',
  'mountains',
  'cherry_grove',
  'river',
] as const;

export const BIOME_IDS = {
  OCEAN: 0,
  DEEP_OCEAN: 1,
  BEACH: 2,
  PLAINS: 3,
  FOREST: 4,
  BIRCH_FOREST: 5,
  TAIGA: 6,
  SNOWY_TAIGA: 7,
  DESERT: 8,
  SAVANNA: 9,
  JUNGLE: 10,
  SWAMP: 11,
  MOUNTAINS: 12,
  CHERRY_GROVE: 13,
  RIVER: 14,
} as const;

export const BIOMES: readonly BiomeDefinition[] = [
  { id: 0, name: 'ocean', temperature: 0.5, humidity: 0.5, continentalness: -0.55, erosion: 0.0, weirdness: 0.0, surface: 'gravel', subSurface: 'clay', underWater: 'sand' },
  { id: 1, name: 'deep_ocean', temperature: 0.5, humidity: 0.5, continentalness: -0.95, erosion: 0.0, weirdness: 0.0, surface: 'gravel', subSurface: 'gravel', underWater: 'gravel' },
  { id: 2, name: 'beach', temperature: 0.5, humidity: 0.5, continentalness: -0.15, erosion: -0.1, weirdness: 0.0, surface: 'sand', subSurface: 'sandstone', underWater: 'sand' },
  { id: 3, name: 'plains', temperature: 0.55, humidity: 0.1, continentalness: 0.35, erosion: 0.25, weirdness: 0.0, surface: 'grass_block', subSurface: 'dirt', underWater: 'gravel' },
  { id: 4, name: 'forest', temperature: 0.4, humidity: 0.55, continentalness: 0.35, erosion: 0.2, weirdness: 0.2, surface: 'grass_block', subSurface: 'dirt', underWater: 'gravel' },
  { id: 5, name: 'birch_forest', temperature: 0.15, humidity: 0.5, continentalness: 0.35, erosion: 0.2, weirdness: -0.3, surface: 'grass_block', subSurface: 'dirt', underWater: 'gravel' },
  { id: 6, name: 'taiga', temperature: -0.35, humidity: 0.55, continentalness: 0.35, erosion: 0.15, weirdness: 0.2, surface: 'grass_block', subSurface: 'dirt', underWater: 'gravel' },
  { id: 7, name: 'snowy_taiga', temperature: -0.8, humidity: 0.45, continentalness: 0.35, erosion: 0.1, weirdness: 0.2, surface: 'snow_block', subSurface: 'dirt', underWater: 'gravel' },
  { id: 8, name: 'desert', temperature: 0.85, humidity: -0.75, continentalness: 0.4, erosion: 0.4, weirdness: 0.0, surface: 'sand', subSurface: 'sandstone', underWater: 'sand' },
  { id: 9, name: 'savanna', temperature: 0.8, humidity: 0.15, continentalness: 0.4, erosion: 0.1, weirdness: 0.1, surface: 'grass_block', subSurface: 'dirt', underWater: 'sand' },
  { id: 10, name: 'jungle', temperature: 0.85, humidity: 0.85, continentalness: 0.35, erosion: -0.1, weirdness: 0.2, surface: 'grass_block', subSurface: 'dirt', underWater: 'gravel' },
  { id: 11, name: 'swamp', temperature: 0.55, humidity: 0.85, continentalness: 0.05, erosion: -0.3, weirdness: 0.4, surface: 'grass_block', subSurface: 'dirt', underWater: 'clay' },
  { id: 12, name: 'mountains', temperature: 0.0, humidity: 0.3, continentalness: 0.75, erosion: -0.85, weirdness: 0.0, surface: 'stone', subSurface: 'stone', underWater: 'gravel' },
  { id: 13, name: 'cherry_grove', temperature: 0.25, humidity: 0.65, continentalness: 0.45, erosion: -0.2, weirdness: -0.6, surface: 'grass_block', subSurface: 'dirt', underWater: 'gravel' },
  { id: 14, name: 'river', temperature: 0.5, humidity: 0.6, continentalness: -0.05, erosion: -0.4, weirdness: 0.7, surface: 'sand', subSurface: 'clay', underWater: 'sand' },
];

export const BIOME_COUNT = BIOMES.length;

const byName = new Map<string, BiomeDefinition>(BIOMES.map((biome) => [biome.name, biome]));

export function biomeById(id: number): BiomeDefinition {
  const biome = BIOMES[id];
  if (!biome) throw new RangeError(`未知群系 id: ${id}`);
  return biome;
}

export function biomeByName(name: string): BiomeDefinition {
  const biome = byName.get(name);
  if (!biome) throw new Error(`未知群系: ${name}`);
  return biome;
}

export interface ClimateSample {
  temperature: number;
  humidity: number;
  continentalness: number;
  erosion: number;
  weirdness: number;
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

export class BiomeSource {
  private readonly noises = new Map<number, PerlinNoise>();

  constructor(readonly seed = 0) {}

  private noise(offset: number): PerlinNoise {
    const key = (this.seed + offset) >>> 0;
    let instance = this.noises.get(key);
    if (!instance) {
      instance = new PerlinNoise(key);
      this.noises.set(key, instance);
    }
    return instance;
  }

  climateAt(x: number, z: number): ClimateSample {
    const temperature = clampUnit(this.noise(21).noise2(x * 0.0042, z * 0.0042) * 1.8);
    const humidity = clampUnit(this.noise(22).noise2(x * 0.00455, z * 0.00455) * 1.8);
    const continentalness = clampUnit(this.noise(11).noise2(x * 0.00315, z * 0.00315) * 2.4);
    const erosion = clampUnit(this.noise(31).noise2(x * 0.00735, z * 0.00735) * 1.8);
    const weirdness = clampUnit(this.noise(41).noise2(x * 0.0049, z * 0.0049) * 1.8);
    return { temperature, humidity, continentalness, erosion, weirdness };
  }

  biomeAt(x: number, z: number): number {
    const climate = this.climateAt(x, z);
    let bestId = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const biome of BIOMES) {
      const dTemp = (climate.temperature - biome.temperature) * 1.0;
      const dHum = (climate.humidity - biome.humidity) * 1.0;
      const dCont = (climate.continentalness - biome.continentalness) * 2.2;
      const dEro = (climate.erosion - biome.erosion) * 0.8;
      const dWeird = (climate.weirdness - biome.weirdness) * 0.35;
      const distance = dTemp * dTemp + dHum * dHum + dCont * dCont + dEro * dEro + dWeird * dWeird;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestId = biome.id;
      }
    }
    return bestId;
  }

  biomeNameAt(x: number, z: number): string {
    return BIOMES[this.biomeAt(x, z)]!.name;
  }
}
