export interface BlockEntitySerialized {
  type: string;
  data: Record<string, unknown>;
}

function cloneData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => cloneData(item));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = cloneData(item);
    }
    return out;
  }
  return value;
}

export class BlockEntity {
  readonly type: string;
  data: Record<string, unknown>;
  dirty = false;

  constructor(type: string, data: Record<string, unknown> = {}) {
    if (!type) throw new Error("BlockEntity type 不能为空");
    this.type = type;
    this.data = cloneData(data) as Record<string, unknown>;
  }

  markDirty(): void {
    this.dirty = true;
  }

  clearDirty(): void {
    this.dirty = false;
  }

  serialize(): BlockEntitySerialized {
    return {
      type: this.type,
      data: cloneData(this.data) as Record<string, unknown>,
    };
  }

  static deserialize(raw: unknown): BlockEntity {
    if (!raw || typeof raw !== "object") throw new Error("BlockEntity 序列化数据无效");
    const obj = raw as { type?: unknown; data?: unknown };
    if (typeof obj.type !== "string" || !obj.type) {
      throw new Error("BlockEntity 序列化数据缺少 type");
    }
    if (!obj.data || typeof obj.data !== "object" || Array.isArray(obj.data)) {
      throw new Error("BlockEntity 序列化数据缺少 data");
    }
    return new BlockEntity(obj.type, obj.data as Record<string, unknown>);
  }
}

export function serializeBlockEntity(entity: BlockEntity): BlockEntitySerialized {
  return entity.serialize();
}

export function deserializeBlockEntity(raw: unknown): BlockEntity {
  return BlockEntity.deserialize(raw);
}
