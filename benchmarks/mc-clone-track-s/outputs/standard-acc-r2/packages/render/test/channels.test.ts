import { describe, expect, it } from 'vitest';
import { defaultState, SECTION_VOLUME } from '@mc/core';
import { Section } from '@mc/world';
import { meshSection } from '../src/mesher';
import { sortSemiFarthestFirst } from '../src/renderer';
import { FLUID_ANIMATIONS, animatedFluidUv, fluidFrameIndex, fluidUvOffset } from '../src/fx';

function singleBlockMesh(name: string) {
  const section = new Section(0);
  section.setLocal(4, 4, 4, defaultState(name));
  return meshSection(section, { smoothLighting: false, greedy: true });
}

describe('P2-025 三通道渲染与半透明排序', () => {
  it('三通道分离：水进入 semi、玻璃不在不透明、树叶/草进入 cutout', () => {
    const water = singleBlockMesh('water');
    expect(water.channels.semi.quads).toBeGreaterThan(0);
    expect(water.channels.opaque.quads).toBe(0);
    const lava = singleBlockMesh('lava');
    expect(lava.channels.semi.quads).toBeGreaterThan(0);
    expect(lava.channels.opaque.quads).toBe(0);
    const glass = singleBlockMesh('glass');
    expect(glass.channels.opaque.quads).toBe(0);
    expect(glass.channels.cutout.quads).toBeGreaterThan(0);
    const leaves = singleBlockMesh('oak_leaves');
    expect(leaves.channels.opaque.quads).toBe(0);
    expect(leaves.channels.cutout.quads).toBeGreaterThan(0);
    const fern = singleBlockMesh('fern');
    expect(fern.channels.opaque.quads).toBe(0);
    expect(fern.channels.cutout.quads).toBeGreaterThan(0);
    const stone = singleBlockMesh('stone');
    expect(stone.channels.opaque.quads).toBeGreaterThan(0);
    expect(stone.channels.cutout.quads).toBe(0);
    expect(stone.channels.semi.quads).toBe(0);
  });

  it('半透明按相机距离由远及近排序且同距离键确定性', () => {
    const entries = [
      { key: '0,0,3', distanceSq: 4 },
      { key: '0,0,1', distanceSq: 100 },
      { key: '0,0,2', distanceSq: 25 },
      { key: '0,0,0', distanceSq: 25 },
    ];
    const sorted = sortSemiFarthestFirst(entries);
    expect(sorted.map((e) => e.key)).toEqual(['0,0,1', '0,0,0', '0,0,2', '0,0,3']);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i - 1]!.distanceSq).toBeGreaterThanOrEqual(sorted[i]!.distanceSq);
    }
    expect(entries.map((e) => e.key)).toEqual(['0,0,3', '0,0,1', '0,0,2', '0,0,0']);
  });

  it('水 32 帧/0.1s、岩浆 20 帧/0.15s 动画帧号按时间取模确定', () => {
    expect(FLUID_ANIMATIONS.water.frames).toBe(32);
    expect(FLUID_ANIMATIONS.water.frameTime).toBe(0.1);
    expect(FLUID_ANIMATIONS.lava.frames).toBe(20);
    expect(FLUID_ANIMATIONS.lava.frameTime).toBe(0.15);
    for (const time of [0, 0.05, 0.1, 1.0, 3.2, 99.9]) {
      const w = fluidFrameIndex('water', time);
      const l = fluidFrameIndex('lava', time);
      expect(w).toBe(Math.floor(time / 0.1 + 1e-9) % 32);
      expect(l).toBe(Math.floor(time / 0.15 + 1e-9) % 20);
      expect(fluidFrameIndex('water', time)).toBe(w);
      const offset = fluidUvOffset('water', time);
      expect(offset.frame).toBe(w);
      expect(offset.frames).toBe(32);
      expect(offset.uOffset).toBeCloseTo(w / 32, 10);
      const uv = animatedFluidUv('lava', time, { u0: 0.1, v0: 0.2, u1: 0.3, v1: 0.4 });
      expect(uv.u1 - uv.u0).toBeCloseTo(0.2, 10);
      expect(uv.v1 - uv.v0).toBeCloseTo(0.2, 10);
      expect(uv.frame).toBe(l);
    }
  });
});
