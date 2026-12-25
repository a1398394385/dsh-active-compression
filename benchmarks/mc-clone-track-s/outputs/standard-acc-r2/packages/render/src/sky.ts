export interface SkyColor {
  r: number;
  g: number;
  b: number;
}

export interface SkyState {
  dayFraction: number;
  zenith: SkyColor;
  horizon: SkyColor;
  sunDir: [number, number, number];
  moonDir: [number, number, number];
  sunColor: SkyColor;
  moonColor: SkyColor;
  sunVisible: boolean;
  moonVisible: boolean;
  starsVisible: boolean;
  starSeed: number;
  weather: WeatherKind;
  fogColor: SkyColor;
  fogDensity: number;
}

export type WeatherKind = 'clear' | 'rain' | 'thunder';
export type DimensionKind = 'overworld' | 'end' | 'nether';

interface SkyKeyframe {
  t: number;
  zenith: SkyColor;
  horizon: SkyColor;
}

const KEYFRAMES: readonly SkyKeyframe[] = [
  { t: 0.0, zenith: { r: 0.24, g: 0.33, b: 0.62 }, horizon: { r: 0.98, g: 0.64, b: 0.38 } },
  { t: 0.25, zenith: { r: 0.25, g: 0.52, b: 0.95 }, horizon: { r: 0.72, g: 0.86, b: 0.98 } },
  { t: 0.5, zenith: { r: 0.22, g: 0.24, b: 0.48 }, horizon: { r: 0.96, g: 0.42, b: 0.24 } },
  { t: 0.75, zenith: { r: 0.012, g: 0.018, b: 0.065 }, horizon: { r: 0.05, g: 0.07, b: 0.15 } },
  { t: 1.0, zenith: { r: 0.24, g: 0.33, b: 0.62 }, horizon: { r: 0.98, g: 0.64, b: 0.38 } },
];

const WEATHER_FOG: Readonly<Record<WeatherKind, number>> = Object.freeze({
  clear: 1.0,
  rain: 1.85,
  thunder: 2.7,
});

function normalizeFraction(value: number): number {
  const wrapped = value - Math.floor(value);
  return wrapped < 0 ? wrapped + 1 : wrapped;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpColor(a: SkyColor, b: SkyColor, t: number): SkyColor {
  return { r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t), b: lerp(a.b, b.b, t) };
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

export function skyColorsAt(dayFraction: number): { zenith: SkyColor; horizon: SkyColor } {
  const f = normalizeFraction(dayFraction);
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i]!;
    const b = KEYFRAMES[i + 1]!;
    if (f >= a.t && f <= b.t) {
      const raw = b.t === a.t ? 0 : (f - a.t) / (b.t - a.t);
      const t = smoothstep(raw);
      return {
        zenith: lerpColor(a.zenith, b.zenith, t),
        horizon: lerpColor(a.horizon, b.horizon, t),
      };
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1]!;
  return { zenith: { ...last.zenith }, horizon: { ...last.horizon } };
}

function normalizeVec3(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z);
  if (len === 0) return [0, 1, 0];
  return [x / len, y / len, z / len];
}

export function sunDirectionAt(dayFraction: number): [number, number, number] {
  const angle = (normalizeFraction(dayFraction) - 0.25) * Math.PI * 2;
  return normalizeVec3(Math.sin(angle) * 0.72, Math.cos(angle), Math.sin(angle) * 0.34);
}

export function moonDirectionAt(dayFraction: number): [number, number, number] {
  const [x, y, z] = sunDirectionAt(dayFraction);
  return [-x, -y, -z];
}

export function isCelestialVisible(dirY: number): boolean {
  return dirY > -0.04;
}

export interface Star {
  x: number;
  y: number;
  z: number;
  brightness: number;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateStars(seed: number, count = 320): Star[] {
  const main = mulberry32(seed >>> 0);
  const secondarySeed = Math.imul(seed >>> 0 ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  const secondary = mulberry32(secondarySeed);
  const stars: Star[] = [];
  for (let i = 0; i < count; i++) {
    const u = main();
    const v = main();
    const theta = u * Math.PI * 2;
    const z = v * 2 - 1;
    const radius = Math.sqrt(Math.max(0, 1 - z * z));
    const x = radius * Math.cos(theta);
    const y = radius * Math.sin(theta);
    const d = Math.hypot(x, y, z) || 1;
    const brightness = 0.35 + secondary() * 0.65;
    stars.push({ x: x / d, y: y / d, z: z / d, brightness });
  }
  return stars;
}

export function fogDensityForWeather(weather: WeatherKind): number {
  return WEATHER_FOG[weather];
}

export interface SkyStateInput {
  dayFraction: number;
  seed?: number;
  weather?: WeatherKind;
  dimension?: DimensionKind;
}

export function skyStateAt(input: SkyStateInput | number): SkyState {
  const normalized: SkyStateInput =
    typeof input === 'number' ? { dayFraction: input } : input;
  const dayFraction = normalizeFraction(normalized.dayFraction);
  const seed = normalized.seed ?? 12345;
  const weather = normalized.weather ?? 'clear';
  const dimension = normalized.dimension ?? 'overworld';
  const { zenith, horizon } = skyColorsAt(dayFraction);
  const sunDir = sunDirectionAt(dayFraction);
  const moonDir = moonDirectionAt(dayFraction);
  const dayFactor = Math.max(0, Math.min(1, Math.sin(Math.max(0, Math.cos((dayFraction - 0.25) * Math.PI * 2)) * Math.PI * 0.5)));
  const nightFactor = 1 - dayFactor;
  const fogDensity = fogDensityForWeather(weather);
  const fogColor = lerpColor(horizon, zenith, 0.25);
  const starsVisible = dimension === 'end' || (dimension === 'overworld' && nightFactor > 0.2);
  const endZenith = { r: 0.015, g: 0.01, b: 0.04 };
  const endHorizon = { r: 0.09, g: 0.05, b: 0.16 };
  return {
    dayFraction,
    zenith: dimension === 'end' ? endZenith : zenith,
    horizon: dimension === 'end' ? endHorizon : horizon,
    sunDir,
    moonDir,
    sunColor: { r: 1.0, g: 0.92, b: 0.72 },
    moonColor: { r: 0.82, g: 0.88, b: 1.0 },
    sunVisible: dimension === 'overworld' && isCelestialVisible(sunDir[1]!),
    moonVisible: dimension === 'overworld' && isCelestialVisible(moonDir[1]!),
    starsVisible,
    starSeed: seed >>> 0,
    weather,
    fogColor: dimension === 'end' ? lerpColor(endHorizon, endZenith, 0.25) : fogColor,
    fogDensity,
  };
}
