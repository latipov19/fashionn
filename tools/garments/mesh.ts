import poly2tri from "poly2tri";
import type { Pattern, Piece } from "./pattern";
import { edgeOf, pathPolylines, pieceOf, polylineLength, pointAtLength, resample, signedArea } from "./pattern";
import type { Vec2 } from "./vec";
import { dist2 } from "./vec";

/*
 * Pattern pieces to triangle meshes. Seam edges are sampled pairwise, so that the two sides of
 * every seam have the same number of points at matching positions along their lengths, and every
 * corner of either side lands on a point. Interiors are filled with a triangular lattice and
 * triangulated with constrained Delaunay (poly2tri), which keeps every boundary edge.
 */

export type PieceMesh = {
  piece: string;
  /** Vertex positions on the pattern, centimetres. */
  uv: Vec2[];
  triangles: [number, number, number][];
  /** Each edge's vertex indices, in the edge's own direction, ends included. */
  edges: Record<string, number[]>;
};

export type GarmentMesh = {
  pieces: PieceMesh[];
  /** Global vertex index of each piece's first vertex. */
  offsets: Record<string, number>;
  /** Pairs of global vertex indices that a seam joins, by seam. */
  seams: { name: string; kind: "seam" | "rib"; pairs: [number, number][] }[];
  vertexCount: number;
};

type Breakdown = { piece: string; edge: string; reversed: boolean; length: number }[];

function breakdown(pattern: Pattern, path: Pattern["seams"][number]["a"]): Breakdown {
  return path.map(({ piece, edge, reversed }) => ({ piece, edge, reversed: Boolean(reversed), length: polylineLength(edgeOf(pieceOf(pattern, piece), edge).points) }));
}

export function buildMesh(pattern: Pattern, spacing = 2): GarmentMesh {
  // Narrow pieces (ribs, bands) get a finer mesh: at least three rows across, so they can bend.
  const pieceSpacing = new Map(pattern.pieces.map((piece) => {
    const ys = piece.edges.flatMap((edge) => edge.points.map((point) => point[1]));
    const height = Math.max(...ys) - Math.min(...ys);
    return [piece.name, Math.min(spacing, Math.max(0.6, height / 3))] as const;
  }));
  const spacingOf = (piece: string) => pieceSpacing.get(piece) ?? spacing;
  const simulated = pattern.pieces.filter((piece) => piece.simulate === true);
  /** Sample points of each edge, in the edge's own direction. */
  const edgeSamples = new Map<string, Vec2[]>();
  const key = (piece: string, edge: string) => `${piece}/${edge}`;

  // 1. Seam edges, sampled pairwise at shared parameters.
  /** For each seam: its sample parameters and, per side and per edge, which parameters the edge carries. */
  const seamParams: { seam: Pattern["seams"][number]; params: number[]; sideParams: number[][][] }[] = [];
  for (const seam of pattern.seams) {
    const sides = [seam.a, seam.b].map((path) => {
      const parts = breakdown(pattern, path);
      const total = parts.reduce((sum, part) => sum + part.length, 0);
      let walked = 0;
      const breaks = parts.map((part) => (walked += part.length) / total);
      return { parts, total, breaks: [0, ...breaks] };
    });
    const breaks = [...new Set([...sides[0]!.breaks, ...sides[1]!.breaks].map((value) => Math.round(value * 1e9) / 1e9))].sort((a, b) => a - b);
    const longest = Math.max(sides[0]!.total, sides[1]!.total);
    const params: number[] = [0];
    for (let i = 1; i < breaks.length; i += 1) {
      const span = breaks[i]! - breaks[i - 1]!;
      if (span <= 1e-9) continue;
      const seamSpacing = Math.min(...[...seam.a, ...seam.b].map((part) => spacingOf(part.piece)));
      const count = Math.max(1, Math.ceil((span * longest) / seamSpacing));
      for (let j = 1; j <= count; j += 1) params.push(breaks[i - 1]! + (span * j) / count);
    }
    // Each edge of each side takes the parameters inside its own span, ends included: a break
    // between two edges is a point of both.
    const sideParams = [seam.a, seam.b].map((path) => {
      const lines = pathPolylines(pattern, path);
      const lengths = lines.map(polylineLength);
      const total = lengths.reduce((a, b) => a + b, 0);
      const perEdge: number[][] = [];
      let start = 0;
      lines.forEach((points, i) => {
        const from = start / total;
        const to = (start + lengths[i]!) / total;
        const indices = params.map((_, index) => index).filter((index) => params[index]! >= from - 1e-7 && params[index]! <= to + 1e-7);
        const samples = indices.map((index) => pointAtLength(points, Math.min(lengths[i]!, Math.max(0, params[index]! * total - start))));
        const { piece, edge, reversed } = path[i]!;
        edgeSamples.set(key(piece, edge), reversed ? [...samples].reverse() : samples);
        perEdge.push(indices);
        start += lengths[i]!;
      });
      return perEdge;
    });
    seamParams.push({ seam, params, sideParams });
  }

  // 2. Every other edge, sampled evenly on its own.
  for (const piece of simulated) {
    for (const edge of piece.edges) {
      if (edgeSamples.has(key(piece.name, edge.name))) continue;
      const count = Math.max(1, Math.ceil(polylineLength(edge.points) / spacingOf(piece.name)));
      edgeSamples.set(key(piece.name, edge.name), resample(edge.points, count));
    }
  }

  // 3. Each piece: boundary from its edges' samples, lattice inside, constrained Delaunay.
  const pieces: PieceMesh[] = [];
  const offsets: Record<string, number> = {};
  let vertexCount = 0;
  for (const piece of simulated) {
    const mesh = triangulatePiece(piece, (edge) => edgeSamples.get(key(piece.name, edge))!, spacingOf(piece.name));
    offsets[piece.name] = vertexCount;
    vertexCount += mesh.uv.length;
    pieces.push(mesh);
  }

  // 4. Seam pairs as global indices, matched by parameter: every vertex at a parameter on one
  // side is joined to every vertex at it on the other (two, where a path passes from one piece to
  // the next), and to its twin on its own side.
  const seams = seamParams.map(({ seam, params, sideParams }) => {
    const atParam = [seam.a, seam.b].map((path, side) => {
      const sets: number[][] = params.map(() => []);
      path.forEach(({ piece, edge, reversed }, i) => {
        const mesh = pieces.find((candidate) => candidate.piece === piece);
        if (!mesh) throw new Error(`Seam ${seam.name} uses unsimulated piece ${piece}`);
        const indices = mesh.edges[edge]!.map((index) => index + offsets[piece]!);
        const walked = reversed ? [...indices].reverse() : indices;
        const carried = sideParams[side]![i]!;
        if (walked.length !== carried.length) throw new Error(`Seam ${seam.name}: ${piece}/${edge} has ${walked.length} vertices for ${carried.length} samples`);
        walked.forEach((vertex, j) => {
          const set = sets[carried[j]!]!;
          if (!set.includes(vertex)) set.push(vertex);
        });
      });
      return sets;
    });
    const pairs: [number, number][] = [];
    params.forEach((_, index) => {
      const a = atParam[0]![index]!;
      const b = atParam[1]![index]!;
      if (!a.length || !b.length) throw new Error(`Seam ${seam.name}: no vertex at sample ${index} on one side`);
      for (const first of a) for (const second of b) pairs.push([first, second]);
      for (const side of [a, b]) for (let k = 1; k < side.length; k += 1) pairs.push([side[0]!, side[k]!]);
    });
    return { name: seam.name, kind: seam.kind, pairs };
  });

  return { pieces, offsets, seams, vertexCount };
}

