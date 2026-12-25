// 生物群系定义（15 种）与基于气候噪声最近点搜索的生物群系源。

import { PerlinNoise, fbm2 } from '@mc/math';

export const BIOME = {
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

export interface BiomeDefinition {
  id: number;
  name: string;
  surface: string;
  subSurface: string;
  underWater: string;
  temperature: number;
  humidity: number;
  continentalness: number;
  erosion: number;
  weirdness: number;
  ocean: boolean;
}

export const BIOMES: readonly BiomeDefinition[] = [
  { id: 0, name: 'ocean', surface: 'gravel', subSurface: 'gravel', underWater: 'gravel', temperature: 0.2, humidity: 0.2, continentalness: -0.5, erosion: 0.2, weirdness: 0, ocean: true },
  { id: 1, name: 'deep_ocean', surface: 'stone', subSurface: 'stone', underWater: 'gravel', temperature: 0.2, humidity: 0.2, continentalness: -0.85, erosion: 0.2, weirdness: 0, ocean: true },
  { id: 2, name: 'beach', surface: 'sand', subSurface: 'sand', underWater: 'sand', temperature: 0.3, humidity: 0.3, continentalness: -0.1, erosion: 0.3, weirdness: 0, ocean: false },
  { id: 3, name: 'plains', surface: 'grass_block', subSurface: 'dirt', underWater: 'sand', temperature: 0.3, humidity: 0.1, continentalness: 0.1, erosion: 0.3, weirdness: 0.1, ocean: false },
  { id: 4, name: 'forest', surface: 'grass_block', subSurface: 'dirt', underWater: 'gravel', temperature: 0.3, humidity: 0.5, continentalness: 0.25, erosion: 0.2, weirdness: -0.1, ocean: false },
  { id: 5, name: 'birch_forest', surface: 'grass_block', subSurface: 'dirt', underWater: 'gravel', temperature: 0.1, humidity: 0.45, continentalness: 0.25, erosion: 0.05, weirdness: 0.2, ocean: false },
  { id: 6, name: 'taiga', surface: 'grass_block', subSurface: 'dirt', underWater: 'gravel', temperature: -0.5, humidity: 0.4, continentalness: 0.25, erosion: 0.1, weirdness: 0.1, ocean: false },
  { id: 7, name: 'snowy_taiga', surface: 'snow_block', subSurface: 'dirt', underWater: 'gravel', temperature: -0.9, humidity: 0.4, continentalness: 0.3, erosion: 0.1, weirdness: -0.1, ocean: false },
  { id: 8, name: 'desert', surface: 'sand', subSurface: 'sand', underWater: 'sand', temperature: 0.85, humidity: -0.85, continentalness: 0.2, erosion: 0.25, weirdness: 0.1, ocean: false },
  { id: 9, name: 'savanna', surface: 'grass_block', subSurface: 'dirt', underWater: 'sand', temperature: 0.8, humidity: -0.3, continentalness: 0.2, erosion: 0.3, weirdness: 0.2, ocean: false },
  { id: 10, name: 'jungle', surface: 'grass_block', subSurface: 'dirt', underWater: 'clay', temperature: 0.85, humidity: 0.85, continentalness: 0.2, erosion: 0.2, weirdness: 0.1, ocean: false },
  { id: 11, name: 'swamp', surface: 'grass_block', subSurface: 'dirt', underWater: 'clay', temperature: 0.55, humidity: 0.8, continentalness: 0.02, erosion: -0.3, weirdness: 0.2, ocean: false },
  { id: 12, name: 'mountains', surface: 'stone', subSurface: 'stone', underWater: 'gravel', temperature: -0.1, humidity: 0.1, continentalness: 0.55, erosion: -0.7, weirdness: 0.4, ocean: false },
  { id: 13, name: 'cherry_grove', surface: 'grass_block', subSurface: 'dirt', underWater: 'gravel', temperature: 0.15, humidity: 0.4, continentalness: 0.35, erosion: 0.3, weirdness: 0.8, ocean: false },
  { id: 14, name: 'river', surface: 'sand', subSurface: 'sand', underWater: 'sand', temperature: 0.3, humidity: 0.5, continentalness: -0.03, erosion: 0, weirdness: -0.6, ocean: false },
];

export function getBiomeDefinition(id: number): BiomeDefinition {
  const biome = BIOMES[id];
  if (!biome) throw new RangeError(`未知生物群系 id: ${id}`);
  return biome;
}

export interface ClimateSample { temperature: number; humidity: number; continentalness: number; erosion: number; weirdness: number; }

function clampClimate(value: number): number {
  return Math.min(1, Math.max(-1, value));
}

function mixSeed(seed: number, salt: number): number {
  let h = (seed | 0) ^ Math.imul(salt, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export class BiomeSource {
  readonly seed: number;
  private readonly continentalNoise: PerlinNoise;
  private readonly erosionNoise: PerlinNoise;
  private readonly temperatureNoise: PerlinNoise;
  private readonly humidityNoise: PerlinNoise;
  private readonly weirdnessNoise: PerlinNoise;

  constructor(seed: number) {
    this.seed = seed;
    this.continentalNoise = new PerlinNoise(mixSeed(seed, 101));
    this.erosionNoise = new PerlinNoise(mixSeed(seed, 202));
    this.temperatureNoise = new PerlinNoise(mixSeed(seed, 303));
    this.humidityNoise = new PerlinNoise(mixSeed(seed, 404));
    this.weirdnessNoise = new PerlinNoise(mixSeed(seed, 505));
  }

  climateAt(x: number, z: number): ClimateSample {
    return {
      temperature: clampClimate(fbm2(this.temperatureNoise, x * 0.005, z * 0.005, 2) * 2.1),
      humidity: clampClimate(fbm2(this.humidityNoise, x * 0.005, z * 0.005, 2) * 2.1),
      continentalness: clampClimate(fbm2(this.continentalNoise, x * 0.0025, z * 0.0025, 3) * 2.1),
      erosion: clampClimate(fbm2(this.erosionNoise, x * 0.004, z * 0.004, 2) * 2.1),
      weirdness: clampClimate(fbm2(this.weirdnessNoise, x * 0.005, z * 0.005, 2) * 2.1),
    };
  }

  biomeAt(x: number, z: number): number {
    const climate = this.climateAt(x, z);
    let bestId: number = BIOME.OCEAN;
    let bestDistance = Infinity;
    for (const biome of BIOMES) {
      const dc = (climate.continentalness - biome.continentalness) * 2.6;
      const dt = (climate.temperature - biome.temperature) * 1.0;
      const dh = (climate.humidity - biome.humidity) * 1.0;
      const de = (climate.erosion - biome.erosion) * 0.8;
      const dw = (climate.weirdness - biome.weirdness) * 0.6;
      const distance = dc * dc + dt * dt + dh * dh + de * de + dw * dw;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestId = biome.id;
      }
    }
    return bestId;
  }

  biomeAtY(x: number, _y: number, z: number): number {
    return this.biomeAt(x, z);
  }
}
