import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  SETTINGS_SCHEMA,
  SETTINGS_VERSION,
  parseSettings,
  validateSettings,
} from "@mc/core";

describe("settings config", () => {
  it("默认配置合法且 version=SETTINGS_VERSION=2", () => {
    expect(SETTINGS_VERSION).toBe(2);
    expect(DEFAULT_SETTINGS.version).toBe(2);
    const res = validateSettings(DEFAULT_SETTINGS);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.value).toEqual(DEFAULT_SETTINGS);
  });

  it("renderDistance=999 越界 errors[0] 含 renderDistance 且含实际值", () => {
    const res = validateSettings({ ...DEFAULT_SETTINGS, renderDistance: 999 });
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toContain("renderDistance");
    expect(res.errors[0]).toContain("999");
    expect(res.value).toBeUndefined();
  });

  it("fov=wide 类型错误且 5 个数值区间越界信息含字段名与实际值", () => {
    const res = validateSettings({ ...DEFAULT_SETTINGS, fov: "wide" });
    expect(res.ok).toBe(false);
    expect(res.errors.join("|")).toContain("fov");
    expect(res.errors.join("|")).toContain("wide");
    for (const [field, schema] of Object.entries(SETTINGS_SCHEMA)) {
      const low = validateSettings({ ...DEFAULT_SETTINGS, [field]: schema.min - 1 });
      expect(low.ok).toBe(false);
      expect(low.errors[0]).toContain(field);
      expect(low.errors[0]).toContain(String(schema.min - 1));
      const high = validateSettings({ ...DEFAULT_SETTINGS, [field]: schema.max + 1 });
      expect(high.ok).toBe(false);
      expect(high.errors[0]).toContain(field);
      expect(high.errors[0]).toContain(String(schema.max + 1));
    }
  });

  it("null 与字符串输入返回 ok=false 不抛异常", () => {
    for (const input of [null, "x", 42, []]) {
      expect(() => validateSettings(input)).not.toThrow();
      const res = validateSettings(input);
      expect(res.ok).toBe(false);
      expect(res.errors.length).toBeGreaterThan(0);
    }
  });

  it("v1 配置迁移到 v2 并补齐字段", () => {
    const res = validateSettings({ version: 1, renderDistance: 12 });
    expect(res.ok).toBe(true);
    expect(res.value?.version).toBe(2);
    expect(res.value?.smoothLighting).toBe(true);
    expect(res.value?.renderDistance).toBe(12);
    expect(res.value?.fov).toBe(DEFAULT_SETTINGS.fov);
  });

  it("JSON 解析失败给出错误", () => {
    const res = parseSettings("{not-json");
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toContain("JSON 解析失败");
    const good = parseSettings(JSON.stringify(DEFAULT_SETTINGS));
    expect(good.ok).toBe(true);
  });
});

