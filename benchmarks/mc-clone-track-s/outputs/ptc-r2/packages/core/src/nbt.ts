// NBT 等价物编解码：compound/list/数组等 12 类标签、大端字节流与 32 位变长整数。

export type NbtTagType = 'end' | 'byte' | 'short' | 'int' | 'long' | 'float' | 'double' | 'byteArray' | 'string' | 'list' | 'compound' | 'intArray' | 'longArray';

export interface NbtByteTag { type: 'byte'; value: number; }
export interface NbtShortTag { type: 'short'; value: number; }
export interface NbtIntTag { type: 'int'; value: number; }
export interface NbtLongTag { type: 'long'; value: number; }
export interface NbtFloatTag { type: 'float'; value: number; }
export interface NbtDoubleTag { type: 'double'; value: number; }
export interface NbtByteArrayTag { type: 'byteArray'; value: number[]; }
export interface NbtStringTag { type: 'string'; value: string; }
export interface NbtListTag { type: 'list'; elementType: NbtTagType; value: NbtTag[]; }
export interface NbtCompoundTag { type: 'compound'; value: Record<string, NbtTag>; }
export interface NbtIntArrayTag { type: 'intArray'; value: number[]; }
export interface NbtLongArrayTag { type: 'longArray'; value: number[]; }

export interface NbtEndTag { type: 'end'; }

export type NbtTag =
  | NbtEndTag | NbtByteTag | NbtShortTag | NbtIntTag | NbtLongTag | NbtFloatTag | NbtDoubleTag
  | NbtByteArrayTag | NbtStringTag | NbtListTag | NbtCompoundTag | NbtIntArrayTag | NbtLongArrayTag;

const TYPE_IDS: Record<NbtTagType, number> = {
  end: 0, byte: 1, short: 2, int: 3, long: 4, float: 5, double: 6,
  byteArray: 7, string: 8, list: 9, compound: 10, intArray: 11, longArray: 12,
};

const ID_TYPES: Record<number, NbtTagType> = {
  0: 'end', 1: 'byte', 2: 'short', 3: 'int', 4: 'long', 5: 'float', 6: 'double',
  7: 'byteArray', 8: 'string', 9: 'list', 10: 'compound', 11: 'intArray', 12: 'longArray',
};

export function nbtByte(value: number): NbtByteTag { return { type: 'byte', value }; }
export function nbtShort(value: number): NbtShortTag { return { type: 'short', value }; }
export function nbtInt(value: number): NbtIntTag { return { type: 'int', value }; }
export function nbtLong(value: number): NbtLongTag { return { type: 'long', value }; }
export function nbtFloat(value: number): NbtFloatTag { return { type: 'float', value }; }
export function nbtDouble(value: number): NbtDoubleTag { return { type: 'double', value }; }
export function nbtString(value: string): NbtStringTag { return { type: 'string', value }; }
export function nbtByteArray(value: readonly number[]): NbtByteArrayTag { return { type: 'byteArray', value: [...value] }; }
export function nbtIntArray(value: readonly number[]): NbtIntArrayTag { return { type: 'intArray', value: [...value] }; }
export function nbtLongArray(value: readonly number[]): NbtLongArrayTag { return { type: 'longArray', value: [...value] }; }
export function nbtList(elementType: NbtTagType, value: readonly NbtTag[]): NbtListTag { return { type: 'list', elementType, value: [...value] }; }
export function nbtCompound(value: Record<string, NbtTag>): NbtCompoundTag { return { type: 'compound', value: { ...value } }; }

function encodeUtf8(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i) ?? 0;
    if (code > 0xffff) i++;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  return bytes;
}

