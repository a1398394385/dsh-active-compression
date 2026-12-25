export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec4 {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function vec2(x = 0, y = 0): Vec2 {
  return { x, y };
}

export function vec2Add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function vec2Sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function vec2Scale(a: Vec2, s: number): Vec2 {
  return { x: a.x * s, y: a.y * s };
}

export function vec2Dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function vec2Length(a: Vec2): number {
  return Math.hypot(a.x, a.y);
}

export function vec2Normalize(a: Vec2): Vec2 {
  const len = vec2Length(a);
  if (len === 0) return vec2(0, 0);
  return { x: a.x / len, y: a.y / len };
}

export function vec2Lerp(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vec3Scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vec3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vec3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vec3Length(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function vec3Normalize(a: Vec3): Vec3 {
  const len = vec3Length(a);
  if (len === 0) return vec3(0, 0, 0);
  return { x: a.x / len, y: a.y / len, z: a.z / len };
}

export function vec3Lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

export function vec3Distance(a: Vec3, b: Vec3): number {
  return vec3Length(vec3Sub(a, b));
}

export function vec4(x = 0, y = 0, z = 0, w = 0): Vec4 {
  return { x, y, z, w };
}

export function vec4Add(a: Vec4, b: Vec4): Vec4 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z, w: a.w + b.w };
}

export function vec4Sub(a: Vec4, b: Vec4): Vec4 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z, w: a.w - b.w };
}

export function vec4Scale(a: Vec4, s: number): Vec4 {
  return { x: a.x * s, y: a.y * s, z: a.z * s, w: a.w * s };
}

export function vec4Dot(a: Vec4, b: Vec4): number {
  return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
}

export function vec4Length(a: Vec4): number {
  return Math.hypot(a.x, a.y, a.z, a.w);
}

export function vec4Normalize(a: Vec4): Vec4 {
  const len = vec4Length(a);
  if (len === 0) return vec4(0, 0, 0, 0);
  return { x: a.x / len, y: a.y / len, z: a.z / len, w: a.w / len };
}

export function vec4Lerp(a: Vec4, b: Vec4, t: number): Vec4 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    w: a.w + (b.w - a.w) * t,
  };
}

export function dirFromYawPitch(yawDeg: number, pitchDeg: number): Vec3 {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const horizontal = Math.cos(pitch);
  return {
    x: -Math.sin(yaw) * horizontal,
    y: -Math.sin(pitch),
    z: Math.cos(yaw) * horizontal,
  };
}

export function yawPitchFromDir(dir: Vec3): { yaw: number; pitch: number } {
  const len = vec3Length(dir);
  if (len === 0) return { yaw: 0, pitch: 0 };
  const y = dir.y / len;
  const pitch = (Math.asin(Math.max(-1, Math.min(1, -y))) * 180) / Math.PI;
  let yaw = (Math.atan2(-dir.x, dir.z) * 180) / Math.PI;
  if (yaw < 0) yaw += 360;
  if (yaw >= 360) yaw -= 360;
  return { yaw, pitch };
}
