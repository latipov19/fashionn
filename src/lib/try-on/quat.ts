/*
 * Minimal quaternion and vector maths for the try-on's pose solver. Pure, so the solver is tested
 * without a browser; the renderer copies the results into three.js. Quaternions are [x, y, z, w].
 */

export type V3 = [number, number, number];
export type Q = [number, number, number, number];

export const IDENTITY: Q = [0, 0, 0, 1];

export const v3 = {
  add: (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  length: (a: V3): number => Math.hypot(a[0], a[1], a[2]),
  normalize: (a: V3): V3 => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
  },
  lerp: (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

export function multiply(a: Q, b: Q): Q {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [ax * bw + aw * bx + ay * bz - az * by, ay * bw + aw * by + az * bx - ax * bz, az * bw + aw * bz + ax * by - ay * bx, aw * bw - ax * bx - ay * by - az * bz];
}

export const conjugate = ([x, y, z, w]: Q): Q => [-x, -y, -z, w];

export function normalizeQ(q: Q): Q {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function rotate(q: Q, v: V3): V3 {
  const [x, y, z, w] = q;
  // v + 2w(q×v) + 2q×(q×v)
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

/** The shortest rotation taking unit vector a onto unit vector b. */
export function fromUnitVectors(a: V3, b: V3): Q {
  const r = v3.dot(a, b) + 1;
  if (r < 1e-6) {
    // Opposite: any axis perpendicular to a.
    const axis = Math.abs(a[0]) > Math.abs(a[2]) ? v3.normalize([-a[1], a[0], 0]) : v3.normalize([0, -a[2], a[1]]);
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = v3.cross(a, b);
  return normalizeQ([c[0], c[1], c[2], r]);
}

/** The rotation whose columns are the given orthonormal axes (right = +X, up = +Y, forward = +Z). */
export function fromBasis(right: V3, up: V3, forward: V3): Q {
  const m11 = right[0];
  const m12 = up[0];
  const m13 = forward[0];
  const m21 = right[1];
  const m22 = up[1];
  const m23 = forward[1];
  const m31 = right[2];
  const m32 = up[2];
  const m33 = forward[2];
  const trace = m11 + m22 + m33;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return normalizeQ([(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s]);
  }
  if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    return normalizeQ([0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s]);
  }
  if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    return normalizeQ([(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s]);
  }
  const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
  return normalizeQ([(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s]);
}

export function slerp(a: Q, b: Q, t: number): Q {
  let [bx, by, bz, bw] = b;
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (cos > 0.9995) return normalizeQ([a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t]);
  const angle = Math.acos(cos);
  const sa = Math.sin((1 - t) * angle) / Math.sin(angle);
  const sb = Math.sin(t * angle) / Math.sin(angle);
  return [a[0] * sa + bx * sb, a[1] * sa + by * sb, a[2] * sa + bz * sb, a[3] * sa + bw * sb];
}

/** The angle between two rotations, radians. */
export function angleBetween(a: Q, b: Q): number {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, dot));
}
