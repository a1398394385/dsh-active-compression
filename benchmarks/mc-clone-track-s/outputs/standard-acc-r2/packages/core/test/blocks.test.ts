import { describe, expect, it } from 'vitest';
import { StateHasher } from '@mc/math';
import {
  AIR_STATE,
  BLOCK_COUNT,
  DEFAULT_SOUND,
  STATE_COUNT,
  blockOf,
  blocks,
  decodeBlockState,
  decodeStateId,
  defaultState,
  encodeBlockState,
  encodeStateId,
  requireBlock,
  state,
  stateOf,
  textureFor,
} from '../src/blocks/registry';

describe('方块注册表与 BlockState', () => {
  it('air 是 0 号方块且默认为空气', () => {
    expect(AIR_STATE).toBe(0);
    expect(blockOf(0).id).toBe('mc:air');
    expect(defaultState('air')).toBe(0);
    expect(state(0).block.id).toBe('mc:air');
  });

  it('按名字查表与默认状态', () => {
    const stone = requireBlock('stone');
    expect(stone.id).toBe('mc:stone');
    expect(requireBlock('mc:stone').id).toBe('mc:stone');
    expect(defaultState('stone')).toBe(stone.numericId);
    expect(BLOCK_COUNT).toBeGreaterThan(50);
    expect(() => requireBlock('nope')).toThrow();
    expect(() => defaultState('nope')).toThrow();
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
    expect(log.states).toHaveLength(3);
    const stateY = stateOf('oak_log', { axis: 'y' });
    const stateX = stateOf('oak_log', { axis: 'x' });
    expect(stateY.id).not.toBe(stateX.id);
    expect(stateY.id).toBe(log.numericId);
    expect(textureFor(log, { axis: 'y' }, 'up')).toBe('oak_log_top');
    expect(textureFor(log, { axis: 'y' }, 'north')).toBe('oak_log_side');
    expect(textureFor(log, { axis: 'x' }, 'east')).toBe('oak_log_top');
    expect(textureFor(log, { axis: 'x' }, 'up')).toBe('oak_log_side');
    expect(log.textureFor({ axis: 'z' }, 'south')).toBe('oak_log_top');
  });

  it('声音组、渲染类型与默认值齐备', () => {
    const stone = requireBlock('stone');
    expect(stone.sound).toBe(DEFAULT_SOUND);
    expect(stone.render).toBe('cube');
    expect(stone.light).toBe(0);
    expect(stone.lightFilter).toBe(15);
    expect(stone.hardness).toBe(1);
    expect(requireBlock('water').render).toBe('liquid');
  });

  it('全局 state id 无碰撞', () => {
    const ids = new Set(blocks.states.map((entry) => entry.id));
    expect(ids.size).toBe(blocks.states.length);
    expect(ids.size).toBe(STATE_COUNT);
    for (let i = 0; i < blocks.states.length; i++) {
      expect(blocks.state(i).id).toBe(i);
    }
  });

  it('非法状态抛出错误', () => {
    expect(() => stateOf('oak_log', { axis: 'w' })).toThrow();
    expect(() => stateOf('oak_log', { unknown: 'y' })).toThrow();
    expect(() => state(999999)).toThrow();
    expect(() => state(-1)).toThrow();
  });

  it('状态编解码 10000 合成样本往返与哈希无碰撞', () => {
    const encoded = new Set<number>();
    for (let blockId = 0; blockId < 500; blockId++) {
      for (let variant = 0; variant < 20; variant++) {
        const value = encodeStateId(blockId, variant);
        const decoded = decodeStateId(value);
        expect(decoded.blockId).toBe(blockId);
        expect(decoded.variant).toBe(variant);
        expect(encodeStateId(decoded.blockId, decoded.variant)).toBe(value);
        encoded.add(value);
      }
    }
    expect(encoded.size).toBe(10000);
    const sorted = [...encoded].sort((a, b) => a - b);
    const hash = (): string => {
      const hasher = new StateHasher();
      for (const value of sorted) hasher.updateInt32(value);
      return hasher.digest();
    };
    expect(hash()).toBe(hash());

    const registeredEncoded = new Set<number>();
    for (let i = 0; i < blocks.states.length; i++) {
      const blockState = blocks.state(i);
      const code = encodeBlockState(blockState);
      registeredEncoded.add(code);
      const roundTrip = decodeBlockState(code);
      expect(roundTrip).toBe(blockState);
      expect(encodeBlockState(roundTrip)).toBe(code);
    }
    expect(registeredEncoded.size).toBe(STATE_COUNT);
  });
});
