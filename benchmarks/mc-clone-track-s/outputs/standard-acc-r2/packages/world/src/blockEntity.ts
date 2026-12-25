export interface BlockEntityLike {
  type: string;
  data: Record<string, unknown>;
  dirty?: boolean;
}

function utf8Encode(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

function utf8Decode(bytes: Uint8Array): string {
  let result = '';
  let i = 0;
  while (i < bytes.length) {
    const first = bytes[i++]!;
    let code: number;
    if (first < 0x80) {
      code = first;
    } else if ((first & 0xe0) === 0xc0) {
      code = ((first & 0x1f) << 6) | (bytes[i++]! & 0x3f);
    } else if ((first & 0xf0) === 0xe0) {
      code = ((first & 0x0f) << 12) | ((bytes[i++]! & 0x3f) << 6) | (bytes[i++]! & 0x3f);
    } else {
      code = ((first & 0x07) << 18) | ((bytes[i++]! & 0x3f) << 12) | ((bytes[i++]! & 0x3f) << 6) | (bytes[i++]! & 0x3f);
    }
    result += String.fromCodePoint(code);
  }
  return result;
}

export function encodeBlockEntity(entity: BlockEntityLike): Uint8Array {
  const typeBytes = utf8Encode(entity.type);
  const dataBytes = utf8Encode(JSON.stringify(entity.data));
  const out = new Uint8Array(1 + 2 + typeBytes.length + 4 + dataBytes.length);
  let offset = 0;
  out[offset++] = 1;
  out[offset++] = typeBytes.length & 0xff;
  out[offset++] = (typeBytes.length >>> 8) & 0xff;
  out.set(typeBytes, offset);
  offset += typeBytes.length;
  out[offset++] = dataBytes.length & 0xff;
  out[offset++] = (dataBytes.length >>> 8) & 0xff;
  out[offset++] = (dataBytes.length >>> 16) & 0xff;
  out[offset++] = (dataBytes.length >>> 24) & 0xff;
  out.set(dataBytes, offset);
  return out;
}

export function decodeBlockEntity(bytes: Uint8Array): BlockEntityLike {
  if (bytes.length < 7) throw new Error('方块实体数据过短');
  let offset = 0;
  const version = bytes[offset++]!;
  if (version !== 1) throw new Error(`不支持的方块实体版本: ${version}`);
  const typeLength = bytes[offset]! | (bytes[offset + 1]! << 8);
  offset += 2;
  if (offset + typeLength + 4 > bytes.length) throw new Error('方块实体类型长度越界');
  const type = utf8Decode(bytes.subarray(offset, offset + typeLength));
  offset += typeLength;
  const dataLength =
    bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16) | (bytes[offset + 3]! << 24);
  offset += 4;
  if (dataLength < 0 || offset + dataLength > bytes.length) throw new Error('方块实体数据长度越界');
  const dataText = utf8Decode(bytes.subarray(offset, offset + dataLength));
  const parsed: unknown = JSON.parse(dataText);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('方块实体 data 必须为对象');
  }
  return { type, data: parsed as Record<string, unknown> };
}

export class BlockEntityBase implements BlockEntityLike {
  readonly type: string;
  data: Record<string, unknown>;
  dirty = false;

  constructor(type: string, data: Record<string, unknown> = {}) {
    this.type = type;
    this.data = data;
  }

  markDirty(): void {
    this.dirty = true;
  }

  serialize(): Uint8Array {
    return encodeBlockEntity({ type: this.type, data: this.data });
  }

  static deserialize(bytes: Uint8Array): BlockEntityBase {
    const decoded = decodeBlockEntity(bytes);
    return new BlockEntityBase(decoded.type, decoded.data);
  }
}

export class ChestBlockEntity extends BlockEntityBase {
  constructor(data: Record<string, unknown> = {}) {
    super('chest', data);
  }
}

export type BlockEntityFactory = (data: Record<string, unknown>) => BlockEntityBase;

export class BlockEntityRegistry {
  private readonly factories = new Map<string, BlockEntityFactory>();

  register(type: string, factory: BlockEntityFactory): this {
    this.factories.set(type, factory);
    return this;
  }

  create(type: string, data: Record<string, unknown> = {}): BlockEntityBase {
    const factory = this.factories.get(type);
    return factory ? factory(data) : new BlockEntityBase(type, data);
  }

  deserialize(bytes: Uint8Array): BlockEntityBase {
    const decoded = decodeBlockEntity(bytes);
    const entity = this.create(decoded.type, decoded.data);
    return entity;
  }
}

export const blockEntityRegistry = new BlockEntityRegistry();
blockEntityRegistry.register('chest', (data) => new ChestBlockEntity(data));
