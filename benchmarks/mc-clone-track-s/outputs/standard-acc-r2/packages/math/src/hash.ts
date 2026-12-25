const FNV_OFFSET_A = 0x811c9dc5;
const FNV_OFFSET_B = 0x9e3779b9;
const FNV_PRIME = 0x01000193;

function hex8(value: number): string {
  return (value >>> 0).toString(16).padStart(8, '0');
}

function utf8Bytes(text: string): Uint8Array {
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
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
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

export class StateHasher {
  private a = FNV_OFFSET_A;
  private b = FNV_OFFSET_B;
  private length = 0;

  update(bytes: Uint8Array): this {
    for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i]!;
      this.a = Math.imul(this.a ^ byte, FNV_PRIME) >>> 0;
      this.b = (Math.imul(this.b + byte + 0x9e37, 0x85ebca6b) >>> 0);
      this.b = ((this.b << 13) | (this.b >>> 19)) >>> 0;
      this.length++;
    }
    return this;
  }

  updateInt32(value: number): this {
    const view = new DataView(new ArrayBuffer(4));
    view.setInt32(0, value | 0, true);
    return this.update(new Uint8Array(view.buffer));
  }

  updateUint32(value: number): this {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, value >>> 0, true);
    return this.update(new Uint8Array(view.buffer));
  }

  updateFloat32(value: number): this {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value, true);
    return this.update(new Uint8Array(view.buffer));
  }

  updateFloat64(value: number): this {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value, true);
    return this.update(new Uint8Array(view.buffer));
  }

  updateString(text: string): this {
    const bytes = utf8Bytes(text);
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, bytes.length, true);
    this.update(new Uint8Array(view.buffer));
    return this.update(bytes);
  }

  digest(): string {
    let a = this.a;
    let b = this.b;
    const lengthView = new DataView(new ArrayBuffer(4));
    lengthView.setUint32(0, this.length >>> 0, true);
    const lengthBytes = new Uint8Array(lengthView.buffer);
    for (let i = 0; i < 4; i++) {
      const byte = lengthBytes[i]!;
      a = Math.imul(a ^ byte, FNV_PRIME) >>> 0;
      b = Math.imul(b + byte + 0x9e37, 0x85ebca6b) >>> 0;
      b = ((b << 13) | (b >>> 19)) >>> 0;
    }
    return hex8(a) + hex8(b);
  }
}

export function hashBytes(bytes: Uint8Array): string {
  return new StateHasher().update(bytes).digest();
}

export function hashStrings(...parts: string[]): string {
  const hasher = new StateHasher();
  for (const part of parts) hasher.updateString(part);
  return hasher.digest();
}

export function f32(value: number): string {
  return new StateHasher().updateFloat32(value).digest();
}
