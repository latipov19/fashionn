import type { BodyField } from "./sdf";
import type { Vec3 } from "./vec";

/*
 * Cloth simulation with XPBD in small steps (Macklin et al., "Small Steps in Physics Simulation",
 * 2019): many substeps, one constraint pass each, Lagrange multipliers reset every substep. Edge
 * constraints keep the pattern's lengths, cross-edge constraints resist bending toward the flat
 * pattern, sewing constraints pull seam pairs together, attachments tack a patch to its host,
 * and every particle is kept outside the body's distance field with Coulomb friction.
 *
 * Sewing runs first without gravity and with its stiffness ramped up, as a sewing machine closes a
 * seam stitch by stitch rather than all at once. When the seams have closed, their vertex pairs
 * are welded into single vertices and the garment drapes under gravity with self-collision.
 */

export type FabricParams = { stretchCompliance: number; bendCompliance: number; gsm: number; thickness: number; damping: number; friction: number };

export type ClothInput = {
  positions: Float64Array;
  /** Triangles, wound outward. */
  triangles: [number, number, number][];
  /** Pattern coordinates (cm) and piece index of every vertex. */
  uv: Float64Array;
  piece: Int32Array;
  fabrics: FabricParams[];
  seams: [number, number][];
  attachments: { vertex: number; triangle: [number, number, number]; weights: [number, number, number] }[];
  field: BodyField;
};

export type ClothResult = {
  positions: Float64Array;
  triangles: [number, number, number][];
  /** For each result triangle, the index of the input triangle it came from. */
  triangleSource: Int32Array;
  /** For each welded vertex, the original vertices it came from. */
  sources: number[][];
  /** Welded index of each original vertex. */
  remap: Int32Array;
  stats: {
    sewFrames: number;
    drapeFrames: number;
    maxSeamGapBeforeWeld: number;
    finalSpeed: number;
    milliseconds: number;
  };
};

type Distance = { i: Int32Array; j: Int32Array; rest: Float64Array; compliance: Float64Array; count: number };

function distanceSet(capacity: number): Distance {
  return { i: new Int32Array(capacity), j: new Int32Array(capacity), rest: new Float64Array(capacity), compliance: new Float64Array(capacity), count: 0 };
}

function push(set: Distance, i: number, j: number, rest: number, compliance: number) {
  if (set.count === set.i.length) {
    const grow = (array: Int32Array | Float64Array) => {
      const next = new (array.constructor as typeof Float64Array)(array.length * 2);
      next.set(array);
      return next;
    };
    set.i = grow(set.i) as unknown as Int32Array;
    set.j = grow(set.j) as unknown as Int32Array;
    set.rest = grow(set.rest);
    set.compliance = grow(set.compliance);
  }
  set.i[set.count] = i;
  set.j[set.count] = j;
  set.rest[set.count] = rest;
  set.compliance[set.count] = compliance;
  set.count += 1;
}

function solveDistances(set: Distance, x: Float64Array, w: Float64Array, dt2: number, scaleCompliance = 1) {
  for (let c = 0; c < set.count; c += 1) {
    const a = set.i[c]!;
    const b = set.j[c]!;
    const wa = w[a]!;
    const wb = w[b]!;
    const wsum = wa + wb;
    if (wsum === 0) continue;
    const dx = x[a * 3]! - x[b * 3]!;
    const dy = x[a * 3 + 1]! - x[b * 3 + 1]!;
    const dz = x[a * 3 + 2]! - x[b * 3 + 2]!;
    const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (length < 1e-9) continue;
    const C = length - set.rest[c]!;
    const alpha = (set.compliance[c]! * scaleCompliance) / dt2;
    const lambda = -C / (wsum + alpha);
    const sx = (dx / length) * lambda;
    const sy = (dy / length) * lambda;
    const sz = (dz / length) * lambda;
    x[a * 3] = x[a * 3]! + wa * sx;
    x[a * 3 + 1] = x[a * 3 + 1]! + wa * sy;
    x[a * 3 + 2] = x[a * 3 + 2]! + wa * sz;
    x[b * 3] = x[b * 3]! - wb * sx;
    x[b * 3 + 1] = x[b * 3 + 1]! - wb * sy;
    x[b * 3 + 2] = x[b * 3 + 2]! - wb * sz;
  }
}

