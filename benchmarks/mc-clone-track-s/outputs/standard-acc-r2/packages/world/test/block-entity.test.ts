import { describe, expect, it } from 'vitest';
import { defaultState } from '@mc/core';
import { Section } from '../src/section';
import { ChunkColumn } from '../src/chunk';
import {
  BlockEntityBase,
  ChestBlockEntity,
  blockEntityRegistry,
  decodeBlockEntity,
  encodeBlockEntity,
  type BlockEntityLike,
} from '../src/blockEntity';

describe('方块实体与脏标记', () => {
  it('Section 方块实体索引增删与空气移除', () => {
    const section = new Section(0);
    section.setLocal(0, 0, 0, defaultState('stone'));
    const entity: BlockEntityLike = { type: 'chest', data: { slots: [] } };
    expect(section.countBlockEntities()).toBe(0);
    section.setBlockEntity(0, 0, 0, entity);
    expect(section.countBlockEntities()).toBe(1);
    expect(section.getBlockEntity(0, 0, 0)).toBe(entity);
    section.setLocal(0, 0, 0, 0);
    expect(section.countBlockEntities()).toBe(0);
    expect(section.getBlockEntity(0, 0, 0)).toBeUndefined();
  });

  it('ChunkColumn 方块实体 Map 与方块/光照/实体路径 dirty 标记', () => {
    const chunk = new ChunkColumn(0, 0);
    const stone = defaultState('stone');
    chunk.dirty = false;
    chunk.setBlockState(1, 64, 1, stone);
    expect(chunk.dirty).toBe(true);
    chunk.dirty = false;
    chunk.setSkyLight(1, 64, 1, 15);
    expect(chunk.dirty).toBe(true);
    chunk.dirty = false;
    chunk.setBlockLight(1, 64, 1, 4);
    expect(chunk.dirty).toBe(true);
    chunk.dirty = false;
    const chest = new ChestBlockEntity({ items: [] });
    chunk.setBlockEntity(1, 64, 1, chest);
    expect(chunk.dirty).toBe(true);
    expect(chunk.blockEntities.size).toBe(1);
    expect(chunk.getBlockEntity(1, 64, 1)).toBe(chest);
    chunk.dirty = false;
    chunk.setBlockState(1, 64, 1, 0);
    expect(chunk.dirty).toBe(true);
    expect(chunk.getBlockEntity(1, 64, 1)).toBeUndefined();
    expect(chunk.blockEntities.size).toBe(0);
    const section = chunk.getSection((64 + 64) >> 4);
    expect(section?.countBlockEntities()).toBe(0);
  });

  it('方块实体序列化/反序列化往返与类型注册', () => {
    const chest = blockEntityRegistry.create('chest', {
      title: '箱子',
      items: [{ id: 'mc:torch', count: 3 }],
    });
    expect(chest).toBeInstanceOf(ChestBlockEntity);
    expect(chest).toBeInstanceOf(BlockEntityBase);
    const bytes = chest.serialize();
    expect(bytes).toBeInstanceOf(Uint8Array);
    const restored = blockEntityRegistry.deserialize(bytes);
    expect(restored).toBeInstanceOf(ChestBlockEntity);
    expect(restored.type).toBe('chest');
    expect(restored.data).toEqual(chest.data);
    expect(restored.serialize()).toEqual(bytes);

    const encoded = encodeBlockEntity({ type: 'sign', data: { lines: ['a', 'b'] } });
    const decoded = decodeBlockEntity(encoded);
    expect(decoded.type).toBe('sign');
    expect(decoded.data).toEqual({ lines: ['a', 'b'] });
    expect(encodeBlockEntity(decoded)).toEqual(encoded);

    const fallback = blockEntityRegistry.create('unknown', { x: 1 });
    expect(fallback.type).toBe('unknown');
    expect(fallback.data).toEqual({ x: 1 });
  });
});
