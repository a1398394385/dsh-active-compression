// 配置系统：默认 settings、schema 校验、版本字段与 v1→v2 迁移钩子。

import {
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

export interface ValidationResult {
  ok: boolean;
  value?: Settings;
  errors: string[];
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  version: SETTINGS_VERSION,
  renderDistance: 8,
  fov: 70,
  guiScale: 2,
  master: 0.8,
  sensitivity: 1,
  smoothLighting: true,
});

interface NumberRule {
  min: number;
  max: number;
  integer: boolean;
}

const NUMBER_SCHEMA: Record<'renderDistance' | 'fov' | 'guiScale' | 'master' | 'sensitivity', NumberRule> = {
  renderDistance: { min: MIN_RENDER_DISTANCE, max: MAX_RENDER_DISTANCE, integer: true },
  fov: { min: MIN_FOV, max: MAX_FOV, integer: false },
  guiScale: { min: MIN_GUI_SCALE, max: MAX_GUI_SCALE, integer: true },
  master: { min: 0, max: 1, integer: false },
  sensitivity: { min: MIN_SENSITIVITY, max: MAX_SENSITIVITY, integer: false },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  const version = typeof raw.version === 'number' ? raw.version : 1;
  if (version < SETTINGS_VERSION) {
    const migrated: Record<string, unknown> = { ...raw };
    if (migrated.smoothLighting === undefined) migrated.smoothLighting = true;
    migrated.version = SETTINGS_VERSION;
    return migrated;
  }
  return { ...raw };
}

export function validateSettings(input: unknown): ValidationResult {
  if (!isRecord(input)) {
    return { ok: false, errors: [`配置必须是对象，实际值: ${describeValue(input)}`] };
  }
  const migrated = migrate(input);
  const errors: string[] = [];
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS, ...migrated };
  if (merged.version !== SETTINGS_VERSION) {
    errors.push(`version 不受支持: ${describeValue(merged.version)}（期望 ${SETTINGS_VERSION}）`);
  }
  for (const key of Object.keys(NUMBER_SCHEMA) as Array<keyof typeof NUMBER_SCHEMA>) {
    const rule = NUMBER_SCHEMA[key];
    const value = merged[key];
    if (typeof value !== 'number' || Number.isNaN(value)) {
      errors.push(`${key} 类型错误: 期望 number，实际 ${describeValue(value)}`);
      continue;
    }
    if (value < rule.min || value > rule.max) {
      errors.push(`${key} 超出范围 [${rule.min}, ${rule.max}]: 实际值 ${value}`);
      continue;
    }
    if (rule.integer && !Number.isInteger(value)) {
      errors.push(`${key} 必须为整数: 实际值 ${value}`);
    }
  }
  if (typeof merged.smoothLighting !== 'boolean') {
    errors.push(`smoothLighting 类型错误: 期望 boolean，实际 ${describeValue(merged.smoothLighting)}`);
  }
  if (errors.length > 0) return { ok: false, errors };
  const value: Settings = {
    version: merged.version as number,
    renderDistance: merged.renderDistance as number,
    fov: merged.fov as number,
    guiScale: merged.guiScale as number,
    master: merged.master as number,
    sensitivity: merged.sensitivity as number,
    smoothLighting: merged.smoothLighting as boolean,
  };
  return { ok: true, value, errors: [] };
}

export function parseSettingsJson(text: string): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [`JSON 解析失败: ${message}`] };
  }
  return validateSettings(parsed);
}