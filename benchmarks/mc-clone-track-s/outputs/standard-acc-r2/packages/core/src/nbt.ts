export type NbtTagType =
  | 'byte'
  | 'short'
  | 'int'
  | 'long'
  | 'float'
  | 'double'
  | 'byteArray'
  | 'string'
  | 'list'
  | 'compound'
  | 'intArray'
  | 'longArray';

export interface CompoundTag {
  type: 'compound';
  entries: Record<string, NbtTag>;
}

export interface ListTag {
  type: 'list';
  elementType: NbtTagType;
  items: NbtTag[];
}

export interface StringTag {
  type: 'string';
  value: string;
}

export interface NumericTag {
  type: 'byte' | 'short' | 'int' | 'long' | 'float' | 'double';
  value: number;
}

export interface ArrayTag {
  type: 'byteArray' | 'intArray' | 'longArray';
  value: number[];
}

export type NbtTag = CompoundTag | ListTag | StringTag | NumericTag | ArrayTag;

const TYPE_IDS: Record<NbtTagType, number> = {
  byte: 1,
  short: 2,
  int: 3,
  long: 4,
  float: 5,
  double: 6,
  byteArray: 7,
  string: 8,
  list: 9,
  compound: 10,
  intArray: 11,
  longArray: 12,
};

const ID_TYPES: Record<number, NbtTagType> = Object.fromEntries(
  Object.entries(TYPE_IDS).map(([name, id]) => [id, name as NbtTagType]),
);

export function nbtCompound(entries: Record<string, NbtTag> = {}): CompoundTag {
  return { type: 'compound', entries };
}

export function nbtString(value: string): StringTag {
  return { type: 'string', value };
}

export function nbtByte(value: number): NumericTag {
  return { type: 'byte', value };
}

export function nbtShort(value: number): NumericTag {
  return { type: 'short', value };
}

export function nbtInt(value: number): NumericTag {
  return { type: 'int', value };
}

export function nbtLong(value: number): NumericTag {
  return { type: 'long', value };
}

export function nbtFloat(value: number): NumericTag {
  return { type: 'float', value };
}

export function nbtDouble(value: number): NumericTag {
  return { type: 'double', value };
}

export function nbtList(elementType: NbtTagType, items: NbtTag[]): ListTag {
  return { type: 'list', elementType, items };
}

export function nbtByteArray(value: number[]): ArrayTag {
  return { type: 'byteArray', value };
}

export function nbtIntArray(value: number[]): ArrayTag {
  return { type: 'intArray', value };
}

export function nbtLongArray(value: number[]): ArrayTag {
  return { type: 'longArray', value };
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
    if (first < 0x80) code = first;
    else if ((first & 0xe0) === 0xc0) code = ((first & 0x1f) << 6) | (bytes[i++]! & 0x3f);
    else if ((first & 0xf0) === 0xe0) {
      code = ((first & 0x0f) << 12) | ((bytes[i++]! & 0x3f) << 6) | (bytes[i++]! & 0x3f);
    } else {
      code = ((first & 0x07) << 18) | ((bytes[i++]! & 0x3f) << 12) | ((bytes[i++]! & 0x3f) << 6) | (bytes[i++]! & 0x3f);
    }
    result += String.fromCodePoint(code);
  }
  return result;
}

class ByteWriter {
  private readonly bytes: number[] = [];

  writeByte(value: number): void {
    this.bytes.push(value & 0xff);
  }

  writeU16(value: number): void {
    this.bytes.push(value & 0xff, (value >>> 8) & 0xff);
  }

  writeI32(value: number): void {
    const v = value | 0;
    this.bytes.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  }

  writeI64(value: number): void {
    const big = BigInt.asUintN(64, BigInt(Math.trunc(value)));
    for (let i = 0; i < 8; i++) this.bytes.push(Number((big >> BigInt(i * 8)) & 0xffn));
  }