function decodeUtf8(bytes: Uint8Array): string {
  let result = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++] ?? 0;
    if (b0 < 0x80) { result += String.fromCodePoint(b0); continue; }
    if ((b0 & 0xe0) === 0xc0) {
      const b1 = bytes[i++];
      if (b1 === undefined || (b1 & 0xc0) !== 0x80) throw new RangeError('非法 UTF-8 序列');
      result += String.fromCodePoint(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0) {
      const b1 = bytes[i++]; const b2 = bytes[i++];
      if (b1 === undefined || b2 === undefined || (b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) throw new RangeError('非法 UTF-8 序列');
      result += String.fromCodePoint(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0) {
      const b1 = bytes[i++]; const b2 = bytes[i++]; const b3 = bytes[i++];
      if (b1 === undefined || b2 === undefined || b3 === undefined || (b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) throw new RangeError('非法 UTF-8 序列');
      result += String.fromCodePoint(((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
    } else {
      throw new RangeError('非法 UTF-8 首字节');
    }
  }
  return result;
}

class ByteWriter {
  readonly out: number[] = [];
  private readonly scratch = new DataView(new ArrayBuffer(8));

  u8(value: number): void { this.out.push(value & 0xff); }
  i8(value: number): void { this.out.push(value & 0xff); }
  i16(value: number): void { this.scratch.setInt16(0, value, false); this.pushBytes(2); }
  u16(value: number): void { this.scratch.setUint16(0, value & 0xffff, false); this.pushBytes(2); }
  i32(value: number): void { this.scratch.setInt32(0, value | 0, false); this.pushBytes(4); }
  i64(value: number): void { this.scratch.setBigInt64(0, BigInt.asIntN(64, BigInt(Math.trunc(value))), false); this.pushBytes(8); }
  f32(value: number): void { this.scratch.setFloat32(0, value, false); this.pushBytes(4); }
  f64(value: number): void { this.scratch.setFloat64(0, value, false); this.pushBytes(8); }
  private pushBytes(count: number): void { for (let i = 0; i < count; i++) this.out.push(this.scratch.getUint8(i)); }
  string(value: string): void {
    const bytes = encodeUtf8(value);
    if (bytes.length > 65535) throw new RangeError('NBT 字符串过长');
    this.u16(bytes.length);
    for (const b of bytes) this.out.push(b);
  }
}

class ByteReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  offset = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  remaining(): number { return this.bytes.byteLength - this.offset; }

  private ensure(bytesNeeded: number): void {
    if (bytesNeeded < 0 || this.offset + bytesNeeded > this.bytes.byteLength) throw new RangeError('NBT 数据越界');
  }

  u8(): number { this.ensure(1); const value = this.view.getUint8(this.offset); this.offset += 1; return value; }
  i8(): number { this.ensure(1); const value = this.view.getInt8(this.offset); this.offset += 1; return value; }
  u16(): number { this.ensure(2); const value = this.view.getUint16(this.offset, false); this.offset += 2; return value; }
  i16(): number { this.ensure(2); const value = this.view.getInt16(this.offset, false); this.offset += 2; return value; }
  i32(): number { this.ensure(4); const value = this.view.getInt32(this.offset, false); this.offset += 4; return value; }
  i64(): number { this.ensure(8); const value = this.view.getBigInt64(this.offset, false); this.offset += 8; return Number(value); }
  f32(): number { this.ensure(4); const value = this.view.getFloat32(this.offset, false); this.offset += 4; return value; }
  f64(): number { this.ensure(8); const value = this.view.getFloat64(this.offset, false); this.offset += 8; return value; }

  string(): string {
    const length = this.u16();
    this.ensure(length);
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return decodeUtf8(slice);
  }
}

const MAX_DEPTH = 256;

function writeTag(writer: ByteWriter, name: string, tag: NbtTag, depth: number): void {
  if (depth > MAX_DEPTH) throw new RangeError('NBT 嵌套过深');
  if (tag.type === 'end') throw new RangeError('NBT 不能写出 end 标签');
  writer.u8(TYPE_IDS[tag.type]);
  writer.string(name);
  writePayload(writer, tag, depth);
}

function writePayload(writer: ByteWriter, tag: NbtTag, depth: number): void {
  switch (tag.type) {
    case 'byte': writer.i8(tag.value); break;
    case 'short': writer.i16(tag.value); break;
    case 'int': writer.i32(tag.value); break;
    case 'long': writer.i64(tag.value); break;
    case 'float': writer.f32(tag.value); break;
    case 'double': writer.f64(tag.value); break;
    case 'string': writer.string(tag.value); break;
    case 'byteArray':
      writer.i32(tag.value.length);
      for (const value of tag.value) writer.i8(value);
      break;
    case 'intArray':
      writer.i32(tag.value.length);
      for (const value of tag.value) writer.i32(value);
      break;
    case 'longArray':
      writer.i32(tag.value.length);
      for (const value of tag.value) writer.i64(value);
      break;
    case 'list': {
      if (tag.elementType === 'end' && tag.value.length > 0) throw new RangeError('end 元素列表必须为空');
      writer.u8(TYPE_IDS[tag.elementType] ?? -1);
      writer.i32(tag.value.length);
      for (const item of tag.value) {
        if (item.type !== tag.elementType) throw new RangeError(`列表元素类型不一致: 期望 ${tag.elementType}，实际 ${item.type}`);
        writePayload(writer, item, depth + 1);
      }
      break;
    }
    case 'compound': {
      for (const key of Object.keys(tag.value)) {
        const child = tag.value[key];
        if (!child) continue;
        writeTag(writer, key, child, depth + 1);
      }
      writer.u8(0);
      break;
    }
    case 'end': throw new RangeError('end 标签不能作为负载');
  }
}

function readTypeId(reader: ByteReader): NbtTagType {
  const id = reader.u8();
  const type = ID_TYPES[id];
  if (!type) throw new RangeError(`未知 NBT 标签类型: ${id}`);
  return type;
}

function readPayload(reader: ByteReader, type: NbtTagType, depth: number): NbtTag {
  if (depth > MAX_DEPTH) throw new RangeError('NBT 嵌套过深');
  switch (type) {
    case 'byte': return nbtByte(reader.i8());
    case 'short': return nbtShort(reader.i16());
    case 'int': return nbtInt(reader.i32());
    case 'long': return nbtLong(reader.i64());
    case 'float': return nbtFloat(reader.f32());
    case 'double': return nbtDouble(reader.f64());
    case 'string': return nbtString(reader.string());
    case 'byteArray': {
      const length = reader.i32();
      if (length < 0 || length > reader.remaining()) throw new RangeError('byteArray 长度非法');
      const values: number[] = [];
      for (let i = 0; i < length; i++) values.push(reader.i8());
      return nbtByteArray(values);
    }
    case 'intArray': {
      const length = reader.i32();
      if (length < 0 || length * 4 > reader.remaining()) throw new RangeError('intArray 长度非法');
      const values: number[] = [];
      for (let i = 0; i < length; i++) values.push(reader.i32());
      return nbtIntArray(values);
    }
    case 'longArray': {
      const length = reader.i32();
      if (length < 0 || length * 8 > reader.remaining()) throw new RangeError('longArray 长度非法');
      const values: number[] = [];
      for (let i = 0; i < length; i++) values.push(reader.i64());
      return nbtLongArray(values);
    }
    case 'list': {
      const elementType = readTypeId(reader);
      const length = reader.i32();
      if (length < 0) throw new RangeError('list 长度非法');
      if (elementType === 'end') {
        if (length > 0) throw new RangeError('end 元素列表必须为空');
        return nbtList('end', []);
      }
      if (length > reader.remaining()) throw new RangeError('list 长度超出数据范围');
      const items: NbtTag[] = [];
      for (let i = 0; i < length; i++) items.push(readPayload(reader, elementType, depth + 1));
      return nbtList(elementType, items);
    }
    case 'compound': {
      const value: Record<string, NbtTag> = {};
      while (true) {
        const childType = readTypeId(reader);
        if (childType === 'end') break;
        const name = reader.string();
        value[name] = readPayload(reader, childType, depth + 1);
      }
      return nbtCompound(value);
    }
    case 'end': throw new RangeError('非法 end 负载');
  }
}

export function encodeNbt(tag: NbtTag, rootName = ''): Uint8Array {
  const writer = new ByteWriter();
  writeTag(writer, rootName, tag, 0);
  return Uint8Array.from(writer.out);
}

export function decodeNbt(bytes: Uint8Array): NbtTag {
  const reader = new ByteReader(bytes);
  const type = readTypeId(reader);
  if (type === 'end') throw new RangeError('根标签不能为 end');
  reader.string();
  const tag = readPayload(reader, type, 0);
  if (reader.offset !== bytes.length) throw new RangeError('NBT 尾部存在多余字节');
  return tag;
}

function numberEquals(a: number, b: number): boolean {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}

export function nbtEquals(a: NbtTag, b: NbtTag): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'byte': case 'short': case 'int': case 'long': case 'float': case 'double':
      return numberEquals(a.value, (b as typeof a).value);
    case 'string': return a.value === (b as NbtStringTag).value;
    case 'byteArray': case 'intArray': case 'longArray': {
      const other = (b as NbtByteArrayTag | NbtIntArrayTag | NbtLongArrayTag).value;
      if (a.value.length !== other.length) return false;
      for (let i = 0; i < a.value.length; i++) if (!numberEquals(a.value[i] as number, other[i] as number)) return false;
      return true;
    }
    case 'list': {
      const other = b as NbtListTag;
      if (a.elementType !== other.elementType || a.value.length !== other.value.length) return false;
      for (let i = 0; i < a.value.length; i++) if (!nbtEquals(a.value[i] as NbtTag, other.value[i] as NbtTag)) return false;
      return true;
    }
    case 'compound': {
      const other = b as NbtCompoundTag;
      const keysA = Object.keys(a.value).sort();
      const keysB = Object.keys(other.value).sort();
      if (keysA.length !== keysB.length) return false;
      for (let i = 0; i < keysA.length; i++) {
        if (keysA[i] !== keysB[i]) return false;
        const key = keysA[i] as string;
        const va = a.value[key];
        const vb = other.value[key];
        if (!va || !vb || !nbtEquals(va, vb)) return false;
      }
      return true;
    }
    case 'end': return true;
  }
}

export function nbtToJson(tag: NbtTag): unknown {
  switch (tag.type) {
    case 'byte': case 'short': case 'int': case 'long': case 'float': case 'double': case 'string':
      return tag.value;
    case 'byteArray': case 'intArray': case 'longArray':
      return [...tag.value];
    case 'list': return tag.value.map((item) => nbtToJson(item));
    case 'compound': {
      const result: Record<string, unknown> = {};
      for (const key of Object.keys(tag.value)) {
        const child = tag.value[key];
        if (child) result[key] = nbtToJson(child);
      }
      return result;
    }
    case 'end': return null;
  }
}

export function encodeVarInt(value: number): Uint8Array {
  let unsigned = value >>> 0;
  const out: number[] = [];
  do {
    let byte = unsigned & 0x7f;
    unsigned >>>= 7;
    if (unsigned !== 0) byte |= 0x80;
    out.push(byte);
  } while (unsigned !== 0);
  return Uint8Array.from(out);
}

export function decodeVarInt(bytes: Uint8Array, offset = 0): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (true) {
    if (shift > 28) throw new RangeError('VarInt 过长');
    if (pos >= bytes.length) throw new RangeError('VarInt 数据截断');
    const byte = bytes[pos++] as number;
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result | 0, next: pos };
}