const edgeKey = (a: number, b: number) => (a < b ? a * 1_000_000 + b : b * 1_000_000 + a);

/** Edge and bending constraints of a triangle mesh. Bending rests at the flat pattern within a piece, at the current shape across a seam. */
function meshConstraints(triangles: readonly [number, number, number][], restLength: (a: number, b: number) => number, bendRest: (a: number, b: number, sameSurface: boolean) => number, sameSurface: (a: number, b: number) => boolean, stretchCompliance: (a: number, b: number) => number, bendCompliance: (a: number, b: number) => number) {
  const stretch = distanceSet(triangles.length * 2);
  const bend = distanceSet(triangles.length * 2);
  const opposite = new Map<number, number>();
  const seen = new Set<number>();
  for (const [a, b, c] of triangles) {
    for (const [p, q, r] of [
      [a, b, c],
      [b, c, a],
      [c, a, b],
    ] as const) {
      const key = edgeKey(p, q);
      if (!seen.has(key)) {
        seen.add(key);
        push(stretch, p, q, restLength(p, q), stretchCompliance(p, q));
      }
      const other = opposite.get(key);
      if (other === undefined) opposite.set(key, r);
      else if (other !== r) {
        const same = sameSurface(other, r);
        push(bend, other, r, bendRest(other, r, same), bendCompliance(other, r));
      }
    }
  }
  return { stretch, bend };
}

/** Spatial hash for particle self-collision (Müller's dense hash). */
class SpatialHash {
  private readonly size: number;
  private readonly start: Int32Array;
  private readonly entries: Int32Array;
  constructor(
    private readonly spacing: number,
    count: number,
  ) {
    this.size = 2 * count;
    this.start = new Int32Array(this.size + 1);
    this.entries = new Int32Array(count);
  }
  private hash(xi: number, yi: number, zi: number) {
    return Math.abs((xi * 92837111) ^ (yi * 689287499) ^ (zi * 283923481)) % this.size;
  }
  build(x: Float64Array, count: number) {
    this.start.fill(0);
    for (let p = 0; p < count; p += 1) this.start[this.hash(Math.floor(x[p * 3]! / this.spacing), Math.floor(x[p * 3 + 1]! / this.spacing), Math.floor(x[p * 3 + 2]! / this.spacing))]! += 1;
    let sum = 0;
    for (let h = 0; h < this.size; h += 1) {
      sum += this.start[h]!;
      this.start[h] = sum;
    }
    this.start[this.size] = sum;
    for (let p = 0; p < count; p += 1) {
      const h = this.hash(Math.floor(x[p * 3]! / this.spacing), Math.floor(x[p * 3 + 1]! / this.spacing), Math.floor(x[p * 3 + 2]! / this.spacing));
      this.start[h] = this.start[h]! - 1;
      this.entries[this.start[h]!] = p;
    }
  }
  query(x: number, y: number, z: number, visit: (other: number) => void) {
    const xi = Math.floor(x / this.spacing);
    const yi = Math.floor(y / this.spacing);
    const zi = Math.floor(z / this.spacing);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const h = this.hash(xi + dx, yi + dy, zi + dz);
          for (let e = this.start[h]!; e < this.start[h + 1]!; e += 1) visit(this.entries[e]!);
        }
      }
    }
  }
}

/**
 * Makes every connected surface wind one way: each triangle crosses every shared edge in the
 * opposite direction to its neighbour. The walk starts in the largest piece (the front, wound
 * outward by the placement), so pieces placed in their own orientation (a hood laid down on the
 * back) take the body's side as their outside, as the sewn fabric does.
 */
