import type { Mannequin, Section, Tube } from "./mannequin";
import { sectionAt, superellipsePoint } from "./mannequin";
import type { GarmentMesh } from "./mesh";
import type { Pattern, Piece } from "./pattern";
import { pieceOf, widthAt } from "./pattern";
import type { Vec3 } from "./vec";
import { add, cross, dot, normalize, scale, sub } from "./vec";

/*
 * The first 3D shape of every piece, before sewing: each one wrapped round the part of the body it
 * belongs to, a little way out from it, the way pieces are arranged around an avatar before a
 * virtual sewing machine pulls them together. Lengths along the pattern are kept where the body
 * allows, so the sewing starts from small gaps and small strains.
 */

export type Placed = {
  positions: Float64Array;
  /** Which way is away from the body at each vertex, for orienting the triangles. */
  outward: Float64Array;
  /** Each piece's triangles, wound so their normals face away from the body. */
  triangles: Map<string, [number, number, number][]>;
};

const CLEARANCE = 0.025;

type ArcTable = { section: Section; t: Float64Array; arc: Float64Array; total: number };

const ARC_STEPS = 720;

function arcTable(section: Section, clearance: number): ArcTable {
  const offset: Section = { ...section, a: section.a + clearance, b: section.b + clearance };
  const t = new Float64Array(ARC_STEPS + 1);
  const arc = new Float64Array(ARC_STEPS + 1);
  let previous = superellipsePoint(offset.a, offset.b, offset.n, 0);
  for (let i = 1; i <= ARC_STEPS; i += 1) {
    t[i] = (i / ARC_STEPS) * Math.PI * 2;
    const point = superellipsePoint(offset.a, offset.b, offset.n, t[i]!);
    arc[i] = arc[i - 1]! + Math.hypot(point[0] - previous[0], point[1] - previous[1]);
    previous = point;
  }
  return { section: offset, t, arc, total: arc[ARC_STEPS]! };
}

/** The parameter reached by walking `distance` metres along the offset section from parameter `from` (negative walks backwards). */
function walk(table: ArcTable, from: number, distance: number): number {
  const startArc = interpolate(table.t, table.arc, ((from % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2));
  let target = startArc + distance;
  target = ((target % table.total) + table.total) % table.total;
  return interpolate(table.arc, table.t, target);
}

function interpolate(xs: Float64Array, ys: Float64Array, x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! <= x) lo = mid;
    else hi = mid;
  }
  const span = xs[hi]! - xs[lo]!;
  return ys[lo]! + (span > 0 ? ((x - xs[lo]!) / span) * (ys[hi]! - ys[lo]!) : 0);
}

/** A point on the offset torso section and the outward horizontal normal there. */
function onSection(table: ArcTable, t: number, y: number): { point: Vec3; normal: Vec3 } {
  const { a, b, n, cz } = table.section;
  const [x, z] = superellipsePoint(a, b, n, t);
  const nx = (Math.sign(x) * Math.abs(x / a) ** (n - 1)) / a;
  const nz = (Math.sign(z) * Math.abs(z / b) ** (n - 1)) / b;
  return { point: [x, y, z + cz], normal: normalize([nx, 0, nz]) };
}

function torsoTables(body: Mannequin, clearance: number) {
  const cache = new Map<number, ArcTable>();
  const bottom = body.sections[0]!.y;
  const top = body.sections[body.sections.length - 1]!.y;
  return (y: number) => {
    const clamped = Math.min(top, Math.max(bottom, y));
    const key = Math.round(clamped * 400);
    let table = cache.get(key);
    if (!table) {
      table = arcTable(sectionAt(body.sections, clamped)!, clearance);
      cache.set(key, table);
    }
    return table;
  };
}

