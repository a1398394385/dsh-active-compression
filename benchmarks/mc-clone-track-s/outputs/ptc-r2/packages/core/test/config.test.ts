import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_VERSION, parseSettingsJson, validateSettings } from '@mc/core';

describe('core/config', () => {
  it('默认配置合法且版本为 SETTINGS_VERSION', () => {
    const result = validateSettings(DEFAULT_SETTINGS);
    expect(result.ok).toBe(true);
    expect(result.value?.version).toBe(SETTINGS_VERSION);
    expect(result.value?.version).toBe(2);
    expect(result.errors).toEqual([]);
  });

  it('renderDistance=999 越界返回 ok=false 且错误含字段名', () => {
    const result = validateSettings({ ...DEFAULT_SETTINGS, renderDistance: 999 });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('renderDistance');
    expect(result.errors[0]).toContain('999');
  });

  it('fov="wide" 类型错误', () => {
    const result = validateSettings({ ...DEFAULT_SETTINGS, fov: 'wide' });
    expect(result.ok).toBe(false);
    expect(result.errors.join('|')).toContain('fov');
    expect(result.errors.join('|')).toContain('wide');
  });

  it('null 与字符串输入返回 ok=false 不抛异常', () => {
    for (const input of [null, 'x']) {
      const result = validateSettings(input);
      expect(result.ok).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });

  it('v1 配置迁移到 v2 并补齐字段', () => {
    const v1 = {
      version: 1,
      renderDistance: 12,
      fov: 80,
      guiScale: 2,
      master: 0.5,
      sensitivity: 1.2,
    };
    const result = validateSettings(v1);
    expect(result.ok).toBe(true);
    expect(result.value?.version).toBe(2);
    expect(result.value?.smoothLighting).toBe(true);
    expect(result.value?.renderDistance).toBe(12);
  });

  it('JSON 解析失败给出错误', () => {
    const result = parseSettingsJson('{bad json');
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('JSON');
  });
});
