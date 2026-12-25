import { describe, expect, it } from "vitest";
import {
  SKY_COLORS,
  evaluateSky,
  fogColorForSky,
  generateStars,
  moonDirectionAt,
  overworldPaletteAt,
  rgbBrightness,
  sunDirectionAt,
} from "@mc/render";

describe("P2-026 天空盒、日夜颜色、天体星空与雾", () => {
  it("主世界昼/夜/日出日落颜色互不相等且按亮度顺序", () => {
    const noon = evaluateSky({ dayTime: 6000 });
    const midnight = evaluateSky({ dayTime: 18000 });
    const sunrise = evaluateSky({ dayTime: 0 });
    const sunset = evaluateSky({ dayTime: 12000 });
    const palettes = [noon, sunrise, sunset, midnight];
    const keys = new Set(
      palettes.map((p) => `${p.zenith.r},${p.zenith.g},${p.zenith.b}|${p.horizon.r},${p.horizon.g},${p.horizon.b}`),
    );
    expect(keys.size).toBe(4);
    expect(noon.zenith).toEqual(SKY_COLORS.day.zenith);
    expect(midnight.horizon).toEqual(SKY_COLORS.night.horizon);
    expect(sunrise.horizon).toEqual(SKY_COLORS.sunrise.horizon);
    expect(sunset.horizon).toEqual(SKY_COLORS.sunset.horizon);
    const dayBrightness = rgbBrightness(noon.horizon);
    const sunriseBrightness = rgbBrightness(sunrise.horizon);
    const sunsetBrightness = rgbBrightness(sunset.horizon);
    const nightBrightness = rgbBrightness(midnight.horizon);
    expect(dayBrightness).toBeGreaterThan(sunriseBrightness);
    expect(sunriseBrightness).toBeGreaterThan(sunsetBrightness);
    expect(sunsetBrightness).toBeGreaterThan(nightBrightness);
    expect(dayBrightness).toBeGreaterThan(nightBrightness * 2);
    expect(overworldPaletteAt(6000).horizon).toEqual(SKY_COLORS.day.horizon);
  });

  it("同一输入帧完全确定且不同时间/天气可区分", () => {
    const input = { dayTime: 2500, weather: "clear" as const, seed: 777 };
    const a = evaluateSky(input);
    const b = evaluateSky(input);
    expect(a).toEqual(b);
    expect(a.stars).toEqual(b.stars);
    const differentTime = evaluateSky({ ...input, dayTime: 15000 });
    expect(differentTime.horizon).not.toEqual(a.horizon);
    const rainy = evaluateSky({ ...input, weather: "rain" });
    expect(rainy.horizon).not.toEqual(a.horizon);
    expect(rainy.fogDensity).toBeGreaterThan(a.fogDensity);
  });

  it("太阳/月亮位置与昼夜可见性正确", () => {
    const noon = evaluateSky({ dayTime: 6000 });
    const midnight = evaluateSky({ dayTime: 18000 });
    const sunrise = evaluateSky({ dayTime: 0 });
    const sunset = evaluateSky({ dayTime: 12000 });
    expect(noon.sunVisible).toBe(true);
    expect(noon.moonVisible).toBe(false);
    expect(midnight.moonVisible).toBe(true);
    expect(midnight.sunVisible).toBe(false);
    expect(sunrise.sunVisible).toBe(true);
    expect(sunset.sunVisible).toBe(true);
    expect(noon.sunDirection.y).toBeGreaterThan(0.8);
    expect(midnight.sunDirection.y).toBeLessThan(-0.8);
    expect(midnight.moonDirection.y).toBeGreaterThan(0.8);
    expect(Math.hypot(noon.sunDirection.x, noon.sunDirection.y, noon.sunDirection.z)).toBeCloseTo(1, 10);
    expect(Math.hypot(midnight.moonDirection.x, midnight.moonDirection.y, midnight.moonDirection.z)).toBeCloseTo(1, 10);
    expect(noon.moonDirection.x).toBeCloseTo(-noon.sunDirection.x, 10);
    expect(noon.moonDirection.y).toBeCloseTo(-noon.sunDirection.y, 10);
    expect(sunDirectionAt(3000).y).toBeGreaterThan(0);
    expect(moonDirectionAt(3000).y).toBeLessThan(0);
  });

  it("星空为确定单位球面（同种子一致、种子可区分、末地常显）", () => {
    const a = generateStars(12345);
    const b = generateStars(12345);
    const c = generateStars(54321);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a.length).toBeGreaterThan(100);
    for (const star of a) {
      expect(Math.hypot(star.x, star.y, star.z)).toBeCloseTo(1, 10);
      expect(star.brightness).toBeGreaterThan(0);
      expect(star.brightness).toBeLessThanOrEqual(1);
    }
    const dayOverworld = evaluateSky({ dayTime: 6000, dimension: "overworld", seed: 99 });
    const nightOverworld = evaluateSky({ dayTime: 18000, dimension: "overworld", seed: 99 });
    const endDay = evaluateSky({ dayTime: 6000, dimension: "end", seed: 99 });
    const endNight = evaluateSky({ dayTime: 18000, dimension: "end", seed: 99 });
    expect(dayOverworld.starStrength).toBe(0);
    expect(nightOverworld.starStrength).toBeGreaterThan(0.7);
    expect(endDay.starStrength).toBe(1);
    expect(endNight.starStrength).toBe(1);
    expect(endDay.stars).toEqual(endNight.stars);
    expect(endDay.stars).toEqual(generateStars(99));
  });

  it("距离雾颜色随天空色插值，雨天/雷暴雾更浓", () => {
    const dayClear = evaluateSky({ dayTime: 6000, weather: "clear" });
    const nightClear = evaluateSky({ dayTime: 18000, weather: "clear" });
    const dayRain = evaluateSky({ dayTime: 6000, weather: "rain" });
    const dayThunder = evaluateSky({ dayTime: 6000, weather: "thunder" });
    expect(rgbBrightness(fogColorForSky(dayClear))).toBeGreaterThan(rgbBrightness(fogColorForSky(nightClear)));
    expect(dayRain.fogDensity).toBeGreaterThan(dayClear.fogDensity);
    expect(dayThunder.fogDensity).toBeGreaterThan(dayRain.fogDensity);
    expect(dayRain.fogColor).not.toEqual(dayClear.fogColor);
    expect(dayThunder.fogColor).not.toEqual(dayRain.fogColor);
    const midA = evaluateSky({ dayTime: 5000 });
    const midB = evaluateSky({ dayTime: 7000 });
    expect(rgbBrightness(fogColorForSky(midA))).toBeGreaterThan(0);
    expect(rgbBrightness(fogColorForSky(midB))).toBeGreaterThan(0);
  });
});
