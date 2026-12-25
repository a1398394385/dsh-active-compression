import type { Vec3 } from "@mc/math";

export type SkyDimension = "overworld" | "end" | "nether";
export type SkyWeather = "clear" | "rain" | "thunder";

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface Star {
  x: number;
  y: number;
  z: number;
  brightness: number;
}

export interface SkyInput {
  dayTime: number;
  dimension?: SkyDimension;
  weather?: SkyWeather;
  seed?: number;
}

export interface SkyState {
  dayTime: number;
  dimension: SkyDimension;
  weather: SkyWeather;
  seed: number;
  zenith: RGB;
  horizon: RGB;
  sunColor: RGB;
  moonColor: RGB;
  fogColor: RGB;
  fogDensity: number;
  starStrength: number;
  sunDirection: Vec3;
  moonDirection: Vec3;
  sunVisible: boolean;
  moonVisible: boolean;
  stars: Star[];
}

export interface SkyPalette {
  zenith: RGB;
  horizon: RGB;
}

export const SKY_COLORS: Record<"day" | "night" | "sunrise" | "sunset", SkyPalette> = {
  day: {
    zenith: { r: 0.32, g: 0.55, b: 0.92 },
    horizon: { r: 0.72, g: 0.84, b: 0.98 },
  },
  sunrise: {
    zenith: { r: 0.38, g: 0.55, b: 0.82 },
    horizon: { r: 0.98, g: 0.72, b: 0.48 },
  },
  sunset: {
    zenith: { r: 0.34, g: 0.36, b: 0.66 },
    horizon: { r: 0.86, g: 0.48, b: 0.36 },
  },
  night: {
    zenith: { r: 0.015, g: 0.025, b: 0.07 },
    horizon: { r: 0.06, g: 0.09, b: 0.17 },
  },
};

const KEYFRAMES: Array<{ time: number; palette: SkyPalette }> = [
  { time: 0, palette: SKY_COLORS.sunrise },
  { time: 2000, palette: SKY_COLORS.day },
  { time: 10000, palette: SKY_COLORS.day },
  { time: 12000, palette: SKY_COLORS.sunset },
  { time: 14000, palette: SKY_COLORS.night },
  { time: 22000, palette: SKY_COLORS.night },
  { time: 24000, palette: SKY_COLORS.sunrise },
];

const DAY_TICKS = 24000;

export function clampRGB(value: RGB): RGB {
  return {
    r: Math.max(0, Math.min(1, value.r)),
    g: Math.max(0, Math.min(1, value.g)),
    b: Math.max(0, Math.min(1, value.b)),
  };
}

export function mixRGB(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  };
}

export function rgbBrightness(color: RGB): number {
  return color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
}

function normalizeTime(dayTime: number): number {
  if (!Number.isFinite(dayTime)) return 0;
  const wrapped = ((dayTime % DAY_TICKS) + DAY_TICKS) % DAY_TICKS;
  return wrapped;
}

export function overworldPaletteAt(dayTime: number): SkyPalette {
  const time = normalizeTime(dayTime);
  let prev = KEYFRAMES[0]!;
  let next = KEYFRAMES[1]!;
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i]!;
    const b = KEYFRAMES[i + 1]!;
    if (time >= a.time && time <= b.time) {
      prev = a;
      next = b;
      break;
    }
  }
  const span = Math.max(1, next.time - prev.time);
  const t = Math.max(0, Math.min(1, (time - prev.time) / span));
  return {
    zenith: mixRGB(prev.palette.zenith, next.palette.zenith, t),
    horizon: mixRGB(prev.palette.horizon, next.palette.horizon, t),
  };
}

export function generateStars(seed: number, count = 160): Star[] {
  let state = (seed >>> 0) ^ 0x9e3779b9;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const stars: Star[] = [];
  for (let i = 0; i < count; i++) {
    const z = next() * 2 - 1;
    const theta = next() * Math.PI * 2;
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    stars.push({
      x: Math.cos(theta) * r,
      y: z,
      z: Math.sin(theta) * r,
      brightness: 0.35 + next() * 0.65,
    });
  }
  return stars;
}

