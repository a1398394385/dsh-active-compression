import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS_SCHEMA,
  SETTINGS_VERSION,
  migrateSettings,
  parseSettingsJson,
  validateSettings,
} from '../src/config';

describe('配置系统', () => {
  it('默认配置合法且 version=SETTINGS_VERSION=2', () => {
    expect(SETTINGS_VERSION).toBe(2);
    const result = validateSettings({ ...DEFAULT_SETTINGS });
    expect(result.ok).toBe(true);
    expect(result.value?.version).toBe(2);
    expect(result.errors).toEqual([]);
    expect(SETTINGS_SCHEMA.renderDistance).toEqual({ min: 2, max: 32 });
    expect(SETTINGS_SCHEMA.fov).toEqual({ min: 30, max: 120 });
    expect(SETTINGS_SCHEMA.guiScale).toEqual({ min: 1, max: 4 });
    expect(SETTINGS_SCHEMA.master).toEqual({ min: 0, max: 1 });
    expect(SETTINGS_SCHEMA.sensitivity).toEqual({ min: 0.05, max: 5 });
  });

  it('renderDistance=999 越界返回 ok=false 且 errors[0] 含 renderDistance', () => {
    const result = validateSettings({ ...DEFAULT_SETTINGS, renderDistance: 999 });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('renderDistance');
    expect(result.errors[0]).toContain('999');
  });

  it('fov="wide" 类型错误提示 fov', () => {
    const result = validateSettings({ ...DEFAULT_SETTINGS, fov: 'wide' });
    expect(result.ok).toBe(false);
    expect(result.errors.some((message) => message.includes('fov'))).toBe(true);
  });

  it('null 与 "x" 输入返回 ok=false 不抛异常', () => {
    expect(() => validateSettings(null)).not.toThrow();
    expect(validateSettings(null).ok).toBe(false);
    expect(() => validateSettings('x')).not.toThrow();
    expect(validateSettings('x').ok).toBe(false);
    expect(() => validateSettings({ ...DEFAULT_SETTINGS, fov: 999 })).not.toThrow();
    expect(validateSettings({ ...DEFAULT_SETTINGS, fov: 999 }).ok).toBe(false);
  });

  it('v1 配置迁移到 v2 并补齐字段', () => {
    const v1 = {
      version: 1,
      renderDistance: 12,
      fov: 70,
      guiScale: 2,
      master: 0.8,
      sensitivity: 1,
    };
    const result = migrateSettings(v1);
    expect(result.ok).toBe(true);
    expect(result.value?.version).toBe(2);
    expect(result.value?.smoothLighting).toBe(true);
    expect(result.value?.renderDistance).toBe(12);
  });

  it('JSON 解析失败给出错误', () => {
    const result = parseSettingsJson('{ broken json');
    expect(result.ok).toBe(false);
    expect(result.errors.some((message) => message.includes('JSON'))).toBe(true);
    const out = validateSettings({ ...DEFAULT_SETTINGS, sensitivity: 99 });
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toContain('sensitivity');
    expect(out.errors[0]).toContain('99');
  });
});
