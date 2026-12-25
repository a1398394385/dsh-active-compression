import { PerlinNoise } from "@mc/math";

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

export type BiomeId = (typeof BIOME)[keyof typeof BIOME];
export type SurfaceBlockName = "grass_block" | "sand" | "gravel" | "stone" | "snow_block";
export type UnderWaterBlockName = "gravel" | "clay" | "sand";

export interface BiomeClimate {
  temperature: number;
  humidity: number;
  continentalness: number;
  erosion: number;
  weirdness: number;
}

export interface BiomeDef {
  id: BiomeId;
  name: string;
  surface: SurfaceBlockName;
  subSurface: string;
  underWater: UnderWaterBlockName;
  climate: BiomeClimate;
}

export const BIOMES: readonly BiomeDef[] = [
  {
    id: BIOME.OCEAN,
    name: "ocean",
    surface: "gravel",
    subSurface: "gravel",
    underWater: "gravel",
    climate: { temperature: 0, humidity: 0.5, continentalness: -0.7, erosion: 0.2, weirdness: 0 },
  },
  {
    id: BIOME.DEEP_OCEAN,
    name: "deep_ocean",
    surface: "gravel",
    subSurface: "gravel",
    underWater: "gravel",
    climate: { temperature: 0, humidity: 0.5, continentalness: -1, erosion: 0.1, weirdness: 0 },
  },
  {
    id: BIOME.BEACH,
    name: "beach",
    surface: "sand",
    subSurface: "sand",
    underWater: "sand",
    climate: { temperature: 0.3, humidity: 0.3, continentalness: 0, erosion: 0.3, weirdness: 0 },
  },
  {
    id: BIOME.PLAINS,
    name: "plains",
    surface: "grass_block",
    subSurface: "dirt",
    underWater: "sand",
    climate: { temperature: 0.3, humidity: 0, continentalness: 0.35, erosion: 0.4, weirdness: 0 },
  },
  {
    id: BIOME.FOREST,
    name: "forest",
    surface: "grass_block",
    subSurface: "dirt",
    underWater: "sand",
    climate: { temperature: 0.25, humidity: 0.55, continentalness: 0.4, erosion: 0.25, weirdness: 0.1 },
  },
  {
    id: BIOME.BIRCH_FOREST,
    name: "birch_forest",
    surface: "grass_block",
    subSurface: "dirt",
    underWater: "sand",
    climate: { temperature: 0.1, humidity: 0.55, continentalness: 0.4, erosion: 0.25, weirdness: -0.5 },
  },
  {
    id: BIOME.TAIGA,
    name: "taiga",
    surface: "grass_block",
    subSurface: "dirt",
    underWater: "gravel",
    climate: { temperature: -0.45, humidity: 0.5, continentalness: 0.4, erosion: 0.25, weirdness: 0.25 },
  },
  {
    id: BIOME.SNOWY_TAIGA,
    name: "snowy_taiga",
    surface: "snow_block",
    subSurface: "dirt",
    underWater: "gravel",
    climate: { temperature: -0.85, humidity: 0.45, continentalness: 0.4, erosion: 0.2, weirdness: 0.25 },
  },
  {
    id: BIOME.DESERT,
    name: "desert",
    surface: "sand",
    subSurface: "sand",
    underWater: "sand",
    climate: { temperature: 0.85, humidity: -0.75, continentalness: 0.35, erosion: 0.5, weirdness: 0 },
  },
  {
    id: BIOME.SAVANNA,
    name: "savanna",
    surface: "grass_block",
    subSurface: "dirt",
    underWater: "sand",
    climate: { temperature: 0.8, humidity: -0.15, continentalness: 0.35, erosion: 0.4, weirdness: 0.25 },
  },
  {
    id: BIOME.JUNGLE,
    name: "jungle",
    surface: "grass_block",
    subSurface: "dirt",
    underWater: "sand",
    climate: { temperature: 0.75, humidity: 0.75, continentalness: 0.4, erosion: 0.25, weirdness: 0.35 },
  },
  {
    id: BIOME.SWAMP,
    name: "swamp",
    surface: "grass_block",
    subSurface: "dirt",
    underWater: "clay",
    climate: { temperature: 0.5, humidity: 0.75, continentalness: 0.15, erosion: 0.1, weirdness: 0.8 },
  },
  {
    id: BIOME.MOUNTAINS,
    name: "mountains",
    surface: "stone",
    subSurface: "stone",
    underWater: "gravel",
    climate: { temperature: 0, humidity: 0.2, continentalness: 0.6, erosion: -0.75, weirdness: 0.45 },
  },
  {
    id: BIOME.CHERRY_GROVE,
    name: "cherry_grove",
    surface: "grass_block",
    subSurface: "dirt",
    underWater: "sand",
    climate: { temperature: 0.2, humidity: 0.45, continentalness: 0.4, erosion: 0.25, weirdness: -0.85 },
  },
  {
    id: BIOME.RIVER,
    name: "river",
    surface: "sand",
    subSurface: "sand",
    underWater: "sand",
    climate: { temperature: 0.3, humidity: 0.45, continentalness: 0, erosion: 0.45, weirdness: 0.9 },
  },
];

