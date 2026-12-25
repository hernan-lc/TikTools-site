export interface Vec3 { x: number; y: number; z: number }
export interface Quat extends Vec3 { w: number }

export interface Affine {
  xx: number; xy: number; xz: number; x: number;
  yx: number; yy: number; yz: number; y: number;
  zx: number; zy: number; zz: number; z: number;
}

export const TAU = Math.PI * 2;
export const vec = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => vec(a.x + b.x, a.y + b.y, a.z + b.z);
export const subtract = (a: Vec3, b: Vec3): Vec3 => vec(a.x - b.x, a.y - b.y, a.z - b.z);
export const times = (a: Vec3, s: number): Vec3 => vec(a.x * s, a.y * s, a.z * s);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 => vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const normalize = (a: Vec3): Vec3 => times(a, 1 / (Math.hypot(a.x, a.y, a.z) || 1));

export const clamp = (value: number, low = 0, high = 1): number => Math.min(high, Math.max(low, value));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const mixVec = (a: Vec3, b: Vec3, t: number): Vec3 => vec(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t));
export const smooth = (from: number, to: number, value: number): number => {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};
export const damp = (value: number, target: number, rate: number, dt: number): number =>
  mix(target, value, Math.exp(-rate * dt));

export const identity: Quat = { x: 0, y: 0, z: 0, w: 1 };

export function turn(axis: Vec3, angle: number): Quat {
  const a = normalize(axis);
  const s = Math.sin(angle / 2);
  return { x: a.x * s, y: a.y * s, z: a.z * s, w: Math.cos(angle / 2) };
}

export const chain = (a: Quat, b: Quat): Quat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});

export function euler(x: number, y: number, z: number): Quat {
  return chain(chain(turn(vec(0, 1, 0), y), turn(vec(1, 0, 0), x)), turn(vec(0, 0, 1), z));
}

export function slerp(a: Quat, b: Quat, t: number): Quat {
  const d = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const s = d < 0 ? -1 : 1;
  const angle = Math.acos(Math.min(1, Math.abs(d)));
  const k = Math.sin(angle);
  const u = k < 1e-4 ? 1 - t : Math.sin((1 - t) * angle) / k;
  const v = (k < 1e-4 ? t : Math.sin(t * angle) / k) * s;
  return { x: a.x * u + b.x * v, y: a.y * u + b.y * v, z: a.z * u + b.z * v, w: a.w * u + b.w * v };
}

export function rotate(q: Quat, v: Vec3): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return vec(
    v.x + q.w * tx + q.y * tz - q.z * ty,
    v.y + q.w * ty + q.z * tx - q.x * tz,
    v.z + q.w * tz + q.x * ty - q.y * tx,
  );
}

export function pose(position: Vec3, q: Quat = identity, scale: number | Vec3 = 1): Affine {
  const s = typeof scale === 'number' ? vec(scale, scale, scale) : scale;
  const { x, y, z, w } = q;
  return {
    xx: (1 - 2 * (y * y + z * z)) * s.x, xy: 2 * (x * y - z * w) * s.y, xz: 2 * (x * z + y * w) * s.z, x: position.x,
    yx: 2 * (x * y + z * w) * s.x, yy: (1 - 2 * (x * x + z * z)) * s.y, yz: 2 * (y * z - x * w) * s.z, y: position.y,
    zx: 2 * (x * z - y * w) * s.x, zy: 2 * (y * z + x * w) * s.y, zz: (1 - 2 * (x * x + y * y)) * s.z, z: position.z,
  };
}

export const still: Affine = pose(vec());

export const place = (a: Affine, b: Affine): Affine => ({
  xx: a.xx * b.xx + a.xy * b.yx + a.xz * b.zx, xy: a.xx * b.xy + a.xy * b.yy + a.xz * b.zy,
  xz: a.xx * b.xz + a.xy * b.yz + a.xz * b.zz, x: a.xx * b.x + a.xy * b.y + a.xz * b.z + a.x,
  yx: a.yx * b.xx + a.yy * b.yx + a.yz * b.zx, yy: a.yx * b.xy + a.yy * b.yy + a.yz * b.zy,
  yz: a.yx * b.xz + a.yy * b.yz + a.yz * b.zz, y: a.yx * b.x + a.yy * b.y + a.yz * b.z + a.y,
  zx: a.zx * b.xx + a.zy * b.yx + a.zz * b.zx, zy: a.zx * b.xy + a.zy * b.yy + a.zz * b.zy,
  zz: a.zx * b.xz + a.zy * b.yz + a.zz * b.zz, z: a.zx * b.x + a.zy * b.y + a.zz * b.z + a.z,
});