export function sunDirectionAt(dayTime: number): Vec3 {
  const angle = (normalizeTime(dayTime) / DAY_TICKS) * Math.PI * 2;
  const x = Math.cos(angle);
  const y = Math.sin(angle);
  const z = 0.22;
  const len = Math.hypot(x, y, z);
  return { x: x / len, y: y / len, z: z / len };
}

export function moonDirectionAt(dayTime: number): Vec3 {
  const sun = sunDirectionAt(dayTime);
  return { x: -sun.x, y: -sun.y, z: -sun.z };
}

function fogDensityFor(weather: SkyWeather, nightFactor: number): number {
  const base = weather === "thunder" ? 0.016 : weather === "rain" ? 0.009 : 0.0035;
  return base * (1 + nightFactor * 0.25);
}

export function evaluateSky(input: SkyInput): SkyState {
  const dimension = input.dimension ?? "overworld";
  const weather = input.weather ?? "clear";
  const seed = (input.seed ?? 12345) >>> 0;
  const dayTime = normalizeTime(input.dayTime);
  const sunDirection = sunDirectionAt(dayTime);
  const moonDirection = moonDirectionAt(dayTime);
  const stars = generateStars(seed, 160);
  if (dimension === "end") {
    const zenith: RGB = { r: 0.05, g: 0.02, b: 0.12 };
    const horizon: RGB = { r: 0.16, g: 0.08, b: 0.24 };
    return {
      dayTime,
      dimension,
      weather,
      seed,
      zenith,
      horizon,
      sunColor: { r: 0, g: 0, b: 0 },
      moonColor: { r: 0, g: 0, b: 0 },
      fogColor: horizon,
      fogDensity: 0.004,
      starStrength: 1,
      sunDirection,
      moonDirection,
      sunVisible: false,
      moonVisible: false,
      stars,
    };
  }
  if (dimension === "nether") {
    const zenith: RGB = { r: 0.18, g: 0.04, b: 0.03 };
    const horizon: RGB = { r: 0.42, g: 0.12, b: 0.06 };
    return {
      dayTime,
      dimension,
      weather,
      seed,
      zenith,
      horizon,
      sunColor: { r: 0, g: 0, b: 0 },
      moonColor: { r: 0, g: 0, b: 0 },
      fogColor: horizon,
      fogDensity: 0.02,
      starStrength: 0,
      sunDirection,
      moonDirection,
      sunVisible: false,
      moonVisible: false,
      stars: [],
    };
  }
  const palette = overworldPaletteAt(dayTime);
  const dayFactor = Math.max(0, Math.min(1, sunDirection.y * 1.4 + 0.25));
  const nightFactor = 1 - dayFactor;
  const weatherGray: RGB = { r: 0.34, g: 0.37, b: 0.42 };
  const weatherMix = weather === "thunder" ? 0.72 : weather === "rain" ? 0.48 : 0;
  const zenith = clampRGB(mixRGB(palette.zenith, weatherGray, weatherMix * 0.7));
  const horizon = clampRGB(mixRGB(palette.horizon, weatherGray, weatherMix));
  const sunColor: RGB = { r: 1.0, g: 0.88, b: 0.62 };
  const moonColor: RGB = { r: 0.78, g: 0.84, b: 0.96 };
  const fogColor = mixRGB(horizon, zenith, 0.2);
  const overcastStars = weather === "clear" ? 1 : weather === "rain" ? 0.35 : 0.1;
  const starStrength = Math.max(0, Math.min(1, (nightFactor - 0.15) / 0.55)) * overcastStars;
  return {
    dayTime,
    dimension,
    weather,
    seed,
    zenith,
    horizon,
    sunColor,
    moonColor,
    fogColor,
    fogDensity: fogDensityFor(weather, nightFactor),
    starStrength,
    sunDirection,
    moonDirection,
    sunVisible: sunDirection.y > -0.05,
    moonVisible: moonDirection.y > -0.05,
    stars,
  };
}

export function fogColorForSky(sky: SkyState): RGB {
  return sky.fogColor;
}
