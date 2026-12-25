import { describe, expect, it } from 'vitest';
import { blocks } from '@mc/core';
import { BlockEntity, ChunkColumn, Section, blockEntityTypes } from '@mc/world';

describe('world/block-entities', () => {
  it('Section 方块实体存取与变空气删除', () => {
    const section = new Section(0);
    const entity = { type: 'chest', data: {} };
    section.setBlockEntity(0, 0, 0, entity);
    expect(section.countBlockEntities()).toBe(1);
    expect(section.getBlockEntity(0, 0, 0)).toBe(entity);
    section.setLocal(0, 0, 0, 0);
    expect(section.countBlockEntities()).toBe(0);
    section.setLocal(1, 0, 0, blocks.stateOf('chest'));
    section.setBlockEntity(1, 0, 0, entity);
    expect(section.countBlockEntities()).toBe(1);
    section.setLocal(1, 0, 0, 0);
    expect(section.countBlockEntities()).toBe(0);
  });

  it('方块实体序列化往返与类型注册', () => {
    const entity = blockEntityTypes.create('chest', 1, 64, 2, { items: [{ id: 'mc:stone', count: 3 }], label: '箱' });
    expect(entity).toBeInstanceOf(BlockEntity);
    const base = entity as BlockEntity;
    const payload = base.serialize();
    const restored = BlockEntity.deserialize(payload);
    expect(restored.serialize()).toEqual(payload);
    expect(restored.x).toBe(1);
    expect(restored.y).toBe(64);
    expect(restored.z).toBe(2);
    expect(restored.data).toEqual(payload.data);
    const copy = base.serialize();
    copy.data.mutated = true;
    expect(base.data.mutated).toBeUndefined();
    expect(blockEntityTypes.has('chest')).toBe(true);
    expect(blockEntityTypes.types()).toContain('furnace');
    expect(() => blockEntityTypes.create('unknown', 0, 0, 0)).toThrow();
    expect(() => blockEntityTypes.register('chest', () => new BlockEntity('chest'))).toThrow();
  });

  it('写方块/光照/方块实体置 ChunkColumn.dirty 并可消费', () => {
    const chunk = new ChunkColumn(0, 0);
    expect(chunk.consumeDirty()).toBe(false);
    chunk.setBlockState(0, 64, 0, blocks.stateOf('stone'));
    expect(chunk.dirty).toBe(true);
    expect(chunk.consumeDirty()).toBe(true);
    expect(chunk.dirty).toBe(false);
    chunk.setSkyLight(0, 64, 0, 15);
    expect(chunk.dirty).toBe(true);
    expect(chunk.consumeDirty()).toBe(true);
    chunk.setBlockLight(0, 64, 0, 5);
    expect(chunk.dirty).toBe(true);
    chunk.consumeDirty();
    const entity = { type: 'chest', data: {} };
    chunk.setBlockEntity(0, 64, 0, entity);
    expect(chunk.dirty).toBe(true);
    expect(chunk.getBlockEntity(0, 64, 0)).toBe(entity);
    chunk.setBlockState(0, 64, 0, 0);
    expect(chunk.getBlockEntity(0, 64, 0)).toBeUndefined();
  });
});
