import type { Vec3 } from "./vec3";
import { multiply as multiplyMat4, type Mat4 } from "./mat4";

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

const DEG_TO_RAD = Math.PI / 180;

export function quatIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function fromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const len = Math.hypot(axis.x, axis.y, axis.z);
  if (len === 0) return quatIdentity();
  const half = angleRad / 2;
  const s = Math.sin(half) / len;
  return { x: axis.x * s, y: axis.y * s, z: axis.z * s, w: Math.cos(half) };
}

export function fromYawPitch(yawDeg: number, pitchDeg: number): Quat {
  const yaw = fromAxisAngle({ x: 0, y: 1, z: 0 }, -yawDeg * DEG_TO_RAD);
  const pitch = fromAxisAngle({ x: 1, y: 0, z: 0 }, pitchDeg * DEG_TO_RAD);
  return multiply(yaw, pitch);
}

export function multiply(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  return multiply(a, b);
}

export function conjugate(q: Quat): Quat {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

export function length(q: Quat): number {
  return Math.hypot(q.x, q.y, q.z, q.w);
}

export function normalize(q: Quat): Quat {
  const len = length(q);
  if (len === 0) return quatIdentity();
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

export function slerp(a: Quat, b: Quat, t: number): Quat {
  let qa = normalize(a);
  let qb = normalize(b);
  let dot = qa.x * qb.x + qa.y * qb.y + qa.z * qb.z + qa.w * qb.w;
  if (dot < 0) {
    qb = { x: -qb.x, y: -qb.y, z: -qb.z, w: -qb.w };
    dot = -dot;
  }
  if (dot > 0.9995) {
    return normalize({
      x: qa.x + (qb.x - qa.x) * t,
      y: qa.y + (qb.y - qa.y) * t,
      z: qa.z + (qb.z - qa.z) * t,
      w: qa.w + (qb.w - qa.w) * t,
    });
  }
  const theta0 = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sinTheta0 = Math.sin(theta0);
  const s0 = Math.sin((1 - t) * theta0) / sinTheta0;
  const s1 = Math.sin(t * theta0) / sinTheta0;
  return normalize({
    x: qa.x * s0 + qb.x * s1,
    y: qa.y * s0 + qb.y * s1,
    z: qa.z * s0 + qb.z * s1,
    w: qa.w * s0 + qb.w * s1,
  });
}

export function toMat4(qIn: Quat): Mat4 {
  const q = normalize(qIn);
  const x2 = q.x + q.x;
  const y2 = q.y + q.y;
  const z2 = q.z + q.z;
  const xx = q.x * x2;
  const xy = q.x * y2;
  const xz = q.x * z2;
  const yy = q.y * y2;
  const yz = q.y * z2;
  const zz = q.z * z2;
  const wx = q.w * x2;
  const wy = q.w * y2;
  const wz = q.w * z2;
  return [
    1 - (yy + zz), xy + wz, xz - wy, 0,
    xy - wz, 1 - (xx + zz), yz + wx, 0,
    xz + wy, yz - wx, 1 - (xx + yy), 0,
    0, 0, 0, 1,
  ];
}

export function rotateVec3(q: Quat, v: Vec3): Vec3 {
  const m = toMat4(q);
  return {
    x: m[0]! * v.x + m[4]! * v.y + m[8]! * v.z,
    y: m[1]! * v.x + m[5]! * v.y + m[9]! * v.z,
    z: m[2]! * v.x + m[6]! * v.y + m[10]! * v.z,
  };
}

export function combineMat4(a: Quat, b: Quat): Mat4 {
  return multiplyMat4(toMat4(a), toMat4(b));
}

