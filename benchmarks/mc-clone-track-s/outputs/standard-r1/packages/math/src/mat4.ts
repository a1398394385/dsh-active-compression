import type { Vec3 } from "./vec3";

export type Mat4 = number[];

function fromNumberArray(values: number[]): Mat4 {
  if (values.length !== 16) throw new RangeError(`Mat4 需要 16 个元素，实际 ${values.length}`);
  return values.slice();
}

function cell(m: Mat4, row: number, col: number): number {
  return m[col * 4 + row] ?? 0;
}

function setCell(m: Mat4, row: number, col: number, value: number): void {
  m[col * 4 + row] = value;
}

export function identity(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function perspective(fovYRadians: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovYRadians / 2);
  const nf = 1 / (near - far);
  return fromNumberArray([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

export function ortho(
  left: number,
  right: number,
  bottom: number,
  top: number,
  near: number,
  far: number,
): Mat4 {
  const lr = 1 / (left - right);
  const bt = 1 / (bottom - top);
  const nf = 1 / (near - far);
  return fromNumberArray([
    -2 * lr, 0, 0, 0,
    0, -2 * bt, 0, 0,
    0, 0, 2 * nf, 0,
    (left + right) * lr, (top + bottom) * bt, (far + near) * nf, 1,
  ]);
}

export function lookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  let zx = eye.x - target.x;
  let zy = eye.y - target.y;
  let zz = eye.z - target.z;
  let zLen = Math.hypot(zx, zy, zz);
  if (zLen === 0) {
    zx = 0;
    zy = 0;
    zz = 1;
    zLen = 1;
  }
  zx /= zLen;
  zy /= zLen;
  zz /= zLen;
  let xx = up.y * zz - up.z * zy;
  let xy = up.z * zx - up.x * zz;
  let xz = up.x * zy - up.y * zx;
  let xLen = Math.hypot(xx, xy, xz);
  if (xLen === 0) {
    xx = 1;
    xy = 0;
    xz = 0;
    xLen = 1;
  }
  xx /= xLen;
  xy /= xLen;
  xz /= xLen;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  return fromNumberArray([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye.x + xy * eye.y + xz * eye.z),
    -(yx * eye.x + yy * eye.y + yz * eye.z),
    -(zx * eye.x + zy * eye.y + zz * eye.z),
    1,
  ]);
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += cell(a, row, k) * cell(b, k, col);
      }
      setCell(out, row, col, sum);
    }
  }
  return out;
}

export function invert(m: Mat4): Mat4 {
  const aug: number[][] = [];
  for (let row = 0; row < 4; row++) {
    const r: number[] = [];
    for (let col = 0; col < 4; col++) r.push(cell(m, row, col));
    for (let col = 0; col < 4; col++) r.push(row === col ? 1 : 0);
    aug.push(r);
  }
  for (let col = 0; col < 4; col++) {
    let pivot = col;
    for (let row = col + 1; row < 4; row++) {
      if (Math.abs(aug[row]![col]!) > Math.abs(aug[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(aug[pivot]![col]!) < 1e-12) {
      throw new RangeError("矩阵不可逆（奇异矩阵）");
    }
    if (pivot !== col) {
      const tmp = aug[col]!;
      aug[col] = aug[pivot]!;
      aug[pivot] = tmp;
    }
    const pivotValue = aug[col]![col]!;
    for (let k = 0; k < 8; k++) aug[col]![k] = aug[col]![k]! / pivotValue;
    for (let row = 0; row < 4; row++) {
      if (row === col) continue;
      const factor = aug[row]![col]!;
      if (factor === 0) continue;
      for (let k = 0; k < 8; k++) {
        aug[row]![k] = aug[row]![k]! - factor * aug[col]![k]!;
      }
    }
  }
  const out = new Array<number>(16).fill(0);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) setCell(out, row, col, aug[row]![col + 4]!);
  }
  return out;
}

export function transpose(m: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) setCell(out, row, col, cell(m, col, row));
  }
  return out;
}

export function transformPoint(m: Mat4, p: Vec3): Vec3 {
  const x = cell(m, 0, 0) * p.x + cell(m, 0, 1) * p.y + cell(m, 0, 2) * p.z + cell(m, 0, 3);
  const y = cell(m, 1, 0) * p.x + cell(m, 1, 1) * p.y + cell(m, 1, 2) * p.z + cell(m, 1, 3);
  const z = cell(m, 2, 0) * p.x + cell(m, 2, 1) * p.y + cell(m, 2, 2) * p.z + cell(m, 2, 3);
  const w = cell(m, 3, 0) * p.x + cell(m, 3, 1) * p.y + cell(m, 3, 2) * p.z + cell(m, 3, 3);
  if (w !== 0 && w !== 1) return { x: x / w, y: y / w, z: z / w };
  return { x, y, z };
}

export function transformDirection(m: Mat4, v: Vec3): Vec3 {
  return {
    x: cell(m, 0, 0) * v.x + cell(m, 0, 1) * v.y + cell(m, 0, 2) * v.z,
    y: cell(m, 1, 0) * v.x + cell(m, 1, 1) * v.y + cell(m, 1, 2) * v.z,
    z: cell(m, 2, 0) * v.x + cell(m, 2, 1) * v.y + cell(m, 2, 2) * v.z,
  };
}

export function translate(m: Mat4, x: number, y: number, z: number): Mat4 {
  return multiply(m, fromTranslation(x, y, z));
}

export function fromTranslation(x: number, y: number, z: number): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

export function scale(m: Mat4, sx: number, sy: number, sz: number): Mat4 {
  return multiply(m, [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1]);
}

function rotateBy(m: Mat4, axis: 0 | 1 | 2, rad: number): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  let r: Mat4;
  if (axis === 0) {
    r = [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  } else if (axis === 1) {
    r = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  } else {
    r = [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  }
  return multiply(m, r);
}

export function rotateX(mOrRad: Mat4 | number, maybeRad?: number): Mat4 {
  if (typeof mOrRad === "number") return rotateBy(identity(), 0, mOrRad);
  return rotateBy(mOrRad, 0, maybeRad ?? 0);
}

export function rotateY(mOrRad: Mat4 | number, maybeRad?: number): Mat4 {
  if (typeof mOrRad === "number") return rotateBy(identity(), 1, mOrRad);
  return rotateBy(mOrRad, 1, maybeRad ?? 0);
}

export function rotateZ(mOrRad: Mat4 | number, maybeRad?: number): Mat4 {
  if (typeof mOrRad === "number") return rotateBy(identity(), 2, mOrRad);
  return rotateBy(mOrRad, 2, maybeRad ?? 0);
}

export function getTranslation(m: Mat4): Vec3 {
  return { x: cell(m, 0, 3), y: cell(m, 1, 3), z: cell(m, 2, 3) };
}