/** A tube's radius `s` metres along its axis from its first point. */
function tubeRadiusAt(tube: Tube, s: number): number {
  let walked = 0;
  for (let i = 1; i < tube.points.length; i += 1) {
    const step = Math.hypot(...sub(tube.points[i]!, tube.points[i - 1]!));
    if (s <= walked + step || i === tube.points.length - 1) {
      const t = Math.max(0, Math.min(1, (s - walked) / step));
      return tube.radii[i - 1]! + (tube.radii[i]! - tube.radii[i - 1]!) * t;
    }
    walked += step;
  }
  return tube.radii[tube.radii.length - 1]!;
}

/** The arm's frame: shoulder joint, axis down the arm, the top of the arm, and its front. */
function armFrame(body: Mannequin, arm: "L" | "R") {
  const joint = body.joints[arm === "L" ? "upper_arm_L" : "upper_arm_R"];
  const axis = arm === "L" ? body.marks.armDirL : body.marks.armDirR;
  const top = normalize(sub([0, 1, 0], scale(axis, axis[1])));
  const front = normalize(sub(sub([0, 0, 1], scale(axis, axis[2])), scale(top, top[2])));
  const tube = body.tubes.find((candidate) => candidate.name === `arm_${arm}`)!;
  return { joint, axis, top, front, tube };
}

/** How far along the arm the cap's top sits from the shoulder joint, metres. */
const CAP_OFFSET = 0.0;