const OCEAN_BIOME_IDS = new Set<number>([BIOME.OCEAN, BIOME.DEEP_OCEAN]);
const LAND_BIOMES = BIOMES.filter((b) => !OCEAN_BIOME_IDS.has(b.id));
const CLIMATE_WEIGHTS = { temperature: 1.0, humidity: 1.1, continentalness: 1.8, erosion: 0.8, weirdness: 0.9 };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mixSeed(seed: number, salt: number): number {
  return (Math.imul(seed >>> 0, 0x9e3779b1) ^ salt) >>> 0;
}

export class BiomeSource {
  readonly seed: number;
  private readonly temperatureNoise: PerlinNoise;
  private readonly humidityNoise: PerlinNoise;
  private readonly continentNoiseA: PerlinNoise;
  private readonly continentNoiseB: PerlinNoise;
  private readonly erosionNoise: PerlinNoise;
  private readonly weirdNoise: PerlinNoise;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.temperatureNoise = new PerlinNoise(mixSeed(this.seed, 0x101));
    this.humidityNoise = new PerlinNoise(mixSeed(this.seed, 0x202));
    this.continentNoiseA = new PerlinNoise(mixSeed(this.seed, 0x303));
    this.continentNoiseB = new PerlinNoise(mixSeed(this.seed, 0x404));
    this.erosionNoise = new PerlinNoise(mixSeed(this.seed, 0x505));
    this.weirdNoise = new PerlinNoise(mixSeed(this.seed, 0x606));
  }

  climateAt(x: number, z: number): BiomeClimate {
    const temperature = clamp(this.temperatureNoise.noise2(x * 0.018 + 1.3, z * 0.018 - 2.1) * 1.9, -1, 1);
    const humidity = clamp(this.humidityNoise.noise2(x * 0.016 + 7.3, z * 0.016 - 3.1) * 1.9, -1, 1);
    const continentalness = clamp(
      this.continentNoiseA.noise2(x * 0.025, z * 0.025) * 2.1 +
        this.continentNoiseB.noise2(x * 0.06 + 5.5, z * 0.06 - 4.5) * 0.55,
      -1,
      1,
    );
    const erosion = clamp(this.erosionNoise.noise2(x * 0.021 - 4.2, z * 0.021 + 8.5) * 1.9, -1, 1);
    const weirdness = clamp(this.weirdNoise.noise2(x * 0.03 + 3.3, z * 0.03 - 7.7) * 1.9, -1, 1);
    return { temperature, humidity, continentalness, erosion, weirdness };
  }

  biomeAt(x: number, z: number): BiomeId {
    const climate = this.climateAt(x, z);
    if (climate.continentalness < -0.38) return BIOME.DEEP_OCEAN;
    if (climate.continentalness < 0.02) {
      if (climate.continentalness < -0.16) return BIOME.OCEAN;
      return BIOME.BEACH;
    }
    let best: BiomeDef = LAND_BIOMES[0]!;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const biome of LAND_BIOMES) {
      if (biome.id === BIOME.BEACH) continue;
      const target = biome.climate;
      const dt = (climate.temperature - target.temperature) * CLIMATE_WEIGHTS.temperature;
      const dh = (climate.humidity - target.humidity) * CLIMATE_WEIGHTS.humidity;
      const dc = (climate.continentalness - target.continentalness) * CLIMATE_WEIGHTS.continentalness;
      const de = (climate.erosion - target.erosion) * CLIMATE_WEIGHTS.erosion;
      const dw = (climate.weirdness - target.weirdness) * CLIMATE_WEIGHTS.weirdness;
      const distance = dt * dt + dh * dh + dc * dc + de * de + dw * dw;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = biome;
      }
    }
    return best.id;
  }

  biomeName(id: number): string {
    return BIOMES[id]?.name ?? "unknown";
  }
}