type Indexed = { x: number; y: number; id: number };

/** Distance from a point to a closed polygon's boundary. */
function boundaryDistance(point: Vec2, polygon: readonly Vec2[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dy));
  }
  return best;
}

function insidePolygon(point: Vec2, polygon: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!;
    const [xj, yj] = polygon[j]!;
    if (yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function triangulatePiece(piece: Piece, samples: (edge: string) => Vec2[], spacing: number): PieceMesh {
  const uv: Vec2[] = [];
  const edges: Record<string, number[]> = {};
  const boundary: number[] = [];
  for (const edge of piece.edges) {
    const points = samples(edge.name);
    const indices: number[] = [];
    points.forEach((point, i) => {
      // The first point of an edge is the last point of the previous one.
      if (i === 0 && boundary.length) {
        indices.push(boundary[boundary.length - 1]!);
        return;
      }
      uv.push(point);
      indices.push(uv.length - 1);
      boundary.push(uv.length - 1);
    });
    edges[edge.name] = indices;
  }
  // The last edge ends where the first began.
  const first = boundary[0]!;
  const last = boundary[boundary.length - 1]!;
  if (dist2(uv[first]!, uv[last]!) < 1e-6) {
    boundary.pop();
    const lastEdge = piece.edges[piece.edges.length - 1]!.name;
    edges[lastEdge]![edges[lastEdge]!.length - 1] = first;
    uv.pop();
  }

  const polygon = boundary.map((index) => uv[index]!);
  if (signedArea(polygon) <= 0) throw new Error(`${piece.name}: outline is not counter-clockwise`);

  // Steiner points on a triangular lattice, kept clear of the boundary.
  const xs = polygon.map((point) => point[0]);
  const ys = polygon.map((point) => point[1]);
  const rowHeight = (spacing * Math.sqrt(3)) / 2;
  const steiner: Indexed[] = [];
  for (let row = 0, y = Math.min(...ys) + rowHeight / 2; y < Math.max(...ys); row += 1, y += rowHeight) {
    for (let x = Math.min(...xs) + (row % 2 ? spacing / 2 : 0); x < Math.max(...xs); x += spacing) {
      const point: Vec2 = [x, y];
      if (insidePolygon(point, polygon) && boundaryDistance(point, polygon) > spacing * 0.55) {
        uv.push(point);
        steiner.push({ x, y, id: uv.length - 1 });
      }
    }
  }

  const contour: Indexed[] = boundary.map((index) => ({ x: uv[index]![0], y: uv[index]![1], id: index }));
  const context = new poly2tri.SweepContext(contour);
  context.addPoints(steiner);
  context.triangulate();
  // Counter-clockwise on the pattern, like the outline; the 3D placement decides which side is out.
  const triangles = context.getTriangles().map((triangle) => {
    const [a, b, c] = triangle.getPoints().map((point) => (point as Indexed).id) as [number, number, number];
    return signedArea([uv[a]!, uv[b]!, uv[c]!]) >= 0 ? ([a, b, c] as [number, number, number]) : ([a, c, b] as [number, number, number]);
  });
  return { piece: piece.name, uv, triangles, edges };
}