export function placeGarment(pattern: Pattern, mesh: GarmentMesh, body: Mannequin, thickness: number): Placed {
  const positions = new Float64Array(mesh.vertexCount * 3);
  const outward = new Float64Array(mesh.vertexCount * 3);
  const clearance = CLEARANCE + thickness;
  const tableAt = torsoTables(body, clearance);
  const { yNeck } = body.marks;
  const front = pattern.pieces.find((piece) => piece.name === "front");
  const bodyLength = front && front.placement.kind === "torso" ? front.placement.hpsY : 70;

  const torsoPoint = (side: "front" | "back", x: number, y: number, hpsY: number, lift = 0) => {
    const Y = yNeck + (y - hpsY) / 100;
    const table = tableAt(Y);
    // Front starts at +Z (t = π/2) and walks toward +X; back starts at -Z (t = 3π/2) and also walks toward +X.
    const t = side === "front" ? walk(table, Math.PI / 2, -x / 100) : walk(table, (3 * Math.PI) / 2, x / 100);
    const { point, normal } = onSection(table, t, Y);
    return { point: add(point, scale(normal, lift)), normal };
  };

  const sleeveRows = new Map<string, Map<number, number>>();
  const rowWidth = (piece: Piece, y: number) => {
    let rows = sleeveRows.get(piece.name);
    if (!rows) sleeveRows.set(piece.name, (rows = new Map()));
    const key = Math.round(y * 4);
    let width = rows.get(key);
    if (width === undefined) rows.set(key, (width = Math.max(1, widthAt(piece, Math.max(0.05, y)))));
    return width;
  };

  for (const pieceMesh of mesh.pieces) {
    const piece = pieceOf(pattern, pieceMesh.piece);
    const offset = mesh.offsets[piece.name]!;
    const placement = piece.placement;
    pieceMesh.uv.forEach(([x, y], local) => {
      let point: Vec3;
      let normal: Vec3;
      switch (placement.kind) {
        case "torso": {
          ({ point, normal } = torsoPoint(placement.side, x, y, placement.hpsY));
          break;
        }
        case "patch": {
          const host = pieceOf(pattern, placement.host);
          if (host.placement.kind !== "torso") throw new Error(`${piece.name}: patches go on torso pieces`);
          ({ point, normal } = torsoPoint(host.placement.side, x + placement.offset[0], y + placement.offset[1], host.placement.hpsY, 0.012 + thickness));
          break;
        }
        case "sleeve": {
          const frame = armFrame(body, placement.arm);
          const s = (placement.capY - y) / 100 + CAP_OFFSET;
          const radius = Math.max(rowWidth(piece, y) / 100 / (2 * Math.PI), tubeRadiusAt(frame.tube, s) + clearance);
          const phi = x / 100 / radius;
          normal = add(scale(frame.top, Math.cos(phi)), scale(frame.front, Math.sin(phi)));
          point = add(add(frame.joint, scale(frame.axis, s)), scale(normal, radius));
          break;
        }
        case "ring": {
          if (placement.around === "neck") {
            const neck = body.tubes.find((tube) => tube.name === "neck")!;
            const width = rowWidth(piece, y) / 100;
            const radius = Math.max(width / (2 * Math.PI), neck.radii[0]! + clearance);
            const theta = (x - placement.frontX) / 100 / radius;
            normal = [-Math.sin(theta), 0, Math.cos(theta)];
            point = [normal[0] * radius, yNeck - 0.035 + (y - placement.seamY) / 100, neck.points[0]![2] + normal[2] * radius];
          } else if (placement.around === "hip") {
            const Y = yNeck - bodyLength / 100 - (placement.seamY - y) / 100;
            const table = tableAt(Y);
            // Larger x walks from the left side across the front to the right: toward -X.
            const t = walk(table, Math.PI / 2, (x - placement.frontX) / 100);
            ({ point, normal } = onSection(table, t, Y));
          } else {
            const arm = placement.around === "wrist_L" ? "L" : "R";
            const frame = armFrame(body, arm);
            const sleeve = pattern.pieces.find((candidate) => candidate.placement.kind === "sleeve" && candidate.placement.arm === arm);
            const sleeveEnd = sleeve && sleeve.placement.kind === "sleeve" ? sleeve.placement.capY / 100 + CAP_OFFSET : 0.5;
            const s = sleeveEnd + (placement.seamY - y) / 100;
            const radius = Math.max(rowWidth(piece, y) / 100 / (2 * Math.PI), tubeRadiusAt(frame.tube, s) + clearance);
            const phi = (x - placement.frontX) / 100 / radius;
            normal = add(scale(frame.top, Math.cos(phi)), scale(frame.front, Math.sin(phi)));
            point = add(add(frame.joint, scale(frame.axis, s)), scale(normal, radius));
          }
          break;
        }
        case "hood": {
          // Up, as when worn: each panel flat against its side of the head, face edge forward,
          // neck edge at the neck. Unstrained, so sewing closes it over the crown; the solver
          // then folds it down onto the back (simulateCloth's `fold`).
          const sign = placement.side === "L" ? 1 : -1;
          const { center, radii } = body.head;
          const X = sign * (radii[0] + clearance + 0.01);
          const Y = yNeck - 0.02 + y / 100;
          const Z = center[2] + radii[2] * 0.95 - x / 100;
          point = [X, Y, Z];
          normal = [sign, 0, 0];
          break;
        }
      }
      positions.set(point, (offset + local) * 3);
      outward.set(normal, (offset + local) * 3);
    });
  }

  // Wind each piece's triangles so their normals agree with its outward directions.
  const triangles = new Map<string, [number, number, number][]>();
  for (const pieceMesh of mesh.pieces) {
    const offset = mesh.offsets[pieceMesh.piece]!;
    let agree = 0;
    for (const [a, b, c] of pieceMesh.triangles) {
      const pa = vertex(positions, offset + a);
      const normal = cross(sub(vertex(positions, offset + b), pa), sub(vertex(positions, offset + c), pa));
      const hint = add(add(vertex(outward, offset + a), vertex(outward, offset + b)), vertex(outward, offset + c));
      agree += Math.sign(dot(normal, hint));
    }
    const flip = agree < 0;
    triangles.set(
      pieceMesh.piece,
      pieceMesh.triangles.map(([a, b, c]) => (flip ? [offset + a, offset + c, offset + b] : [offset + a, offset + b, offset + c])),
    );
  }

  return { positions, outward, triangles };
}

export const vertex = (array: Float64Array, index: number): Vec3 => [array[index * 3]!, array[index * 3 + 1]!, array[index * 3 + 2]!];