export const transform = (m: Affine, v: Vec3): Vec3 => vec(
  m.xx * v.x + m.xy * v.y + m.xz * v.z + m.x,
  m.yx * v.x + m.yy * v.y + m.yz * v.z + m.y,
  m.zx * v.x + m.zy * v.y + m.zz * v.z + m.z,
);

export function hinge(pivot: Vec3, q: Quat, scale: number | Vec3 = 1): Affine {
  const m = pose(vec(), q, scale);
  const moved = transform(m, pivot);
  return { ...m, x: pivot.x - moved.x, y: pivot.y - moved.y, z: pivot.z - moved.z };
}

export type Matrix = Float32Array<ArrayBuffer>;

export function view(eye: Vec3, target: Vec3, up: Vec3 = vec(0, 1, 0)): Matrix {
  const f = normalize(subtract(eye, target));
  const s = normalize(cross(up, f));
  const u = cross(f, s);
  return new Float32Array([
    s.x, u.x, f.x, 0, s.y, u.y, f.y, 0, s.z, u.z, f.z, 0, -dot(s, eye), -dot(u, eye), -dot(f, eye), 1,
  ]);
}

export function perspective(fov: number, aspect: number, near: number, far: number, shift = { x: 0, y: 0 }): Matrix {
  const f = 1 / Math.tan(fov / 2);
  return new Float32Array([
    f / aspect, 0, 0, 0, 0, f, 0, 0,
    -shift.x * 2, -shift.y * 2, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0,
  ]);
}

export interface Camera {
  eye: Vec3;
  target: Vec3;
  fov: number;
  near: number;
  far: number;
  shift?: { x: number; y: number };
}

export const through = (camera: Camera, aspect: number): Matrix =>
  product(perspective(camera.fov, aspect, camera.near, camera.far, camera.shift), view(camera.eye, camera.target));

export function orthographic(radius: number, near: number, far: number): Matrix {
  return new Float32Array([
    1 / radius, 0, 0, 0, 0, 1 / radius, 0, 0, 0, 0, 2 / (near - far), 0, 0, 0, (far + near) / (near - far), 1,
  ]);
}

export function product(a: Matrix, b: Matrix): Matrix {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + r]! * b[c * 4 + k]!;
      out[c * 4 + r] = sum;
    }
  }
  return out;
}

/**
 * Whether a posed box lies wholly beyond one side of the view. Never true for
 * a box that could show, so skipping it leaves every pixel as it was.
 */
export function outside(m: Matrix, at: Affine, min: Vec3, size: Vec3): boolean {
  const hx = size.x / 2;
  const hy = size.y / 2;
  const hz = size.z / 2;
  const cx = min.x + hx;
  const cy = min.y + hy;
  const cz = min.z + hz;
  const x = at.xx * cx + at.xy * cy + at.xz * cz + at.x;
  const y = at.yx * cx + at.yy * cy + at.yz * cz + at.y;
  const z = at.zx * cx + at.zy * cy + at.zz * cz + at.z;
  for (let axis = 0; axis < 3; axis++) {
    for (let side = -1; side <= 1; side += 2) {
      const a = m[3]! + side * m[axis]!;
      const b = m[7]! + side * m[axis + 4]!;
      const c = m[11]! + side * m[axis + 8]!;
      const d = m[15]! + side * m[axis + 12]!;
      const reach = Math.abs(a * at.xx + b * at.yx + c * at.zx) * hx
        + Math.abs(a * at.xy + b * at.yy + c * at.zy) * hy
        + Math.abs(a * at.xz + b * at.yz + c * at.zz) * hz;
      if (a * x + b * y + c * z + d < -reach * 1.001 - 1e-3) return true;
    }
  }
  return false;
}

export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
