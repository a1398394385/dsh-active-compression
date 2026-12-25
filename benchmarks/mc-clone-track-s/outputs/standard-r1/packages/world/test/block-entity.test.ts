import { describe, expect, it } from "vitest";
import { blocks } from "@mc/core";
import { BlockEntity, ChunkColumn, Section } from "@mc/world";

describe("BlockEntity 与脏标记", () => {
  it("方块实体序列化与反序列化往返", () => {
    const entity = new BlockEntity("chest", {
      items: [{ id: "mc:stone", count: 2 }],
      title: "storage",
    });
    const raw = entity.serialize();
    const restored = BlockEntity.deserialize(raw);
    expect(restored.type).toBe("chest");
    expect(restored.data).toEqual(entity.data);
    expect(restored.serialize()).toEqual(raw);
    expect(JSON.parse(JSON.stringify(raw))).toEqual(raw);
    expect(() => BlockEntity.deserialize({ type: "" })).toThrow();
    expect(() => BlockEntity.deserialize(null)).toThrow();
    restored.markDirty();
    expect(restored.dirty).toBe(true);
    restored.clearDirty();
    expect(restored.dirty).toBe(false);
  });

  it("Section 方块实体存取与空气移除", () => {
    const section = new Section(0);
    const be = { type: "chest", data: { slots: [] } };
    section.setBlockEntity(0, 0, 0, be);
    expect(section.blockEntities.size).toBe(1);
    expect(section.getBlockEntity(0, 0, 0)).toBe(be);
    section.setLocal(0, 0, 0, 0);
    expect(section.getBlockEntity(0, 0, 0)).toBeUndefined();
    expect(section.blockEntities.size).toBe(0);
  });

  it("ChunkColumn 方块实体、光照与方块写入均置脏标记", () => {
    const chunk = new ChunkColumn(0, 0);
    expect(chunk.dirty).toBe(false);
    chunk.setBlockState(0, 64, 0, blocks.defaultState("chest"));
    expect(chunk.dirty).toBe(true);
    chunk.dirty = false;
    chunk.setSkyLight(0, 64, 0, 12);
    expect(chunk.dirty).toBe(true);
    expect(chunk.getSkyLight(0, 64, 0)).toBe(12);
    chunk.dirty = false;
    chunk.setBlockLight(0, 64, 0, 5);
    expect(chunk.dirty).toBe(true);
    expect(chunk.getBlockLight(0, 64, 0)).toBe(5);
    chunk.dirty = false;
    const entity = new BlockEntity("chest", { items: [] });
    expect(chunk.setBlockEntity(0, 64, 0, entity)).toBe(true);
    expect(chunk.dirty).toBe(true);
    expect(chunk.getBlockEntity(0, 64, 0)).toBe(entity);
    expect(chunk.blockEntities.size).toBe(1);
    chunk.setBlockState(0, 64, 0, 0);
    expect(chunk.getBlockEntity(0, 64, 0)).toBeUndefined();
    expect(chunk.blockEntities.size).toBe(0);
    expect(chunk.sections[8]!.blockEntities.size).toBe(0);
  });
});