  writeFloat32(value: number): void {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value, true);
    for (let i = 0; i < 4; i++) this.bytes.push(view.getUint8(i));
  }

  writeFloat64(value: number): void {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value, true);
    for (let i = 0; i < 8; i++) this.bytes.push(view.getUint8(i));
  }

  writeBytes(bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) this.bytes.push(bytes[i]!);
  }

  writeString(text: string): void {
    const encoded = utf8Encode(text);
    if (encoded.length > 0xffff) throw new RangeError('NBT 字符串超过 65535 字节');
    this.writeU16(encoded.length);
    this.writeBytes(encoded);
  }

  finish(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

class ByteReader {
  offset = 0;

  constructor(readonly bytes: Uint8Array) {}

  private ensure(length: number): void {
    if (length < 0 || this.offset + length > this.bytes.length) {
      throw new Error(`NBT 数据越界: offset=${this.offset} length=${length} total=${this.bytes.length}`);
    }
  }

  readByte(): number {
    this.ensure(1);
    return this.bytes[this.offset++]!;
  }

  readI8(): number {
    const value = this.readByte();
    return value > 127 ? value - 256 : value;
  }

  readU16(): number {
    this.ensure(2);
    const value = this.bytes[this.offset]! | (this.bytes[this.offset + 1]! << 8);
    this.offset += 2;
    return value;
  }

  readI16(): number {
    const value = this.readU16();
    return value > 0x7fff ? value - 0x10000 : value;
  }

  readI32(): number {
    this.ensure(4);
    const b = this.bytes;
    const value = b[this.offset]! | (b[this.offset + 1]! << 8) | (b[this.offset + 2]! << 16) | (b[this.offset + 3]! << 24);
    this.offset += 4;
    return value;
  }

  readI64(): number {
    this.ensure(8);
    let big = 0n;
    for (let i = 0; i < 8; i++) big |= BigInt(this.bytes[this.offset + i]!) << BigInt(i * 8);
    this.offset += 8;
    const signed = BigInt.asIntN(64, big);
    return Number(signed);
  }

  readFloat32(): number {
    this.ensure(4);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.offset, 4);
    const value = view.getFloat32(0, true);
    this.offset += 4;
    return value;
  }

  readFloat64(): number {
    this.ensure(8);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.offset, 8);
    const value = view.getFloat64(0, true);
    this.offset += 8;
    return value;
  }

  readString(): string {
    const length = this.readU16();
    this.ensure(length);
    const text = utf8Decode(this.bytes.subarray(this.offset, this.offset + length));
    this.offset += length;
    return text;
  }
}

function writePayload(writer: ByteWriter, tag: NbtTag): void {
  switch (tag.type) {
    case 'byte':
      writer.writeByte(tag.value);
      return;
    case 'short': {
      const value = tag.value & 0xffff;
      writer.writeByte(value);
      writer.writeByte(value >>> 8);
      return;
    }
    case 'int':
      writer.writeI32(tag.value);
      return;
    case 'long':
      writer.writeI64(tag.value);
      return;
    case 'float':
      writer.writeFloat32(tag.value);
      return;
    case 'double':
      writer.writeFloat64(tag.value);
      return;
    case 'byteArray':
      writer.writeI32(tag.value.length);
      for (const value of tag.value) writer.writeByte(value);
      return;
    case 'intArray':
      writer.writeI32(tag.value.length);
      for (const value of tag.value) writer.writeI32(value);
      return;
    case 'longArray':
      writer.writeI32(tag.value.length);
      for (const value of tag.value) writer.writeI64(value);
      return;
    case 'string':
      writer.writeString(tag.value);
      return;
    case 'list':
      writer.writeByte(TYPE_IDS[tag.elementType]);
      writer.writeI32(tag.items.length);
      for (const item of tag.items) {
        if (item.type !== tag.elementType) throw new Error(`列表元素类型不一致: 期望 ${tag.elementType}，实际 ${item.type}`);
        writePayload(writer, item);
      }
      return;
    case 'compound': {
      const keys = Object.keys(tag.entries).sort();
      for (const key of keys) {
        const value = tag.entries[key]!;
        writer.writeByte(TYPE_IDS[value.type]);
        writer.writeString(key);
        writePayload(writer, value);
      }
      writer.writeByte(0);
      return;
    }
  }
}

export function encodeNbt(root: NbtTag): Uint8Array {
  const writer = new ByteWriter();
  writer.writeByte(TYPE_IDS[root.type]);
  writer.writeU16(0);
  writePayload(writer, root);
  return writer.finish();
}

