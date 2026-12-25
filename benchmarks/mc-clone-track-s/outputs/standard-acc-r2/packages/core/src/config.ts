import {
  DEFAULT_FOV,
  DEFAULT_GUI_SCALE,
  DEFAULT_MASTER_VOLUME,
  DEFAULT_RENDER_DISTANCE,
  DEFAULT_SENSITIVITY,
  MAX_FOV,
  MAX_GUI_SCALE,
  MAX_RENDER_DISTANCE,
  MAX_SENSITIVITY,
  MIN_FOV,
  MIN_GUI_SCALE,
  MIN_RENDER_DISTANCE,
  MIN_SENSITIVITY,
} from './constants';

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

export interface NumericRange {
  min: number;
  max: number;
}

export const SETTINGS_SCHEMA: Record<string, NumericRange> = {
  renderDistance: { min: MIN_RENDER_DISTANCE, max: MAX_RENDER_DISTANCE },
  fov: { min: MIN_FOV, max: MAX_FOV },
  guiScale: { min: MIN_GUI_SCALE, max: MAX_GUI_SCALE },
  master: { min: 0, max: 1 },
  sensitivity: { min: MIN_SENSITIVITY, max: MAX_SENSITIVITY },
};

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  version: SETTINGS_VERSION,
  renderDistance: DEFAULT_RENDER_DISTANCE,
  fov: DEFAULT_FOV,
  guiScale: DEFAULT_GUI_SCALE,
  master: DEFAULT_MASTER_VOLUME,
  sensitivity: DEFAULT_SENSITIVITY,
  smoothLighting: true,
});

export interface ValidationResult {
  ok: boolean;
  value?: Settings;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateNumberField(
  source: Record<string, unknown>,
  field: keyof typeof SETTINGS_SCHEMA,
  fallback: number,
  errors: string[],
): number {
  const raw = source[field] === undefined ? fallback : source[field];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    errors.push(`${field} 类型错误: 期望 number，实际 ${typeof raw} (${JSON.stringify(raw)})`);
    return fallback;
  }
  const range = SETTINGS_SCHEMA[field]!;
  if (raw < range.min || raw > range.max) {
    errors.push(`${field} 超出范围 [${range.min}, ${range.max}]: ${raw}`);
    return fallback;
  }
  return raw;
}

export function validateSettings(input: unknown): ValidationResult {
  if (!isRecord(input)) {
    return { ok: false, errors: [`配置必须是对象，实际 ${input === null ? 'null' : typeof input}`] };
  }
  const errors: string[] = [];
  const renderDistance = validateNumberField(input, 'renderDistance', DEFAULT_SETTINGS.renderDistance, errors);
  const fov = validateNumberField(input, 'fov', DEFAULT_SETTINGS.fov, errors);
  const guiScale = validateNumberField(input, 'guiScale', DEFAULT_SETTINGS.guiScale, errors);
  const master = validateNumberField(input, 'master', DEFAULT_SETTINGS.master, errors);
  const sensitivity = validateNumberField(input, 'sensitivity', DEFAULT_SETTINGS.sensitivity, errors);
  const versionRaw = input.version === undefined ? SETTINGS_VERSION : input.version;
  if (typeof versionRaw !== 'number' || versionRaw !== SETTINGS_VERSION) {
    errors.push(`version 必须为 ${SETTINGS_VERSION}: ${String(versionRaw)}`);
  }
  const smoothRaw = input.smoothLighting === undefined ? DEFAULT_SETTINGS.smoothLighting : input.smoothLighting;
  if (typeof smoothRaw !== 'boolean') {
    errors.push(`smoothLighting 类型错误: 期望 boolean，实际 ${typeof smoothRaw}`);
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      version: SETTINGS_VERSION,
      renderDistance,
      fov,
      guiScale,
      master,
      sensitivity,
      smoothLighting: smoothRaw as boolean,
    },
    errors: [],
  };
}

export function migrateSettings(input: unknown): ValidationResult {
  if (!isRecord(input)) {
    return { ok: false, errors: [`配置必须是对象，实际 ${input === null ? 'null' : typeof input}`] };
  }
  const version = input.version;
  if (version === 1) {
    const migrated: Record<string, unknown> = {
      ...input,
      version: SETTINGS_VERSION,
      smoothLighting: input.smoothLighting === undefined ? true : input.smoothLighting,
    };
    return validateSettings(migrated);
  }
  return validateSettings(input);
}

export function parseSettingsJson(text: string): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [`JSON 解析失败: ${error instanceof Error ? error.message : String(error)}`] };
  }
  return migrateSettings(parsed);
}
