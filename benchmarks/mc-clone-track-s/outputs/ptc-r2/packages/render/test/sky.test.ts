import { describe, expect, it } from 'vitest';
import { NOON_TICKS, MIDNIGHT_TICKS, DAY_TICKS, fogState, generateStarField, moonDirection, skyBrightness, skyColors, skyState, starVisibility, sunDirection } from '@mc/render';

describe('render/sky 日夜颜色与天体星空', () => {
  it('主世界昼/夜/日出日落颜色互不相等且按亮度顺序，同一输入完全确定', () => {
    const sunrise = skyColors(0);
    const day = skyColors(NOON_TICKS);
    const sunset = skyColors(12000);
    const night = skyColors(MIDNIGHT_TICKS);
    const keys = [JSON.stringify(sunrise), JSON.stringify(day), JSON.stringify(sunset), JSON.stringify(night)];
    expect(new Set(keys).size).toBe(4);
    expect(sunrise.horizon).not.toEqual(sunset.horizon);
    const brightness = [day, sunrise, sunset, night].map(skyBrightness);
    expect(brightness[0]).toBeGreaterThan(brightness[1]);
    expect(brightness[0]).toBeGreaterThan(brightness[2]);
    expect(brightness[1]).toBeGreaterThan(brightness[3]);
    expect(brightness[2]).toBeGreaterThan(brightness[3]);
    const again = skyColors(NOON_TICKS);
    expect(again).toEqual(day);
    expect(again).not.toBe(day);
    const stateA = skyState(4500, { rain: 0.3, thunder: 0.1 });
    const stateB = skyState(4500, { rain: 0.3, thunder: 0.1 });
    expect(stateA).toEqual(stateB);
    expect(skyColors(DAY_TICKS + NOON_TICKS)).toEqual(day);
  });

  it('太阳月亮位置与昼夜可见性正确，星空为确定单位球面且末地常显', () => {
    const noonSun = sunDirection(NOON_TICKS);
    const noonMoon = moonDirection(NOON_TICKS);
    const midnightSun = sunDirection(MIDNIGHT_TICKS);
    const midnightMoon = moonDirection(MIDNIGHT_TICKS);
    expect(noonSun[1]).toBeCloseTo(1, 6);
    expect(noonMoon[1]).toBeCloseTo(-1, 6);
    expect(midnightSun[1]).toBeCloseTo(-1, 6);
    expect(midnightMoon[1]).toBeCloseTo(1, 6);
    for (const dir of [noonSun, noonMoon, midnightSun, midnightMoon]) {
      expect(Math.hypot(dir[0], dir[1], dir[2])).toBeCloseTo(1, 6);
    }
    const noon = skyState(NOON_TICKS);
    const midnight = skyState(MIDNIGHT_TICKS);
    expect(noon.sunVisible).toBe(true);
    expect(noon.moonVisible).toBe(false);
    expect(midnight.sunVisible).toBe(false);
    expect(midnight.moonVisible).toBe(true);
    const starsA = generateStarField(42);
    const starsB = generateStarField(42);
    const starsC = generateStarField(43);
    expect(Array.from(starsA.positions)).toEqual(Array.from(starsB.positions));
    expect(Array.from(starsA.positions)).not.toEqual(Array.from(starsC.positions));
    expect(starsA.count).toBeGreaterThanOrEqual(200);
    for (let i = 0; i < starsA.count; i++) {
      const x = starsA.positions[i * 3]!; const y = starsA.positions[i * 3 + 1]!; const z = starsA.positions[i * 3 + 2]!;
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 5);
    }
    expect(starVisibility(MIDNIGHT_TICKS, 'overworld')).toBeGreaterThan(starVisibility(NOON_TICKS, 'overworld'));
    expect(starVisibility(NOON_TICKS, 'end')).toBe(1);
    expect(starVisibility(MIDNIGHT_TICKS, 'end')).toBe(1);
  });

  it('距离雾颜色随天空色插值，雨天/雷暴雾更浓', () => {
    const dayFog = fogState(NOON_TICKS, 8, { rain: 0, thunder: 0 });
    const nightFog = fogState(MIDNIGHT_TICKS, 8, { rain: 0, thunder: 0 });
    expect(dayFog.color).toEqual(skyColors(NOON_TICKS).fog);
    expect(nightFog.color).toEqual(skyColors(MIDNIGHT_TICKS).fog);
    expect(dayFog.color).not.toEqual(nightFog.color);
    expect(dayFog.end).toBeGreaterThan(dayFog.start);
    const rainFog = fogState(NOON_TICKS, 8, { rain: 1, thunder: 0 });
    const thunderFog = fogState(NOON_TICKS, 8, { rain: 1, thunder: 1 });
    expect(rainFog.end).toBeLessThan(dayFog.end);
    expect(thunderFog.end).toBeLessThan(rainFog.end);
    expect(rainFog.density).toBeGreaterThan(dayFog.density);
    expect(thunderFog.density).toBeGreaterThan(rainFog.density);
    expect(fogState(NOON_TICKS, 8, { rain: 0.5 })).toEqual(fogState(NOON_TICKS, 8, { rain: 0.5 }));
  });
});
