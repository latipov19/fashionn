import type { Mannequin } from "./mannequin";
import { ellipsoidDistance, insideTorso, torsoMesh, tubeDistance } from "./mannequin";
import type { Vec3 } from "./vec";

/*
 * The mannequin's signed distance field: negative inside the body, the distance to its surface
 * outside. The torso's comes from a 1 cm grid of exact distances to its triangles (signed by an
 * analytic inside test), which is right on the shoulders and the hem caps where slicing the loft
 * horizontally would not be; tubes and the head are analytic. The body is their union.
 */

export type BodyField = {
  distance: (p: Vec3) => number;
  /** Distance and outward unit gradient, by central differences. */
  sample: (p: Vec3) => { distance: number; normal: Vec3 };
  /** Takes the head out of the field (or back in): a worn-up hood is folded down without it. */
  setHead: (enabled: boolean) => void;
};

const CELL = 0.01;
const BAND = 0.05;

function pointTriangleDistanceSq(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  // Ericson, Real-Time Collision Detection, 5.1.5.
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const ap: Vec3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const dot = (u: Vec3, v: Vec3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  const closest = (q: Vec3) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  if (d1 <= 0 && d2 <= 0) return closest(a);
  const bp: Vec3 = [p[0] - b[0], p[1] - b[1], p[2] - b[2]];
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return closest(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return closest([a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]]);
  }
  const cp: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return closest(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return closest([a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]]);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return closest([b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])]);
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return closest([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]);
}

export function buildBodyField(body: Mannequin): BodyField {
  const { positions, indices } = torsoMesh(body);
  let min: Vec3 = [Infinity, Infinity, Infinity];
  let max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k]!, positions[i + k]!);
      max[k] = Math.max(max[k]!, positions[i + k]!);
    }
  }
  min = min.map((value) => value - BAND - CELL) as Vec3;
  max = max.map((value) => value + BAND + CELL) as Vec3;
  const nx = Math.ceil((max[0] - min[0]) / CELL) + 1;
  const ny = Math.ceil((max[1] - min[1]) / CELL) + 1;
  const nz = Math.ceil((max[2] - min[2]) / CELL) + 1;
  const unsignedSq = new Float64Array(nx * ny * nz).fill(BAND * BAND);
  const cell = (i: number, j: number, k: number) => (k * ny + j) * nx + i;

  for (let t = 0; t < indices.length; t += 3) {
    const a: Vec3 = [positions[indices[t]! * 3]!, positions[indices[t]! * 3 + 1]!, positions[indices[t]! * 3 + 2]!];
    const b: Vec3 = [positions[indices[t + 1]! * 3]!, positions[indices[t + 1]! * 3 + 1]!, positions[indices[t + 1]! * 3 + 2]!];
    const c: Vec3 = [positions[indices[t + 2]! * 3]!, positions[indices[t + 2]! * 3 + 1]!, positions[indices[t + 2]! * 3 + 2]!];
    const lo = [0, 1, 2].map((k) => Math.max(0, Math.floor((Math.min(a[k]!, b[k]!, c[k]!) - BAND - min[k]!) / CELL)));
    const hi = [0, 1, 2].map((k, index) => Math.min([nx, ny, nz][index]! - 1, Math.ceil((Math.max(a[k]!, b[k]!, c[k]!) + BAND - min[k]!) / CELL)));
    for (let k = lo[2]!; k <= hi[2]!; k += 1) {
      for (let j = lo[1]!; j <= hi[1]!; j += 1) {
        for (let i = lo[0]!; i <= hi[0]!; i += 1) {
          const index = cell(i, j, k);
          const d = pointTriangleDistanceSq([min[0] + i * CELL, min[1] + j * CELL, min[2] + k * CELL], a, b, c);
          if (d < unsignedSq[index]!) unsignedSq[index] = d;
        }
      }
    }
  }
  const grid = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k += 1) {
    for (let j = 0; j < ny; j += 1) {
      for (let i = 0; i < nx; i += 1) {
        const index = cell(i, j, k);
        const d = Math.sqrt(unsignedSq[index]!);
        grid[index] = insideTorso(body.sections, [min[0] + i * CELL, min[1] + j * CELL, min[2] + k * CELL]) ? -d : d;
      }
    }
  }

  const torso = (p: Vec3): number => {
    const fx = (p[0] - min[0]) / CELL;
    const fy = (p[1] - min[1]) / CELL;
    const fz = (p[2] - min[2]) / CELL;
    if (fx < 0 || fy < 0 || fz < 0 || fx >= nx - 1 || fy >= ny - 1 || fz >= nz - 1) return BAND;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const k = Math.floor(fz);
    const u = fx - i;
    const v = fy - j;
    const w = fz - k;
    const at = (di: number, dj: number, dk: number) => grid[cell(i + di, j + dj, k + dk)]!;
    const x00 = at(0, 0, 0) * (1 - u) + at(1, 0, 0) * u;
    const x10 = at(0, 1, 0) * (1 - u) + at(1, 1, 0) * u;
    const x01 = at(0, 0, 1) * (1 - u) + at(1, 0, 1) * u;
    const x11 = at(0, 1, 1) * (1 - u) + at(1, 1, 1) * u;
    return (x00 * (1 - v) + x10 * v) * (1 - w) + (x01 * (1 - v) + x11 * v) * w;
  };

  let head = true;
  const distance = (p: Vec3): number => {
    let d = torso(p);
    for (const tube of body.tubes) d = Math.min(d, tubeDistance(tube, p));
    return head ? Math.min(d, ellipsoidDistance(body.head, p)) : d;
  };

  const EPS = 0.002;
  const sample = (p: Vec3) => {
    const d = distance(p);
    const gx = distance([p[0] + EPS, p[1], p[2]]) - distance([p[0] - EPS, p[1], p[2]]);
    const gy = distance([p[0], p[1] + EPS, p[2]]) - distance([p[0], p[1] - EPS, p[2]]);
    const gz = distance([p[0], p[1], p[2] + EPS]) - distance([p[0], p[1], p[2] - EPS]);
    const length = Math.hypot(gx, gy, gz) || 1;
    return { distance: d, normal: [gx / length, gy / length, gz / length] as Vec3 };
  };

  return {
    distance,
    sample,
    setHead: (enabled) => {
      head = enabled;
    },
  };
}
