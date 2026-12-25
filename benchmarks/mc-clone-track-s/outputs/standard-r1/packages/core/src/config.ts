import {
  DEFAULT_FOV,
  DEFAULT_RENDER_DISTANCE,
  GUI_SCALE_MAX,
  GUI_SCALE_MIN,
  MAX_FOV,
  MAX_RENDER_DISTANCE,
  MIN_FOV,
  MIN_RENDER_DISTANCE,
} from "./constants";

export const SETTINGS_VERSION = 2;

export interface Settings {
  version: number;
  renderDistance: number;
  fov: number;
  guiScale: number;
  master: number;
  sensitivity: number;
  smoothLighting: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  version: SETTINGS_VERSION,
  renderDistance: DEFAULT_RENDER_DISTANCE,
  fov: DEFAULT_FOV,
  guiScale: 2,
  master: 0.8,
  sensitivity: 0.5,
  smoothLighting: true,
});

export const SETTINGS_SCHEMA = {
  renderDistance: { min: MIN_RENDER_DISTANCE, max: MAX_RENDER_DISTANCE },
  fov: { min: MIN_FOV, max: MAX_FOV },
  guiScale: { min: GUI_SCALE_MIN, max: GUI_SCALE_MAX },
  master: { min: 0, max: 1 },
  sensitivity: { min: 0.05, max: 5 },
} as const;

export interface ValidationResult {
  ok: boolean;
  value?: Settings;
  errors: string[];
}

type NumericField = keyof typeof SETTINGS_SCHEMA;
const NUMERIC_FIELDS: readonly NumericField[] = [
  "renderDistance",
  "fov",
  "guiScale",
  "master",
  "sensitivity",
];

function migrateRawV1(obj: Record<string, unknown>): Record<string, unknown> {
  return {
    ...DEFAULT_SETTINGS,
    ...obj,
    version: SETTINGS_VERSION,
    smoothLighting: typeof obj.smoothLighting === "boolean" ? obj.smoothLighting : true,
  };
}

export function validateSettings(input: unknown): ValidationResult {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: [`settings 必须为对象，实际值 ${JSON.stringify(input)}`] };
  }
  let raw = input as Record<string, unknown>;
  if (raw.version === 1) {
    raw = migrateRawV1(raw);
  }
  const errors: string[] = [];
  if (raw.version !== SETTINGS_VERSION) {
    errors.push(`version 必须为 ${SETTINGS_VERSION}，实际值 ${String(raw.version)}`);
  }
  const value: Record<string, unknown> = {};
  for (const field of NUMERIC_FIELDS) {
    const actual = raw[field];
    if (typeof actual !== "number" || !Number.isFinite(actual)) {
      errors.push(`${field} 类型错误：必须为有限 number，实际值 ${JSON.stringify(actual)}`);
      continue;
    }
    const schema = SETTINGS_SCHEMA[field];
    if (actual < schema.min || actual > schema.max) {
      errors.push(`${field} 超出范围 ${schema.min}..${schema.max}，实际值 ${actual}`);
      continue;
    }
    value[field] = actual;
  }
  if (typeof raw.smoothLighting !== "boolean") {
    errors.push(
      `smoothLighting 类型错误：必须为 boolean，实际值 ${JSON.stringify(raw.smoothLighting)}`,
    );
  } else {
    value.smoothLighting = raw.smoothLighting;
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { ...(value as unknown as Settings), version: SETTINGS_VERSION }, errors: [] };
}

export function migrateSettings(input: Record<string, unknown>): ValidationResult {
  const raw = input.version === 1 ? migrateRawV1(input) : input;
  return validateSettings(raw);
}

export function parseSettings(json: string): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, errors: [`JSON 解析失败: ${msg}`] };
  }
  return validateSettings(parsed);
}

