// 方块实体基类、类型注册表与可往返序列化接口。

import type { BlockEntityLike } from './section';

export interface SerializedBlockEntity {
  type: string;
  x: number;
  y: number;
  z: number;
  data: Record<string, unknown>;
}

function cloneData(data: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
}

export class BlockEntity implements BlockEntityLike {
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  data: Record<string, unknown>;
  dirty = false;

  constructor(type: string, x = 0, y = 0, z = 0, data: Record<string, unknown> = {}) {
    this.type = type;
    this.x = x;
    this.y = y;
    this.z = z;
    this.data = cloneData(data);
  }

  markDirty(): void {
    this.dirty = true;
  }

  serialize(): SerializedBlockEntity {
    return { type: this.type, x: this.x, y: this.y, z: this.z, data: cloneData(this.data) };
  }

  static deserialize(payload: SerializedBlockEntity): BlockEntity {
    return new BlockEntity(payload.type, payload.x, payload.y, payload.z, payload.data);
  }

  toJSON(): SerializedBlockEntity {
    return this.serialize();
  }
}

export type BlockEntityFactory = (x: number, y: number, z: number, data: Record<string, unknown>) => BlockEntityLike;

export class BlockEntityRegistry {
  private readonly factories = new Map<string, BlockEntityFactory>();

  register(type: string, factory: BlockEntityFactory): void {
    if (this.factories.has(type)) throw new Error(`方块实体类型重复注册: ${type}`);
    this.factories.set(type, factory);
  }

  has(type: string): boolean {
    return this.factories.has(type);
  }

  types(): string[] {
    return [...this.factories.keys()].sort();
  }

  create(type: string, x: number, y: number, z: number, data: Record<string, unknown> = {}): BlockEntityLike {
    const factory = this.factories.get(type);
    if (!factory) throw new Error(`未注册的方块实体类型: ${type}`);
    return factory(x, y, z, data);
  }
}

export const blockEntityTypes = new BlockEntityRegistry();
blockEntityTypes.register('chest', (x, y, z, data) => new BlockEntity('chest', x, y, z, data));
blockEntityTypes.register('furnace', (x, y, z, data) => new BlockEntity('furnace', x, y, z, data));
blockEntityTypes.register('sign', (x, y, z, data) => new BlockEntity('sign', x, y, z, data));
