// 天空/天体/星空/距离雾纯函数：日夜颜色插值、太阳月亮位置、确定性星空与天气雾参数。

import { SeededRng } from '@mc/math';

export const DAY_TICKS = 24000;
export const SUNRISE_TICKS = 0;
export const NOON_TICKS = 6000;
export const SUNSET_TICKS = 12000;
export const MIDNIGHT_TICKS = 18000;

export type SkyDimension = 'overworld' | 'end';
export interface WeatherState { rain?: number; thunder?: number; }
export type RGB = [number, number, number];

export interface SkyColors {
  zenith: RGB;
  horizon: RGB;
  fog: RGB;
  sun: RGB;
  moon: RGB;
}

export interface SkyState {
  timeTicks: number;
  phase: number;
  colors: SkyColors;
  sunDirection: [number, number, number];
  moonDirection: [number, number, number];
  sunVisible: boolean;
  moonVisible: boolean;
  sunriseStrength: number;
  starVisibility: number;
  weather: Required<WeatherState>;
}

export interface FogState {
  color: RGB;
  start: number;
  end: number;
  density: number;
  rain: number;
  thunder: number;
}

export interface StarField {
  seed: number;
  dimension: SkyDimension;
  count: number;
  positions: Float32Array;
}

function clamp01(value: number): number { return Math.max(0, Math.min(1, value)); }
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function normalizeTicks(timeTicks: number): number { return ((timeTicks % DAY_TICKS) + DAY_TICKS) % DAY_TICKS; }

const SUNRISE: SkyColors = {
  zenith: [0.18, 0.26, 0.52],
  horizon: [0.96, 0.57, 0.30],
  fog: [0.86, 0.58, 0.40],
  sun: [1.0, 0.86, 0.58],
  moon: [0.82, 0.88, 1.0],
};
const DAY: SkyColors = {
  zenith: [0.23, 0.50, 0.90],
  horizon: [0.66, 0.82, 0.96],
  fog: [0.67, 0.81, 0.93],
  sun: [1.0, 0.96, 0.82],
  moon: [0.84, 0.90, 1.0],
};
const SUNSET: SkyColors = {
  zenith: [0.17, 0.18, 0.45],
  horizon: [0.86, 0.38, 0.46],
  fog: [0.72, 0.42, 0.48],
  sun: [1.0, 0.66, 0.48],
  moon: [0.86, 0.84, 1.0],
};
const NIGHT: SkyColors = {
  zenith: [0.015, 0.025, 0.075],
  horizon: [0.04, 0.06, 0.13],
  fog: [0.035, 0.055, 0.12],
  sun: [0.72, 0.80, 1.0],
  moon: [0.84, 0.90, 1.0],
};

const KEY_ANCHORS: Array<{ phase: number; colors: SkyColors }> = [
  { phase: 0, colors: SUNRISE },
  { phase: 0.25, colors: DAY },
  { phase: 0.5, colors: SUNSET },
  { phase: 0.75, colors: NIGHT },
];

export function skyColors(timeTicks: number, weather: WeatherState = {}): SkyColors {
  const phase = normalizeTicks(timeTicks) / DAY_TICKS;
  let lower = KEY_ANCHORS[0]!;
  let upper = KEY_ANCHORS[0]!;
  for (let i = 0; i < KEY_ANCHORS.length; i++) {
    const current = KEY_ANCHORS[i]!;
    const next = KEY_ANCHORS[(i + 1) % KEY_ANCHORS.length]!;
    const end = i === KEY_ANCHORS.length - 1 ? 1 : next.phase;
    if (phase >= current.phase && phase <= end) { lower = current; upper = next; break; }
  }
  const endPhase = upper.phase <= lower.phase && upper.phase === 0 ? 1 : upper.phase;
  const rawT = (phase - lower.phase) / Math.max(1e-6, endPhase - lower.phase);
  const t = smoothstep(0, 1, clamp01(rawT));
  const rain = clamp01(weather.rain ?? 0);
  const thunder = clamp01(weather.thunder ?? 0);
  const storm = clamp01(rain * 0.6 + thunder);
  const mixColors = (key: keyof SkyColors): RGB => {
    const blended = mixRgb(lower.colors[key], upper.colors[key], t);
    const stormColor: RGB = [0.32, 0.35, 0.39];
    return mixRgb(blended, stormColor, storm * (key === 'sun' || key === 'moon' ? 0 : 0.55));
  };
  return {
    zenith: mixColors('zenith'),
    horizon: mixColors('horizon'),
    fog: mixColors('fog'),
    sun: mixColors('sun'),
    moon: mixColors('moon'),
  };
}

export function skyBrightness(colors: SkyColors): number {
  return 0.35 * (colors.zenith[0] + colors.zenith[1] + colors.zenith[2]) / 3 + 0.65 * (colors.horizon[0] + colors.horizon[1] + colors.horizon[2]) / 3;
}

export function sunDirection(timeTicks: number): [number, number, number] {
  const angle = (normalizeTicks(timeTicks) / DAY_TICKS) * Math.PI * 2;
  return [Math.cos(angle), Math.sin(angle), 0];
}

export function moonDirection(timeTicks: number): [number, number, number] {
  const sun = sunDirection(timeTicks);
  return [-sun[0], -sun[1], -sun[2]];
}

export function starVisibility(timeTicks: number, dimension: SkyDimension = 'overworld'): number {
  if (dimension === 'end') return 1;
  const sun = sunDirection(timeTicks);
  return clamp01(smoothstep(0.18, -0.12, sun[1]));
}

export function skyState(timeTicks: number, weather: WeatherState = {}, dimension: SkyDimension = 'overworld'): SkyState {
  const normalized = normalizeTicks(timeTicks);
  const colors = skyColors(normalized, weather);
  const sun = sunDirection(normalized);
  const moon = moonDirection(normalized);
  const sunVisible = sun[1] > -0.04;
  const moonVisible = moon[1] > -0.04;
  return {
    timeTicks: normalized,
    phase: normalized / DAY_TICKS,
    colors,
    sunDirection: sun,
    moonDirection: moon,
    sunVisible,
    moonVisible,
    sunriseStrength: clamp01(1 - Math.abs(sun[1]) * 3.2),
    starVisibility: starVisibility(normalized, dimension),
    weather: { rain: clamp01(weather.rain ?? 0), thunder: clamp01(weather.thunder ?? 0) },
  };
}

export function generateStarField(seed: number, dimension: SkyDimension = 'overworld', count = 600): StarField {
  const rng = new SeededRng(seed);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const rotation = rng.nextFloat() * Math.PI * 2;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const y = 1 - ((i + 0.5) / count) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i + rotation + rng.nextFloat() * 0.02;
    const x = Math.cos(theta) * radius;
    const z = Math.sin(theta) * radius;
    positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
  }
  return { seed, dimension, count, positions };
}

export function fogState(timeTicks: number, renderDistanceChunks = 8, weather: WeatherState = {}): FogState {
  const colors = skyColors(timeTicks, weather);
  const rain = clamp01(weather.rain ?? 0);
  const thunder = clamp01(weather.thunder ?? 0);
  const distance = Math.max(1, renderDistanceChunks) * 16;
  const weatherThickness = 1 + rain * 1.4 + thunder * 2.6;
  const end = Math.max(16, distance / weatherThickness);
  const start = Math.max(0, end * 0.52);
  return { color: colors.fog, start, end, density: weatherThickness, rain, thunder };
}