export function orientConsistently(triangles: [number, number, number][], piece: Int32Array, sources: number[][]): number {
  const byEdge = new Map<number, number[]>();
  const key = (a: number, b: number) => (a < b ? a * 1_000_000 + b : b * 1_000_000 + a);
  triangles.forEach(([a, b, c], t) => {
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const list = byEdge.get(key(p, q)) ?? [];
      list.push(t);
      byEdge.set(key(p, q), list);
    }
  });
  const pieceSizes = new Map<number, number>();
  for (const [a] of triangles) pieceSizes.set(piece[sources[a]![0]!]!, (pieceSizes.get(piece[sources[a]![0]!]!) ?? 0) + 1);
  const largest = [...pieceSizes].sort((x, y) => y[1] - x[1])[0]?.[0];
  const order = triangles.map((_, t) => t).sort((x, y) => Number(piece[sources[triangles[y]![0]]![0]!] === largest) - Number(piece[sources[triangles[x]![0]]![0]!] === largest));
  const visited = new Uint8Array(triangles.length);
  let flipped = 0;
  const has = (t: number, p: number, q: number) => {
    const [a, b, c] = triangles[t]!;
    return (a === p && b === q) || (b === p && c === q) || (c === p && a === q);
  };
  for (const seed of order) {
    if (visited[seed]) continue;
    visited[seed] = 1;
    const queue = [seed];
    while (queue.length) {
      const t = queue.pop()!;
      const [a, b, c] = triangles[t]!;
      for (const [p, q] of [
        [a, b],
        [b, c],
        [c, a],
      ] as const) {
        for (const other of byEdge.get(key(p, q)) ?? []) {
          if (other === t || visited[other]) continue;
          visited[other] = 1;
          // Consistent neighbours walk the shared edge the other way: q to p.
          if (has(other, p, q)) {
            const [x, y, z] = triangles[other]!;
            triangles[other] = [x, z, y];
            flipped += 1;
          }
          queue.push(other);
        }
      }
    }
  }
  return flipped;
}

const GRAVITY = -9.81;
const FRAME = 1 / 60;

