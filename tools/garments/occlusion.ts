import type { BodyField } from "./sdf";
import type { Vec3 } from "./vec";

/*
 * Ambient occlusion baked into the garment's vertex colours, so its folds, its underarms, the
 * inside of the hood and the pocket read at any lighting, as they do on real fabric. Two terms:
 *
 * - Hemisphere visibility: from each vertex, rays over the hemisphere its normal faces, marched
 *   out to 10 cm, blocked by the body (its distance field) or by the garment itself (any vertex
 *   within a centimetre of a step).
 * - Fold depth: how far a vertex sits below the surface smoothed over several centimetres, which
 *   picks out the valleys of the drape that rays at this resolution miss.
 */

const RAYS = 16;
const STEPS = [0.01, 0.02, 0.04, 0.07, 0.1];
const HIT_RADIUS = 0.011;
const CELL = 0.012;

/** Evenly spread directions on the unit hemisphere around +Z (a Fibonacci spiral). */
function hemisphere(count: number): Vec3[] {
  const out: Vec3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i += 1) {
    const z = 1 - (i + 0.5) / count;
    const r = Math.sqrt(1 - z * z);
    out.push([Math.cos(golden * i) * r, Math.sin(golden * i) * r, z]);
  }
  return out;
}

/** An orthonormal frame whose third axis is n. */
function frame(n: Vec3): [Vec3, Vec3] {
  const helper: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const t: Vec3 = [helper[1] * n[2] - helper[2] * n[1], helper[2] * n[0] - helper[0] * n[2], helper[0] * n[1] - helper[1] * n[0]];
  const lt = Math.hypot(...t) || 1;
  const u: Vec3 = [t[0] / lt, t[1] / lt, t[2] / lt];
  const b: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return [u, b];
}

export function bakeOcclusion(positions: Float64Array, normals: Float32Array, neighbours: number[][], field: BodyField): Float32Array {
  const count = positions.length / 3;
  const at = (v: number): Vec3 => [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];

  // A hash of the garment's vertices for "is there fabric here".
  const cells = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)},${Math.floor(z / CELL)}`;
  for (let v = 0; v < count; v += 1) {
    const k = key(positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!);
    const list = cells.get(k);
    if (list) list.push(v);
    else cells.set(k, [v]);
  }
  const fabricNear = (p: Vec3, self: number, near: Set<number>) => {
    const ix = Math.floor(p[0] / CELL);
    const iy = Math.floor(p[1] / CELL);
    const iz = Math.floor(p[2] / CELL);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          for (const other of cells.get(`${ix + dx},${iy + dy},${iz + dz}`) ?? []) {
            if (other === self || near.has(other)) continue;
            const q = at(other);
            if ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2 < HIT_RADIUS * HIT_RADIUS) return true;
          }
        }
      }
    }
    return false;
  };

  const directions = hemisphere(RAYS);
  const visibility = new Float32Array(count);
  for (let v = 0; v < count; v += 1) {
    const p = at(v);
    const n: Vec3 = [normals[v * 3]!, normals[v * 3 + 1]!, normals[v * 3 + 2]!];
    // The garment is double-sided; occlusion is judged on the side facing away from the body.
    const away = field.sample(p).normal;
    const side = n[0] * away[0] + n[1] * away[1] + n[2] * away[2] >= 0 ? 1 : -1;
    const normal: Vec3 = [n[0] * side, n[1] * side, n[2] * side];
    const [u, b] = frame(normal);
    // The vertex's own neighbourhood never shadows it.
    const near = new Set<number>(neighbours[v]);
    for (const u1 of neighbours[v]!) for (const u2 of neighbours[u1]!) near.add(u2);
    let open = 0;
    for (const d of directions) {
      const dir: Vec3 = [u[0] * d[0] + b[0] * d[1] + normal[0] * d[2], u[1] * d[0] + b[1] * d[1] + normal[1] * d[2], u[2] * d[0] + b[2] * d[1] + normal[2] * d[2]];
      let blocked = false;
      for (const step of STEPS) {
        const q: Vec3 = [p[0] + dir[0] * step, p[1] + dir[1] * step, p[2] + dir[2] * step];
        if (field.distance(q) < 0 || fabricNear(q, v, near)) {
          blocked = true;
          break;
        }
      }
      // Rays toward the zenith count more, as sky light does.
      if (!blocked) open += 0.5 + 0.5 * d[2];
    }
    visibility[v] = open / directions.reduce((sum, d) => sum + 0.5 + 0.5 * d[2], 0);
  }

  // Fold depth against a surface smoothed over a few centimetres.
  let smooth = Float64Array.from(positions);
  for (let pass = 0; pass < 10; pass += 1) {
    const next = new Float64Array(smooth.length);
    for (let v = 0; v < count; v += 1) {
      const around = neighbours[v]!;
      for (let k = 0; k < 3; k += 1) {
        let mean = 0;
        for (const u of around) mean += smooth[u * 3 + k]!;
        next[v * 3 + k] = around.length ? 0.5 * smooth[v * 3 + k]! + (0.5 * mean) / around.length : smooth[v * 3 + k]!;
      }
    }
    smooth = next;
  }

  let occlusion = new Float32Array(count);
  for (let v = 0; v < count; v += 1) {
    const p = at(v);
    const away = field.sample(p).normal;
    // Depth along the outward direction: negative in a valley of the drape.
    const depth = (p[0] - smooth[v * 3]!) * away[0] + (p[1] - smooth[v * 3 + 1]!) * away[1] + (p[2] - smooth[v * 3 + 2]!) * away[2];
    const fold = Math.min(1, Math.max(0.62, 1 + depth * 22));
    occlusion[v] = Math.min(1, Math.max(0.28, 0.3 + 0.7 * visibility[v]!)) * fold;
  }
  // Two passes of smoothing, so the shading follows the cloth rather than the mesh.
  for (let pass = 0; pass < 2; pass += 1) {
    const next = new Float32Array(count);
    for (let v = 0; v < count; v += 1) {
      const around = neighbours[v]!;
      let mean = 0;
      for (const u of around) mean += occlusion[u]!;
      next[v] = around.length ? 0.5 * occlusion[v]! + (0.5 * mean) / around.length : occlusion[v]!;
    }
    occlusion = next;
  }
  return occlusion;
}
