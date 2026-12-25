// NBT 等价二进制编解码（大端、9 类标签 + 数组/列表/嵌套）与无符号 LEB128 变长整数。
export type NbtTagType =
  | "end"
  | "byte"
  | "short"
  | "int"
  | "long"
  | "float"
  | "double"
  | "byteArray"
  | "string"
  | "list"
  | "compound"
  | "intArray"
  | "longArray";

export interface NbtEnd {
  type: "end";
}
export interface NbtByte {
  type: "byte";
  value: number;
}
export interface NbtShort {
  type: "short";
  value: number;
}
export interface NbtInt {
  type: "int";
  value: number;
}
export interface NbtLong {
  type: "long";
  value: number | bigint;
}
export interface NbtFloat {
  type: "float";
  value: number;
}
export interface NbtDouble {
  type: "double";
  value: number;
}
export interface NbtString {
  type: "string";
  value: string;
}
export interface NbtByteArray {
  type: "byteArray";
  value: number[];
}
export interface NbtIntArray {
  type: "intArray";
  value: number[];
}
export interface NbtLongArray {
  type: "longArray";
  value: Array<number | bigint>;
}
export interface NbtList {
  type: "list";
  elementType: NbtTagType;
  value: NbtTag[];
}
export interface NbtCompound {
  type: "compound";
  value: Record<string, NbtTag>;
}

export type NbtTag =
  | NbtEnd
  | NbtByte
  | NbtShort
  | NbtInt
  | NbtLong
  | NbtFloat
  | NbtDouble
  | NbtString
  | NbtByteArray
  | NbtIntArray
  | NbtLongArray
  | NbtList
  | NbtCompound;