export function simulateCloth(input: ClothInput, options: {
    substeps?: number;
    sewFrames?: number;
    drapeFrames?: number;
    selfCollision?: boolean;
    /** After welding, move some particles (a worn-up hood) under an extra acceleration, with the head out of the field, before draping. */
    fold?: { particles: (original: number) => boolean; frames: number; acceleration: Vec3 };
    log?: (line: string) => void;
  } = {}): ClothResult {
  const started = performance.now();
  const substeps = options.substeps ?? 10;
  const dt = FRAME / substeps;
  const dt2 = dt * dt;
  const n0 = input.positions.length / 3;
  const log = options.log ?? (() => undefined);

  // Mass from each vertex's share of its triangles' pattern area.
  const mass = new Float64Array(n0);
  for (const [a, b, c] of input.triangles) {
    const ax = input.uv[a * 2]!;
    const ay = input.uv[a * 2 + 1]!;
    const area = Math.abs((input.uv[b * 2]! - ax) * (input.uv[c * 2 + 1]! - ay) - (input.uv[c * 2]! - ax) * (input.uv[b * 2 + 1]! - ay)) / 2 / 1e4;
    const fabric = input.fabrics[input.piece[a]!]!;
    for (const v of [a, b, c]) mass[v] = mass[v]! + (area * fabric.gsm) / 1000 / 3;
  }

  let x = Float64Array.from(input.positions);
  let previous = Float64Array.from(x);
  let velocity = new Float64Array(x.length);
  let w = Float64Array.from(mass, (m) => (m > 0 ? 1 / m : 0));
  let count = n0;

  const uvDistance = (a: number, b: number) => Math.hypot(input.uv[a * 2]! - input.uv[b * 2]!, input.uv[a * 2 + 1]! - input.uv[b * 2 + 1]!) / 100;
  const fabricOf = (v: number) => input.fabrics[input.piece[v]!]!;

  let { stretch, bend } = meshConstraints(
    input.triangles,
    uvDistance,
    (a, b) => uvDistance(a, b),
    () => true,
    (a) => fabricOf(a).stretchCompliance,
    (a) => fabricOf(a).bendCompliance,
  );
  const sew = distanceSet(input.seams.length);
  for (const [a, b] of input.seams) push(sew, a, b, 0, 1);
  let attachments = input.attachments.map((attachment) => ({ ...attachment }));
  let triangles = input.triangles.map((triangle) => [...triangle] as [number, number, number]);

  /** Set during the fold: particles that no longer collide with the head. */
  let headFree: Uint8Array | null = null;
  const collide = (frictionScale: number) => {
    for (let p = 0; p < count; p += 1) {
      if (w[p] === 0) continue;
      const point: Vec3 = [x[p * 3]!, x[p * 3 + 1]!, x[p * 3 + 2]!];
      const fabric = fabricOfWelded(p);
      const radius = fabric.thickness / 2 + 0.003;
      // Particles freed from the head (a folded-down hood) are tested without it.
      if (headFree) input.field.setHead(!headFree[p]);
      const rough = input.field.distance(point);
      if (rough >= radius) continue;
      const { distance, normal } = input.field.sample(point);
      if (distance >= radius) continue;
      const push = radius - distance;
      x[p * 3] = point[0] + normal[0] * push;
      x[p * 3 + 1] = point[1] + normal[1] * push;
      x[p * 3 + 2] = point[2] + normal[2] * push;
      // Friction: cancel the sliding motion this substep, up to mu times the normal correction.
      const mu = fabric.friction * frictionScale;
      const tx = x[p * 3]! - previous[p * 3]!;
      const ty = x[p * 3 + 1]! - previous[p * 3 + 1]!;
      const tz = x[p * 3 + 2]! - previous[p * 3 + 2]!;
      const along = tx * normal[0] + ty * normal[1] + tz * normal[2];
      const sx = tx - along * normal[0];
      const sy = ty - along * normal[1];
      const sz = tz - along * normal[2];
      const slide = Math.hypot(sx, sy, sz);
      if (slide > 0) {
        const keep = slide < mu * push ? 0 : 1 - (mu * push) / slide;
        x[p * 3] = x[p * 3]! - sx * (1 - keep);
        x[p * 3 + 1] = x[p * 3 + 1]! - sy * (1 - keep);
        x[p * 3 + 2] = x[p * 3 + 2]! - sz * (1 - keep);
      }
    }
  };

  let welded: { sources: number[][]; remap: Int32Array } | null = null;
  const fabricOfWelded = (p: number) => (welded ? input.fabrics[input.piece[welded.sources[p]![0]!]!]! : fabricOf(p));

  const solveAttachments = () => {
    for (const { vertex, triangle, weights } of attachments) {
      const target: Vec3 = [0, 0, 0];
      for (let k = 0; k < 3; k += 1) {
        const v = triangle[k]!;
        target[0] += x[v * 3]! * weights[k]!;
        target[1] += x[v * 3 + 1]! * weights[k]!;
        target[2] += x[v * 3 + 2]! * weights[k]!;
      }
      // A stiff tack: the patch vertex goes most of the way, the host gives a little.
      const wv = w[vertex]!;
      const wh = weights.reduce((sum, weight, k) => sum + weight * weight * w[triangle[k]!]!, 0);
      const total = wv + wh;
      if (total === 0) continue;
      const dx = x[vertex * 3]! - target[0];
      const dy = x[vertex * 3 + 1]! - target[1];
      const dz = x[vertex * 3 + 2]! - target[2];
      x[vertex * 3] = x[vertex * 3]! - (dx * wv) / total;
      x[vertex * 3 + 1] = x[vertex * 3 + 1]! - (dy * wv) / total;
      x[vertex * 3 + 2] = x[vertex * 3 + 2]! - (dz * wv) / total;
      for (let k = 0; k < 3; k += 1) {
        const v = triangle[k]!;
        const share = (weights[k]! * w[v]!) / total;
        x[v * 3] = x[v * 3]! + dx * share;
        x[v * 3 + 1] = x[v * 3 + 1]! + dy * share;
        x[v * 3 + 2] = x[v * 3 + 2]! + dz * share;
      }
    }
  };

  const neighbours: Set<number>[] = [];
  const hash = new SpatialHash(0.012, n0);
  const selfRadius = 0.006;
  const selfCollide = () => {
    hash.build(x, count);
    for (let p = 0; p < count; p += 1) {
      if (w[p] === 0) continue;
      const near = neighbours[p]!;
      hash.query(x[p * 3]!, x[p * 3 + 1]!, x[p * 3 + 2]!, (q) => {
        if (q <= p || near.has(q)) return;
        const dx = x[p * 3]! - x[q * 3]!;
        const dy = x[p * 3 + 1]! - x[q * 3 + 1]!;
        const dz = x[p * 3 + 2]! - x[q * 3 + 2]!;
        const d2 = dx * dx + dy * dy + dz * dz;
        const limit = selfRadius * 2;
        if (d2 >= limit * limit || d2 < 1e-14) return;
        const d = Math.sqrt(d2);
        const wsum = w[p]! + w[q]!;
        if (wsum === 0) return;
        const correction = (limit - d) / d / wsum;
        x[p * 3] = x[p * 3]! + dx * correction * w[p]!;
        x[p * 3 + 1] = x[p * 3 + 1]! + dy * correction * w[p]!;
        x[p * 3 + 2] = x[p * 3 + 2]! + dz * correction * w[p]!;
        x[q * 3] = x[q * 3]! - dx * correction * w[q]!;
        x[q * 3 + 1] = x[q * 3 + 1]! - dy * correction * w[q]!;
        x[q * 3 + 2] = x[q * 3 + 2]! - dz * correction * w[q]!;
      });
    }
  };

  const substep = (gravity: number, damping: number, sewCompliance: number | null, self: boolean, push?: { mask: Uint8Array; acceleration: Vec3 }) => {
    const keep = Math.max(0, 1 - damping * dt);
    for (let p = 0; p < count; p += 1) {
      if (w[p] === 0) continue;
      const extra = push && push.mask[p] ? push.acceleration : null;
      velocity[p * 3] = (velocity[p * 3]! + (extra ? extra[0] * dt : 0)) * keep;
      velocity[p * 3 + 1] = (velocity[p * 3 + 1]! + gravity * dt + (extra ? extra[1] * dt : 0)) * keep;
      velocity[p * 3 + 2] = (velocity[p * 3 + 2]! + (extra ? extra[2] * dt : 0)) * keep;
      previous[p * 3] = x[p * 3]!;
      previous[p * 3 + 1] = x[p * 3 + 1]!;
      previous[p * 3 + 2] = x[p * 3 + 2]!;
      x[p * 3] = x[p * 3]! + velocity[p * 3]! * dt;
      x[p * 3 + 1] = x[p * 3 + 1]! + velocity[p * 3 + 1]! * dt;
      x[p * 3 + 2] = x[p * 3 + 2]! + velocity[p * 3 + 2]! * dt;
    }
    solveDistances(stretch, x, w, dt2);
    if (sewCompliance !== null) solveDistances(sew, x, w, dt2, sewCompliance);
    solveDistances(bend, x, w, dt2);
    solveAttachments();
    if (self) selfCollide();
    collide(1);
    for (let i = 0; i < count * 3; i += 1) velocity[i] = (x[i]! - previous[i]!) / dt;
  };

  const seamGap = () => {
    let worst = 0;
    for (let c = 0; c < sew.count; c += 1) {
      const a = sew.i[c]!;
      const b = sew.j[c]!;
      worst = Math.max(worst, Math.hypot(x[a * 3]! - x[b * 3]!, x[a * 3 + 1]! - x[b * 3 + 1]!, x[a * 3 + 2]! - x[b * 3 + 2]!));
    }
    return worst;
  };

  // 1. Sewing: no gravity, heavy damping, the seams' compliance falling from loose to tight.
  const sewFrames = options.sewFrames ?? 240;
  let frame = 0;
  let gap = seamGap();
  log(`sewing: initial largest seam gap ${(gap * 100).toFixed(1)} cm`);
  // The stiffness reaches its final value at 40 % of the budget; after that, stop once the seams
  // are closed or have stopped closing (a rib held open by its own tension settles at a few mm,
  // which the weld then closes).
  const rampFrames = Math.ceil(sewFrames * 0.4);
  let lastGap = gap;
  for (; frame < sewFrames; frame += 1) {
    const progress = Math.min(1, frame / rampFrames);
    const compliance = 10 ** (-3 - 4 * progress);
    for (let s = 0; s < substeps; s += 1) substep(GRAVITY * 0.05, 4, compliance, false);
    if (frame % 20 === 19) {
      gap = seamGap();
      let worst = 0;
      for (let c = 0; c < stretch.count; c += 1) worst = Math.max(worst, Math.hypot(x[stretch.i[c]! * 3]! - x[stretch.j[c]! * 3]!, x[stretch.i[c]! * 3 + 1]! - x[stretch.j[c]! * 3 + 1]!, x[stretch.i[c]! * 3 + 2]! - x[stretch.j[c]! * 3 + 2]!) / Math.max(stretch.rest[c]!, 1e-4));
      log(`  frame ${frame + 1}: largest seam gap ${(gap * 1000).toFixed(1)} mm, worst edge ${worst.toFixed(2)}x`);
      if (progress >= 1 && (gap < 0.002 || lastGap - gap < 0.0002)) break;
      lastGap = gap;
    }
  }
  const maxSeamGapBeforeWeld = seamGap();

  // 2. Weld every sewn pair into one vertex.
  const parent = Int32Array.from({ length: n0 }, (_, i) => i);
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]!]!;
      v = parent[v]!;
    }
    return v;
  };
  for (const [a, b] of input.seams) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
  const remap = new Int32Array(n0).fill(-1);
  const sources: number[][] = [];
  for (let v = 0; v < n0; v += 1) {
    const root = find(v);
    if (remap[root] === -1) {
      remap[root] = sources.length;
      sources.push([]);
    }
    remap[v] = remap[root]!;
    sources[remap[v]!]!.push(v);
  }
  count = sources.length;
  const nx = new Float64Array(count * 3);
  const nm = new Float64Array(count);
  sources.forEach((group, index) => {
    for (const v of group) {
      nx[index * 3] = nx[index * 3]! + x[v * 3]! / group.length;
      nx[index * 3 + 1] = nx[index * 3 + 1]! + x[v * 3 + 1]! / group.length;
      nx[index * 3 + 2] = nx[index * 3 + 2]! + x[v * 3 + 2]! / group.length;
      nm[index] = nm[index]! + mass[v]!;
    }
  });
  x = nx;
  previous = Float64Array.from(nx);
  velocity = new Float64Array(count * 3);
  w = Float64Array.from(nm, (m) => (m > 0 ? 1 / m : 0));
  welded = { sources, remap };
  const kept: number[] = [];
  triangles = triangles
    .map(([a, b, c]) => [remap[a]!, remap[b]!, remap[c]!] as [number, number, number])
    .filter(([a, b, c], index) => {
      const keep = a !== b && b !== c && a !== c;
      if (keep) kept.push(index);
      return keep;
    });
  const triangleSource = Int32Array.from(kept);
  orientConsistently(triangles, input.piece, sources);
  attachments = attachments.map(({ vertex, triangle, weights }) => ({ vertex: remap[vertex]!, triangle: triangle.map((v) => remap[v]!) as [number, number, number], weights }));

  // Constraints again on the welded mesh: pattern lengths inside pieces, the sewn shape across seams.
  const firstSource = (v: number) => sources[v]![0]!;
  const sameSurface = (a: number, b: number) => sources[a]!.some((sa) => sources[b]!.some((sb) => input.piece[sa] === input.piece[sb]));
  const uvBetween = (a: number, b: number) => {
    // The pattern distance when both come from one piece; the current 3D distance across a seam.
    // A vertex welded from two points of the same piece (a ring closed by its own seam: neckband,
    // cuff, sleeve) has two pattern positions; its true neighbour distance is the nearer one.
    let best = Number.POSITIVE_INFINITY;
    for (const sa of sources[a]!) for (const sb of sources[b]!) if (input.piece[sa] === input.piece[sb]) best = Math.min(best, uvDistance(sa, sb));
    return Number.isFinite(best) ? best : Math.hypot(x[a * 3]! - x[b * 3]!, x[a * 3 + 1]! - x[b * 3 + 1]!, x[a * 3 + 2]! - x[b * 3 + 2]!);
  };
  const current = (a: number, b: number) => Math.hypot(x[a * 3]! - x[b * 3]!, x[a * 3 + 1]! - x[b * 3 + 1]!, x[a * 3 + 2]! - x[b * 3 + 2]!);
  ({ stretch, bend } = meshConstraints(
    triangles,
    uvBetween,
    // Two triangles that met only through a seam (a ring closed by its own seam puts its two ends
    // side by side) can be far apart on the pattern; their bending rests at the sewn shape.
    (a, b) => {
      const flat = uvBetween(a, b);
      const now = current(a, b);
      return flat > now * 1.5 + 0.01 ? now : flat;
    },
    sameSurface,
    (a) => fabricOf(firstSource(a)).stretchCompliance,
    (a) => fabricOf(firstSource(a)).bendCompliance,
  ));

  // Neighbours within two rings are never pushed apart by self-collision.
  const ring = Array.from({ length: count }, () => new Set<number>());
  for (const [a, b, c] of triangles) {
    ring[a]!.add(b).add(c);
    ring[b]!.add(a).add(c);
    ring[c]!.add(a).add(b);
  }
  for (let v = 0; v < count; v += 1) {
    const set = new Set<number>(ring[v]);
    for (const u of ring[v]!) for (const t of ring[u]!) set.add(t);
    set.delete(v);
    neighbours[v] = set;
  }

  // 3. Fold: a hood sewn up over the head is pushed back and down with the head out of the way.
  if (options.fold) {
    const mask = new Uint8Array(count);
    for (let v = 0; v < count; v += 1) mask[v] = sources[v]!.some(options.fold.particles) ? 1 : 0;
    // While it folds the hood passes through where the head is; then the head is back, so the
    // hood drapes against it instead of sinking into it.
    headFree = mask;
    for (let f = 0; f < options.fold.frames; f += 1) for (let s = 0; s < substeps; s += 1) substep(GRAVITY, 2, null, true, { mask, acceleration: options.fold.acceleration });
    headFree = null;
    input.field.setHead(true);
    log(`fold: ${options.fold.frames} frames`);
  }

  // 4. Drape under gravity.
  const drapeFrames = options.drapeFrames ?? 300;
  let speed = 0;
  let drape = 0;
  for (; drape < drapeFrames; drape += 1) {
    for (let s = 0; s < substeps; s += 1) substep(GRAVITY, 0.8, null, options.selfCollision ?? true);
    if (drape % 30 === 29) {
      let sum = 0;
      for (let p = 0; p < count; p += 1) sum += Math.hypot(velocity[p * 3]!, velocity[p * 3 + 1]!, velocity[p * 3 + 2]!);
      speed = sum / count;
      let worst = 0;
      let worstAt = 0;
      for (let c = 0; c < stretch.count; c += 1) {
        const a = stretch.i[c]!;
        const b = stretch.j[c]!;
        const length = Math.hypot(x[a * 3]! - x[b * 3]!, x[a * 3 + 1]! - x[b * 3 + 1]!, x[a * 3 + 2]! - x[b * 3 + 2]!);
        const ratio = length / Math.max(stretch.rest[c]!, 1e-4);
        if (ratio > worst) {
          worst = ratio;
          worstAt = c;
        }
      }
      const describe = (v: number) => sources[v]!.map((s) => `${input.piece[s]}:${input.uv[s * 2]!.toFixed(1)},${input.uv[s * 2 + 1]!.toFixed(1)}`).join("+");
      log(`  drape frame ${drape + 1}: mean speed ${(speed * 1000).toFixed(2)} mm/s, worst edge ${worst.toFixed(2)}x rest ${(stretch.rest[worstAt]! * 100).toFixed(2)} cm, w ${w[stretch.i[worstAt]!]!.toExponential(1)}/${w[stretch.j[worstAt]!]!.toExponential(1)}: ${describe(stretch.i[worstAt]!)} — ${describe(stretch.j[worstAt]!)}`);
      if (drape > 120 && speed < 0.002) break;
    }
  }
  // The field goes back to the whole body for whoever reads it next (validation).
  input.field.setHead(true);

  return {
    positions: x,
    triangles,
    triangleSource,
    sources,
    remap,
    stats: { sewFrames: frame, drapeFrames: drape + 1, maxSeamGapBeforeWeld, finalSpeed: speed, milliseconds: Math.round(performance.now() - started) },
  };
}
