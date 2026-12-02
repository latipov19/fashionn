import type { GarmentSpec, MeasurementKey, SizeLabel } from "../../src/lib/garments/spec";
import type { Vec2 } from "./vec";
import { dist2, lerp2 } from "./vec";

/*
 * A garment pattern: flat pieces in centimetres, each a closed loop of named edges on its sewing
 * line (allowances are added only when the pattern is printed), the seams that join edge paths,
 * notches, and patches tacked onto other pieces. Every piece is drafted as seen from the front of
 * the body (+x is the wearer's left, +y is up), even the back: the 3D placement knows which way
 * each piece faces.
 */

export type Edge = { name: string; points: Vec2[] };

export type SkinRegion = "torso" | "sleeve_L" | "sleeve_R" | "cuff_L" | "cuff_R" | "hood" | "neck" | "hem";

export type Placement =
  | { kind: "torso"; side: "front" | "back"; /** Pattern y of the high point of shoulder. */ hpsY: number }
  | { kind: "sleeve"; arm: "L" | "R"; /** Pattern y of the cap's top. */ capY: number }
  | { kind: "ring"; around: "neck" | "wrist_L" | "wrist_R" | "hip"; /** Pattern y that sits on the seam it is sewn to. */ seamY: number; /** Pattern x that faces the front (the ring's angle zero). */ frontX: number; /** Wraps the other way round, so the ring reads correctly on the right side. */ reverse?: boolean }
  | { kind: "hood"; side: "L" | "R" }
  | { kind: "patch"; host: string; /** Where the patch's origin sits in the host's pattern coordinates. */ offset: Vec2 };

export type Piece = {
  name: string;
  /** Uzbek label printed on the pattern sheet. */
  label: string;
  edges: Edge[];
  fabric: "main" | "trim" | "lining";
  /** Grain line direction in degrees: 90 is along the piece's height. */
  grain: number;
  cut: { count: number; mirrored: boolean };
  /** Edges left open: hems, openings. Every other edge must be in a seam or an attachment. */
  free: string[];
  region: SkinRegion;
  placement: Placement;
  /** False for pieces that exist in production but are not simulated (linings), with the reason. */
  simulate: true | { reason: string };
};

/** A path along one or more edges, possibly of different pieces, each walked forwards or backwards. */
export type SeamPath = { piece: string; edge: string; reversed?: boolean }[];

export type Seam = {
  name: string;
  a: SeamPath;
  b: SeamPath;
  /** `rib`: b is a rib stretched onto a; its length is meant to be shorter. */
  kind: "seam" | "rib";
};

export type Notch = { piece: string; edge: string; /** 0 to 1 along the edge. */ t: number; count: 1 | 2 };

/** A patch (pocket) whose listed edges are stitched onto the host piece where the patch lies on it. */
export type Attachment = { patch: string; edges: string[]; host: string };

export type Pattern = {
  garment: string;
  size: SizeLabel;
  pieces: Piece[];
  seams: Seam[];
  notches: Notch[];
  attachments: Attachment[];
  /** Measurements read back from the drafted pieces, to compare with the spec. */
  derived: Partial<Record<MeasurementKey, number>>;
  /** Choices the draft made that no measurement fixed, stated so they can be checked. */
  assumptions: string[];
};

export type Draft = (spec: GarmentSpec, size: SizeLabel) => Pattern;

/* Curves, sampled densely: 2.5 mm, so lengths are accurate to well under a millimetre. */

const STEP = 0.25;

export function line(a: Vec2, b: Vec2): Vec2[] {
  const count = Math.max(1, Math.ceil(dist2(a, b) / STEP));
  return Array.from({ length: count + 1 }, (_, i) => lerp2(a, b, i / count));
}

export function cubic(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2): Vec2[] {
  const at = (t: number): Vec2 => {
    const u = 1 - t;
    return [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]];
  };
  const rough = dist2(p0, p1) + dist2(p1, p2) + dist2(p2, p3);
  const count = Math.max(4, Math.ceil(rough / STEP));
  return Array.from({ length: count + 1 }, (_, i) => at(i / count));
}

/** Joins polylines that meet end to start into one. */
export function chain(...parts: Vec2[][]): Vec2[] {
  const out: Vec2[] = [];
  for (const part of parts) {
    for (const point of part) {
      const last = out[out.length - 1];
      if (!last || dist2(last, point) > 1e-9) out.push(point);
    }
  }
  return out;
}