function readPayload(reader: ByteReader, typeId: number): NbtTag {
  switch (typeId) {
    case 1:
      return { type: 'byte', value: reader.readI8() };
    case 2:
      return { type: 'short', value: reader.readI16() };
    case 3:
      return { type: 'int', value: reader.readI32() };
    case 4:
      return { type: 'long', value: reader.readI64() };
    case 5:
      return { type: 'float', value: reader.readFloat32() };
    case 6:
      return { type: 'double', value: reader.readFloat64() };
    case 7: {
      const length = reader.readI32();
      if (length < 0 || length > reader.bytes.length - reader.offset) throw new Error('byteArray 长度越界');
      const value: number[] = [];
      for (let i = 0; i < length; i++) value.push(reader.readByte());
      return { type: 'byteArray', value };
    }
    case 8:
      return { type: 'string', value: reader.readString() };
    case 9: {
      const elementId = reader.readByte();
      const elementType = ID_TYPES[elementId];
      if (!elementType) throw new Error(`未知列表元素类型: ${elementId}`);
      const length = reader.readI32();
      if (length < 0 || length > reader.bytes.length - reader.offset + 1) throw new Error('list 长度越界');
      const items: NbtTag[] = [];
      for (let i = 0; i < length; i++) items.push(readPayload(reader, elementId));
      return { type: 'list', elementType, items };
    }
    case 10: {
      const entries: Record<string, NbtTag> = {};
      while (true) {
        const childType = reader.readByte();
        if (childType === 0) break;
        if (!ID_TYPES[childType]) throw new Error(`未知 compound 子标签类型: ${childType}`);
        const name = reader.readString();
        entries[name] = readPayload(reader, childType);
      }
      return { type: 'compound', entries };
    }
    case 11: {
      const length = reader.readI32();
      if (length < 0 || length > (reader.bytes.length - reader.offset) / 4) throw new Error('intArray 长度越界');
      const value: number[] = [];
      for (let i = 0; i < length; i++) value.push(reader.readI32());
      return { type: 'intArray', value };
    }
    case 12: {
      const length = reader.readI32();
      if (length < 0 || length > (reader.bytes.length - reader.offset) / 8) throw new Error('longArray 长度越界');
      const value: number[] = [];
      for (let i = 0; i < length; i++) value.push(reader.readI64());
      return { type: 'longArray', value };
    }
    default:
      throw new Error(`未知 NBT 类型: ${typeId}`);
  }
}

export function decodeNbt(bytes: Uint8Array): NbtTag {
  const reader = new ByteReader(bytes);
  const rootTypeId = reader.readByte();
  if (rootTypeId === 0) throw new Error('NBT 根标签不能为 END');
  reader.readU16();
  return readPayload(reader, rootTypeId);
}

export function nbtEquals(a: NbtTag, b: NbtTag): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'compound' && b.type === 'compound') {
    const keysA = Object.keys(a.entries).sort();
    const keysB = Object.keys(b.entries).sort();
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i++) {
      if (keysA[i] !== keysB[i]) return false;
      if (!nbtEquals(a.entries[keysA[i]!]!, b.entries[keysB[i]!]!)) return false;
    }
    return true;
  }
  if (a.type === 'list' && b.type === 'list') {
    if (a.elementType !== b.elementType || a.items.length !== b.items.length) return false;
    return a.items.every((item, index) => nbtEquals(item, b.items[index]!));
  }
  if ((a.type === 'string' && b.type === 'string')) return a.value === b.value;
  if ((a.type === 'byteArray' || a.type === 'intArray' || a.type === 'longArray') && a.type === b.type) {
    const other = b as ArrayTag;
    if (a.value.length !== other.value.length) return false;
    return a.value.every((value, index) => value === other.value[index]);
  }
  if (a.type !== 'compound' && a.type !== 'list' && a.type !== 'string' && a.type !== 'byteArray' && a.type !== 'intArray' && a.type !== 'longArray') {
    return (a as NumericTag).value === (b as NumericTag).value;
  }
  return false;
}

export function nbtToJson(tag: NbtTag): unknown {
  switch (tag.type) {
    case 'compound': {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(tag.entries).sort()) out[key] = nbtToJson(tag.entries[key]!);
      return out;
    }
    case 'list':
      return tag.items.map((item) => nbtToJson(item));
    case 'string':
      return tag.value;
    case 'byteArray':
    case 'intArray':
    case 'longArray':
      return [...tag.value];
    default:
      return tag.value;
  }
}

export function encodeVarint(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new RangeError(`varint 仅支持 uint32: ${value}`);
  }
  const out: number[] = [];
  let remaining = value >>> 0;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining !== 0) byte |= 0x80;
    out.push(byte);
  } while (remaining !== 0);
  return new Uint8Array(out);
}

export function decodeVarint(bytes: Uint8Array, offset = 0): { value: number; length: number } {
  let value = 0;
  let shift = 0;
  let length = 0;
  while (true) {
    if (offset + length >= bytes.length) throw new Error('varint 数据截断');
    const byte = bytes[offset + length]!;
    length++;
    if (length > 5) throw new Error('varint 过长');
    if (length === 5 && (byte & 0xf0) !== 0) throw new Error('varint 超出 uint32 范围');
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return { value: value >>> 0, length };
}
