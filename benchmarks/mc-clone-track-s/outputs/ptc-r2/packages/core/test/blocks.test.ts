import { describe, expect, it } from 'vitest';
import { StateHasher } from '@mc/math';
import { AIR_STATE, BLOCK_COUNT, BlockRegistry, STATE_COUNT, blockOf, blocks, defaultState, requireBlock, stateOf, textureFor } from '@mc/core';

describe('core/blocks', () => {
  it('air 是 0 号方块且默认为空气', () => {
    expect(AIR_STATE).toBe(0);
    expect(blockOf(0).id).toBe('mc:air');
    expect(requireBlock('air').numericId).toBe(0);
    expect(stateOf('air')).toBe(0);
    expect(BLOCK_COUNT).toBeGreaterThan(50);
  });

  it('按名字查表与默认状态', () => {
    const stone = blocks.require('stone');
    expect(stone.id).toBe('mc:stone');
    expect(defaultState('stone')).toBe(stone.numericId);
    expect(requireBlock('mc:stone').id).toBe('mc:stone');
    expect(stone.render).toBe('cube');
    expect(stone.sound.id).toBe('stone');
    expect(stone.light).toBe(0);
    expect(stone.lightFilter).toBe(15);
    expect(requireBlock('dirt').hardness).toBe(1);
  });

  it('关键属性正确（水、岩浆、玻璃、树叶）', () => {
    const water = requireBlock('water');
    expect(water.liquid).toBe(true);
    expect(water.solid).toBe(false);
    expect(requireBlock('lava').light).toBe(15);
    expect(requireBlock('glass').translucent).toBe(true);
    expect(requireBlock('oak_leaves').alphaTest).toBe(true);
    expect(requireBlock('bedrock').hardness).toBe(-1);
  });

  it('原木具有 axis 三个状态，贴图随轴向变化', () => {
    const log = requireBlock('oak_log');
    expect(log.maxStateId - log.minStateId + 1).toBe(3);
    const yState = stateOf('oak_log', { axis: 'y' });
    const xState = stateOf('oak_log', { axis: 'x' });
    const zState = stateOf('oak_log', { axis: 'z' });
    expect(new Set([yState, xState, zState]).size).toBe(3);
    expect(textureFor(yState, 'up')).toBe('oak_log_top');
    expect(textureFor(yState, 'north')).toBe('oak_log_side');
    expect(textureFor(xState, 'east')).toBe('oak_log_top');
    expect(textureFor(xState, 'north')).toBe('oak_log_side');
    expect(textureFor(zState, 'north')).toBe('oak_log_top');
    expect(textureFor(zState, 'up')).toBe('oak_log_side');
  });

  it('全局 state id 无碰撞且数量一致', () => {
    const ids = new Set<number>();
    for (let i = 0; i < STATE_COUNT; i++) {
      const s = blocks.state(i);
      expect(s.id).toBe(i);
      ids.add(s.id);
    }
    expect(ids.size).toBe(blocks.states.length);
    expect(blocks.states.length).toBe(STATE_COUNT);
  });

  it('非法状态抛出错误', () => {
    expect(() => stateOf('oak_log', { axis: 'w' })).toThrow();
    expect(() => blocks.state(999999)).toThrow();
    expect(() => stateOf('oak_log', { bogus: 'y' })).toThrow();
    expect(() => stateOf('no_such_block')).toThrow();
  });

  it('1 万合成状态编码解码往返无碰撞', () => {
    const registry = new BlockRegistry();
    const levels = Array.from({ length: 100 }, (_, i) => String(i));
    for (let b = 0; b < 100; b++) registry.register({ name: `synth_${b}`, properties: { level: levels } });
    expect(registry.stateCount).toBe(10000);
    const hashes = new Set<string>();
    for (let i = 0; i < 10000; i++) {
      const state = registry.decode(i);
      const encoded = registry.encode(state);
      const decoded = registry.decode(encoded);
      const reencoded = registry.encode(decoded);
      expect(reencoded).toBe(encoded);
      expect(decoded.block.name).toBe(state.block.name);
      expect(decoded.properties.level).toBe(state.properties.level);
      const hash = new StateHasher().updateInt32(reencoded).updateString(decoded.block.id).updateString(decoded.properties.level ?? '').digest();
      hashes.add(hash);
    }
    expect(hashes.size).toBe(10000);
  });
});