export const mirrorX = (points: readonly Vec2[]): Vec2[] => points.map(([x, y]) => [-x, y]);
export const reversed = <T,>(points: readonly T[]): T[] => [...points].reverse();

export function polylineLength(points: readonly Vec2[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += dist2(points[i - 1]!, points[i]!);
  return total;
}

/** The point at `distance` along a polyline, clamped to its ends. */
export function pointAtLength(points: readonly Vec2[], distance: number): Vec2 {
  if (distance <= 0) return points[0]!;
  let walked = 0;
  for (let i = 1; i < points.length; i += 1) {
    const step = dist2(points[i - 1]!, points[i]!);
    if (walked + step >= distance) return lerp2(points[i - 1]!, points[i]!, step === 0 ? 0 : (distance - walked) / step);
    walked += step;
  }
  return points[points.length - 1]!;
}

/** `count + 1` points evenly spaced by arc length, ends included. */
export function resample(points: readonly Vec2[], count: number): Vec2[] {
  const total = polylineLength(points);
  return Array.from({ length: count + 1 }, (_, i) => pointAtLength(points, (total * i) / count));
}

export const edgeOf = (piece: Piece, name: string): Edge => {
  const edge = piece.edges.find((candidate) => candidate.name === name);
  if (!edge) throw new Error(`${piece.name} has no edge "${name}"`);
  return edge;
};

export const pieceOf = (pattern: Pattern, name: string): Piece => {
  const piece = pattern.pieces.find((candidate) => candidate.name === name);
  if (!piece) throw new Error(`Pattern has no piece "${name}"`);
  return piece;
};

/** The points of a seam path, in walking order, as one polyline per edge. */
export function pathPolylines(pattern: Pattern, path: SeamPath): Vec2[][] {
  return path.map(({ piece, edge, reversed: back }) => {
    const points = edgeOf(pieceOf(pattern, piece), edge).points;
    return back ? reversed(points) : [...points];
  });
}

export const pathLength = (pattern: Pattern, path: SeamPath) => pathPolylines(pattern, path).reduce((sum, points) => sum + polylineLength(points), 0);

/** The whole outline of a piece, edges joined, first point not repeated at the end. */
export function outline(piece: Piece): Vec2[] {
  const points = chain(...piece.edges.map((edge) => edge.points));
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (dist2(first, last) < 1e-6) points.pop();
  return points;
}

/** Signed area; positive when the outline runs counter-clockwise. */
export function signedArea(points: readonly Vec2[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i]!;
    const [x2, y2] = points[(i + 1) % points.length]!;
    area += x1 * y2 - x2 * y1;
  }
  return area / 2;
}

/** The piece's width along the horizontal line at height y: rightmost minus leftmost crossing. */
export function widthAt(piece: Piece, y: number): number {
  const points = outline(piece);
  const crossings: number[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i]!;
    const [x2, y2] = points[(i + 1) % points.length]!;
    if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) crossings.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
  }
  return crossings.length >= 2 ? Math.max(...crossings) - Math.min(...crossings) : 0;
}

/** Solves f(x) = target for x in [lo, hi] by bisection, f increasing. */
export function solveIncreasing(f: (x: number) => number, target: number, lo: number, hi: number): number {
  let a = lo;
  let b = hi;
  for (let i = 0; i < 60; i += 1) {
    const mid = (a + b) / 2;
    if (f(mid) < target) a = mid;
    else b = mid;
  }
  return (a + b) / 2;
}

/** Solves f(x) = target on [lo, hi] for f monotone either way; throws when the target is out of reach. */
export function solveMonotone(f: (x: number) => number, target: number, lo: number, hi: number, what: string): number {
  const fLo = f(lo);
  const fHi = f(hi);
  const min = Math.min(fLo, fHi);
  const max = Math.max(fLo, fHi);
  if (target < min - 1e-6 || target > max + 1e-6) throw new Error(`${what}: ${target.toFixed(2)} is outside ${min.toFixed(2)}–${max.toFixed(2)}`);
  return fHi >= fLo ? solveIncreasing(f, target, lo, hi) : solveIncreasing((x) => -f(x), -target, lo, hi);
}

/** Fails with the names of measurements a draft needs and the spec lacks. */
export function require(values: Partial<Record<MeasurementKey, number>>, keys: readonly MeasurementKey[]): Record<MeasurementKey, number> {
  const missing = keys.filter((key) => values[key] === undefined);
  if (missing.length) throw new Error(`Missing measurements: ${missing.join(", ")}`);
  return values as Record<MeasurementKey, number>;
}
