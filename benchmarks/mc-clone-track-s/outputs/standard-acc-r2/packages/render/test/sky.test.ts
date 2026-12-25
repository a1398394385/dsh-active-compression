import { describe, expect, it } from 'vitest';
import {
  fogDensityForWeather,
  generateStars,
  moonDirectionAt,
  skyColorsAt,
  skyStateAt,
  sunDirectionAt,
  type SkyColor,
} from '../src/sky';

function luminance(color: SkyColor): number {
  return color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
}

describe('P2-026 天空、日月星空、雾与日夜插值', () => {
  it('主世界昼/夜/日出日落颜色：互不相等且按亮度顺序', () => {
    const day = skyColorsAt(0.25);
    const night = skyColorsAt(0.75);
    const sunrise = skyColorsAt(0.0);
    const sunset = skyColorsAt(0.5);
    expect(day.horizon).not.toEqual(night.horizon);
    expect(day.horizon).not.toEqual(sunrise.horizon);
    expect(day.horizon).not.toEqual(sunset.horizon);
    expect(sunrise.horizon).not.toEqual(sunset.horizon);
    expect(day.zenith).not.toEqual(night.zenith);
    const dayLum = luminance(day.horizon);
    const sunriseLum = luminance(sunrise.horizon);
    const sunsetLum = luminance(sunset.horizon);
    const nightLum = luminance(night.horizon);
    expect(dayLum).toBeGreaterThan(sunriseLum);
    expect(sunriseLum).toBeGreaterThan(nightLum);
    expect(dayLum).toBeGreaterThan(sunsetLum);
    expect(sunsetLum).toBeGreaterThan(nightLum);
    expect(dayLum).toBeGreaterThan(0.5);
    expect(nightLum).toBeLessThan(0.15);
  });

  it('同一输入帧完全确定', () => {
    const first = skyStateAt({ dayFraction: 0.31, seed: 12345, weather: 'rain', dimension: 'overworld' });
    const second = skyStateAt({ dayFraction: 0.31, seed: 12345, weather: 'rain', dimension: 'overworld' });
    expect(first).toEqual(second);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it('太阳/月亮位置与昼夜可见性', () => {
    const noon = skyStateAt({ dayFraction: 0.25 });
    expect(noon.sunDir[1]).toBeGreaterThan(0.95);
    expect(noon.sunVisible).toBe(true);
    expect(noon.moonDir[1]).toBeLessThan(-0.95);
    expect(noon.moonVisible).toBe(false);
    const midnight = skyStateAt({ dayFraction: 0.75 });
    expect(midnight.sunDir[1]).toBeLessThan(-0.95);
    expect(midnight.sunVisible).toBe(false);
    expect(midnight.moonDir[1]).toBeGreaterThan(0.95);
    expect(midnight.moonVisible).toBe(true);
    const sunrise = skyStateAt({ dayFraction: 0.0 });
    const sunset = skyStateAt({ dayFraction: 0.5 });
    expect(Math.abs(sunrise.sunDir[1])).toBeLessThan(0.01);
    expect(Math.abs(sunset.sunDir[1])).toBeLessThan(0.01);
    expect(sunrise.sunDir[0]).toBeLessThan(0);
    expect(sunset.sunDir[0]).toBeGreaterThan(0);
    expect(sunrise.sunVisible).toBe(true);
    expect(sunset.sunVisible).toBe(true);
    for (const fraction of [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875]) {
      const sun = sunDirectionAt(fraction);
      const moon = moonDirectionAt(fraction);
      expect(Math.hypot(sun[0], sun[1], sun[2])).toBeCloseTo(1, 6);
      expect(Math.hypot(moon[0], moon[1], moon[2])).toBeCloseTo(1, 6);
      expect(sun[0] + moon[0]).toBeCloseTo(0, 6);
      expect(sun[1] + moon[1]).toBeCloseTo(0, 6);
    }
  });

  it('星空为确定单位球面：同种子一致、不同种子可区分、末地常显', () => {
    const a = generateStars(12345);
    const b = generateStars(12345);
    const c = generateStars(54321);
    expect(a.length).toBeGreaterThanOrEqual(100);
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(c));
    for (const star of a) {
      expect(Math.hypot(star.x, star.y, star.z)).toBeCloseTo(1, 6);
      expect(star.brightness).toBeGreaterThanOrEqual(0);
      expect(star.brightness).toBeLessThanOrEqual(1);
    }
    const noon = skyStateAt({ dayFraction: 0.25, seed: 12345, dimension: 'overworld' });
    const midnight = skyStateAt({ dayFraction: 0.75, seed: 12345, dimension: 'overworld' });
    const endNoon = skyStateAt({ dayFraction: 0.25, seed: 12345, dimension: 'end' });
    expect(noon.starsVisible).toBe(false);
    expect(midnight.starsVisible).toBe(true);
    expect(endNoon.starsVisible).toBe(true);
    expect(endNoon.starSeed).toBe(12345);
  });

  it('距离雾颜色随天空色插值，雨天/雷暴雾更浓', () => {
    const clear = skyStateAt({ dayFraction: 0.25, weather: 'clear' });
    const rain = skyStateAt({ dayFraction: 0.25, weather: 'rain' });
    const thunder = skyStateAt({ dayFraction: 0.25, weather: 'thunder' });
    const dusk = skyStateAt({ dayFraction: 0.5, weather: 'clear' });
    const night = skyStateAt({ dayFraction: 0.75, weather: 'clear' });
    expect(rain.fogColor).toEqual(clear.fogColor);
    expect(thunder.fogColor).toEqual(clear.fogColor);
    expect(dusk.fogColor).not.toEqual(clear.fogColor);
    expect(night.fogColor).not.toEqual(clear.fogColor);
    expect(clear.fogDensity).toBe(fogDensityForWeather('clear'));
    expect(rain.fogDensity).toBeGreaterThan(clear.fogDensity);
    expect(thunder.fogDensity).toBeGreaterThan(rain.fogDensity);
    const expectedClear = {
      r: clear.horizon.r + (clear.zenith.r - clear.horizon.r) * 0.25,
      g: clear.horizon.g + (clear.zenith.g - clear.horizon.g) * 0.25,
      b: clear.horizon.b + (clear.zenith.b - clear.horizon.b) * 0.25,
    };
    expect(clear.fogColor.r).toBeCloseTo(expectedClear.r, 10);
    expect(clear.fogColor.g).toBeCloseTo(expectedClear.g, 10);
    expect(clear.fogColor.b).toBeCloseTo(expectedClear.b, 10);
  });
});