const TAG_IDS: Readonly<Record<NbtTagType, number>> = {
  end: 0,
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

const ID_TAGS: Readonly<Record<number, NbtTagType>> = {
  0: "end",
  1: "byte",
  2: "short",
  3: "int",
  4: "long",
  5: "float",
  6: "double",
  7: "byteArray",
  8: "string",
  9: "list",
  10: "compound",
  11: "intArray",
  12: "longArray",
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const MAX_DEPTH = 64;

function toInt64(value: number | bigint): bigint {
  if (typeof value === "bigint") return BigInt.asIntN(64, value);
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new RangeError(`long 必须为整数: ${String(value)}`);
  }
  return BigInt.asIntN(64, BigInt(value));
}

class NbtWriter {
  private readonly bytes: number[] = [];
  private readonly scratch = new DataView(new ArrayBuffer(8));

  u8(value: number): void {
    this.bytes.push(value & 0xff);
  }

  u16(value: number): void {
    this.bytes.push((value >>> 8) & 0xff, value & 0xff);
  }

  i16(value: number): void {
    this.scratch.setInt16(0, value, false);
    this.bytes.push(this.scratch.getUint8(0), this.scratch.getUint8(1));
  }

  i32(value: number): void {
    this.scratch.setInt32(0, value, false);
    for (let i = 0; i < 4; i++) this.bytes.push(this.scratch.getUint8(i));
  }

  i64(value: number | bigint): void {
    this.scratch.setBigInt64(0, toInt64(value), false);
    for (let i = 0; i < 8; i++) this.bytes.push(this.scratch.getUint8(i));
  }

  f32(value: number): void {
    this.scratch.setFloat32(0, value, false);
    for (let i = 0; i < 4; i++) this.bytes.push(this.scratch.getUint8(i));
  }

  f64(value: number): void {
    this.scratch.setFloat64(0, value, false);
    for (let i = 0; i < 8; i++) this.bytes.push(this.scratch.getUint8(i));
  }

  str(value: string): void {
    const encoded = textEncoder.encode(value);
    if (encoded.length > 0xffff) throw new RangeError("NBT 字符串超长");
    this.u16(encoded.length);
    for (const byte of encoded) this.bytes.push(byte);
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

function writePayload(writer: NbtWriter, tag: NbtTag, depth: number): void {
  if (depth > MAX_DEPTH) throw new RangeError("NBT 嵌套过深");
  switch (tag.type) {
    case "end":
      throw new Error("不能编码 end 标签负载");
    case "byte":
      if (!Number.isInteger(tag.value) || tag.value < -128 || tag.value > 127) {
        throw new RangeError(`byte 越界: ${tag.value}`);
      }
      writer.u8(tag.value & 0xff);
      return;
    case "short":
      if (!Number.isInteger(tag.value) || tag.value < -32768 || tag.value > 32767) {
        throw new RangeError(`short 越界: ${tag.value}`);
      }
      writer.i16(tag.value);
      return;
    case "int":
      writer.i32(tag.value);
      return;
    case "long":
      writer.i64(tag.value);
      return;
    case "float":
      writer.f32(tag.value);
      return;
    case "double":
      writer.f64(tag.value);
      return;
    case "string":
      writer.str(tag.value);
      return;
    case "byteArray":
      writer.i32(tag.value.length);
      for (const v of tag.value) {
        if (!Number.isInteger(v) || v < -128 || v > 127) {
          throw new RangeError(`byteArray 元素越界: ${v}`);
        }
        writer.u8(v & 0xff);
      }
      return;
    case "intArray":
      writer.i32(tag.value.length);
      for (const v of tag.value) writer.i32(v);
      return;
    case "longArray":
      writer.i32(tag.value.length);
      for (const v of tag.value) writer.i64(v);
      return;
    case "list": {
      let elementType = tag.elementType;
      if (tag.value.length > 0 && elementType === "end") elementType = tag.value[0]!.type;
      const elementId = TAG_IDS[elementType];
      if (elementId === undefined) throw new Error(`未知列表元素类型: ${elementType}`);
      if (elementId === 0 && tag.value.length > 0) {
        throw new Error("非空列表不能使用 end 元素类型");
      }
      writer.u8(elementId);
      writer.i32(tag.value.length);
      for (const item of tag.value) {
        if (item.type !== elementType) {
          throw new Error(`列表元素类型不一致: 期望 ${elementType}，实际 ${item.type}`);
        }
        writePayload(writer, item, depth + 1);
      }
      return;
    }
    case "compound": {
      for (const key of Object.keys(tag.value).sort()) {
        const child = tag.value[key]!;
        if (child.type === "end") throw new Error(`compound 字段 ${key} 不能为 end`);
        writer.u8(TAG_IDS[child.type]);
        writer.str(key);
        writePayload(writer, child, depth + 1);
      }
      writer.u8(0);
      return;
    }
  }
}

export function encodeNbt(root: NbtTag): Uint8Array {
  if (root.type === "end") throw new Error("NBT 根标签不能为 end");
  const writer = new NbtWriter();
  writer.u8(TAG_IDS[root.type]);
  writer.str("root");
  writePayload(writer, root, 0);
  return writer.finish();
}

class NbtReader {
  offset = 0;
  private readonly bytes: Uint8Array;
  private readonly view: DataView;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private ensure(count: number): void {
    if (count < 0 || this.offset + count > this.bytes.length) {
      throw new RangeError("NBT 数据越界");
    }
  }

  u8(): number {
    this.ensure(1);
    return this.bytes[this.offset++]!;
  }

  u16(): number {
    this.ensure(2);
    const value = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return value;
  }

  i8(): number {
    this.ensure(1);
    const value = this.view.getInt8(this.offset);
    this.offset += 1;
    return value;
  }

  i16(): number {
    this.ensure(2);
    const value = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return value;
  }

  i32(): number {
    this.ensure(4);
    const value = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return value;
  }

  i64(): number | bigint {
    this.ensure(8);
    const value = this.view.getBigInt64(this.offset, false);
    this.offset += 8;
    const asNumber = Number(value);
    return Number.isSafeInteger(asNumber) ? asNumber : value;
  }

  f32(): number {
    this.ensure(4);
    const value = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return value;
  }

  f64(): number {
    this.ensure(8);
    const value = this.view.getFloat64(this.offset, false);
    this.offset += 8;
    return value;
  }

  str(): string {
    const length = this.u16();
    this.ensure(length);
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return textDecoder.decode(slice);
  }

  payload(type: NbtTagType, depth: number): NbtTag {
    if (depth > MAX_DEPTH) throw new RangeError("NBT 嵌套过深");
    switch (type) {
      case "end":
        throw new Error("无效的 end 负载");
      case "byte":
        return { type: "byte", value: this.i8() };
      case "short":
        return { type: "short", value: this.i16() };
      case "int":
        return { type: "int", value: this.i32() };
      case "long":
        return { type: "long", value: this.i64() };
      case "float":
        return { type: "float", value: this.f32() };
      case "double":
        return { type: "double", value: this.f64() };
      case "string":
        return { type: "string", value: this.str() };
      case "byteArray": {
        const length = this.i32();
        if (length < 0 || length > this.bytes.length) throw new RangeError("byteArray 长度非法");
        this.ensure(length);
        const value: number[] = [];
        for (let i = 0; i < length; i++) value.push(this.i8());
        return { type: "byteArray", value };
      }
      case "intArray": {
        const length = this.i32();
        if (length < 0 || length > this.bytes.length || length * 4 > this.bytes.length) {
          throw new RangeError("intArray 长度非法");
        }
        const value: number[] = [];
        for (let i = 0; i < length; i++) value.push(this.i32());
        return { type: "intArray", value };
      }
      case "longArray": {
        const length = this.i32();
        if (length < 0 || length > this.bytes.length || length * 8 > this.bytes.length) {
          throw new RangeError("longArray 长度非法");
        }
        const value: Array<number | bigint> = [];
        for (let i = 0; i < length; i++) value.push(this.i64());
        return { type: "longArray", value };
      }
      case "list": {
        const elementTypeId = this.u8();
        const elementType = ID_TAGS[elementTypeId];
        if (!elementType) throw new Error(`未知列表元素类型: ${elementTypeId}`);
        const length = this.i32();
        if (length < 0 || length > this.bytes.length) throw new RangeError("list 长度非法");
        if (elementType === "end" && length > 0) throw new Error("非空列表元素类型不能为 end");
        const value: NbtTag[] = [];
        for (let i = 0; i < length; i++) value.push(this.payload(elementType, depth + 1));
        return { type: "list", elementType, value };
      }
      case "compound": {
        const value: Record<string, NbtTag> = {};
        for (;;) {
          const typeId = this.u8();
          if (typeId === 0) break;
          const childType = ID_TAGS[typeId];
          if (!childType) throw new Error(`未知标签类型: ${typeId}`);
          const name = this.str();
          value[name] = this.payload(childType, depth + 1);
        }
        return { type: "compound", value };
      }
    }
  }
}

export function decodeNbt(input: Uint8Array): NbtTag {
  if (!(input instanceof Uint8Array)) throw new TypeError("decodeNbt 需要 Uint8Array");
  const reader = new NbtReader(input);
  const rootTypeId = reader.u8();
  const rootType = ID_TAGS[rootTypeId];
  if (!rootType || rootType === "end") throw new Error(`非法根标签类型: ${rootTypeId}`);
  reader.str();
  const tag = reader.payload(rootType, 0);
  if (reader.offset !== input.length) throw new Error("NBT 存在尾随字节");
  return tag;
}

function bigintOf(value: number | bigint): bigint {
  return typeof value === "bigint" ? value : BigInt(value);
}

export function nbtEquals(a: NbtTag, b: NbtTag): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case "end":
      return true;
    case "byte":
    case "short":
    case "int":
    case "float":
    case "double":
    case "string":
      return Object.is(a.value, (b as typeof a).value);
    case "long":
      return bigintOf(a.value) === bigintOf((b as NbtLong).value);
    case "byteArray":
    case "intArray": {
      const bv = (b as NbtByteArray | NbtIntArray).value;
      if (a.value.length !== bv.length) return false;
      return a.value.every((v, i) => v === bv[i]);
    }
    case "longArray": {
      const bv = (b as NbtLongArray).value;
      if (a.value.length !== bv.length) return false;
      return a.value.every((v, i) => bigintOf(v) === bigintOf(bv[i]!));
    }
    case "list": {
      const bl = b as NbtList;
      if (a.elementType !== bl.elementType || a.value.length !== bl.value.length) return false;
      return a.value.every((item, i) => nbtEquals(item, bl.value[i]!));
    }
    case "compound": {
      const bv = (b as NbtCompound).value;
      const ak = Object.keys(a.value).sort();
      const bk = Object.keys(bv).sort();
      if (ak.length !== bk.length) return false;
      for (let i = 0; i < ak.length; i++) {
        if (ak[i] !== bk[i]) return false;
        if (!nbtEquals(a.value[ak[i]!]!, bv[bk[i]!]!)) return false;
      }
      return true;
    }
  }
}

export function nbtToJson(tag: NbtTag): unknown {
  switch (tag.type) {
    case "compound": {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(tag.value)) out[key] = nbtToJson(tag.value[key]!);
      return out;
    }
    case "list":
      return tag.value.map((item) => nbtToJson(item));
    case "byteArray":
    case "intArray":
      return tag.value.slice();
    case "longArray":
      return tag.value.map((v) => (typeof v === "bigint" ? v.toString() : v));
    case "long":
      return typeof tag.value === "bigint" ? tag.value.toString() : tag.value;
    case "string":
    case "int":
    case "float":
    case "byte":
    case "short":
    case "double":
      return tag.value;
    case "end":
      return null;
  }
}

export function encodeVarInt(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new RangeError(`varint 必须为 0..2^32-1 的整数: ${value}`);
  }
  const out: number[] = [];
  let remaining = value >>> 0;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining !== 0) byte |= 0x80;
    out.push(byte);
  } while (remaining !== 0);
  return Uint8Array.from(out);
}

export function decodeVarInt(
  bytes: Uint8Array,
  offset = 0,
): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let position = offset;
  for (let i = 0; i < 5; i++) {
    if (position >= bytes.length) throw new RangeError("varint 数据截断");
    const byte = bytes[position++]!;
    result = (result | ((byte & 0x7f) << shift)) >>> 0;
    if ((byte & 0x80) === 0) return { value: result, next: position };
    shift += 7;
  }
  throw new RangeError("varint 过长");
}
