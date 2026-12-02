import type { BodyProfile } from "../../src/lib/garments/body";
import { BONES } from "../../src/lib/garments/body";
import { CHEST_EASE, fitForEase } from "../../src/lib/garments/fit";
import type { GarmentSpec, MeasurementKey } from "../../src/lib/garments/spec";
import { estimatedMeasurements, MEASUREMENTS, measurementsFor, missingMeasurements } from "../../src/lib/garments/spec";
import type { Pattern } from "./pattern";
import { edgeOf, outline, pathLength, pieceOf, signedArea } from "./pattern";

/*
 * The garment's validation report. Errors stop a garment from being called production-ready (and
 * stop the export of a production claim); warnings are shown with it. Every check reads the
 * artefact it is about: the spec, the drafted pattern, the simulated mesh, the skin, the GLB.
 */

export type Finding = { level: "error" | "warning" | "info"; area: "spec" | "pattern" | "mesh" | "skin" | "export"; message: string };

export type Report = {
  garment: string;
  size: string;
  findings: Finding[];
  metrics: Record<string, number | string>;
  productionReady: boolean;
};

export class ReportBuilder {
  readonly findings: Finding[] = [];
  readonly metrics: Record<string, number | string> = {};
  constructor(private readonly spec: GarmentSpec) {}
  error(area: Finding["area"], message: string) {
    this.findings.push({ level: "error", area, message });
  }
  warn(area: Finding["area"], message: string) {
    this.findings.push({ level: "warning", area, message });
  }
  info(area: Finding["area"], message: string) {
    this.findings.push({ level: "info", area, message });
  }
  metric(name: string, value: number | string) {
    this.metrics[name] = typeof value === "number" ? Math.round(value * 1000) / 1000 : value;
  }
  build(size: string): Report {
    const errors = this.findings.filter((finding) => finding.level === "error").length;
    const estimated = estimatedMeasurements(this.spec).length;
    return { garment: this.spec.id, size, findings: this.findings, metrics: this.metrics, productionReady: errors === 0 && estimated === 0 && this.spec.status === "production" };
  }
}

export function checkSpec(report: ReportBuilder, spec: GarmentSpec, body: BodyProfile) {
  const missing = missingMeasurements(spec);
  for (const key of missing) report.error("spec", `Majburiy oʻlcham yoʻq: ${MEASUREMENTS[key].label} (${key}).`);
  const estimated = estimatedMeasurements(spec);
  if (estimated.length) {
    const list = estimated.map((key) => MEASUREMENTS[key].label).join(", ");
    if (spec.status === "production") report.error("spec", `Production deb belgilangan, lekin ${estimated.length} ta oʻlcham taxminiy: ${list}.`);
    else report.warn("spec", `Prototip: ${estimated.length} ta oʻlcham haqiqiy namunadan oʻlchanmagan (${list}).`);
  }
  const sizeChart = Object.values(spec.measurements).filter((value) => value?.source === "size-chart").length;
  if (sizeChart) report.info("spec", `${sizeChart} ta oʻlcham doʻkonning oʻlcham jadvalidan olingan.`);
  const chest = measurementsFor(spec).chestCircumference;
  if (chest !== undefined) {
    const ease = chest - body.chestCm;
    const actual = fitForEase(spec.type, ease);
    const [min, max] = CHEST_EASE[spec.type][spec.fit];
    report.metric("chestEaseCm", ease);
    if (actual !== spec.fit) report.warn("spec", `Fit "${spec.fit}" deb yozilgan, lekin koʻkrakdagi erkinlik ${ease.toFixed(1)} sm (${body.label} tanada); "${spec.fit}" uchun ${min}–${max} sm kerak. Bu oʻlchamlar bilan kiyim "${actual}" boʻlib turadi.`);
    if (ease < 0) report.error("spec", `Kiyim ${body.label} tanadan ${(-ease).toFixed(1)} sm tor: koʻkrak aylanasini tekshiring.`);
  }
}

function segmentsIntersect(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const cross = (o: [number, number], p: [number, number], q: [number, number]) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

export function checkPattern(report: ReportBuilder, pattern: Pattern, spec: GarmentSpec) {
  const sewn = new Set<string>();
  for (const seam of pattern.seams) for (const part of [...seam.a, ...seam.b]) sewn.add(`${part.piece}/${part.edge}`);
  for (const attachment of pattern.attachments) for (const edge of attachment.edges) sewn.add(`${attachment.patch}/${edge}`);

  for (const piece of pattern.pieces) {
    const points = outline(piece);
    if (signedArea(points) <= 0) report.error("pattern", `${piece.label}: kontur soat miliga teskari yoʻnalishda emas.`);
    // Self-intersection of the outline, on a coarse copy (every fourth point) to keep it quick.
    const coarse = points.filter((_, index) => index % 4 === 0);
    let crossings = 0;
    for (let i = 0; i < coarse.length; i += 1) {
      for (let j = i + 2; j < coarse.length; j += 1) {
        if (i === 0 && j === coarse.length - 1) continue;
        if (segmentsIntersect(coarse[i]!, coarse[(i + 1) % coarse.length]!, coarse[j]!, coarse[(j + 1) % coarse.length]!)) crossings += 1;
      }
    }
    if (crossings) report.error("pattern", `${piece.label}: kontur oʻzini ${crossings} joyda kesib oʻtadi.`);
    if (piece.simulate !== true) {
      report.info("pattern", `${piece.label}: faqat lekaloda (${piece.simulate.reason})`);
      continue;
    }
    for (const edge of piece.edges) {
      if (!piece.free.includes(edge.name) && !sewn.has(`${piece.name}/${edge.name}`)) report.error("pattern", `${piece.label}: "${edge.name}" qirrasi na chokda, na ochiq qirra sifatida belgilangan.`);
    }
  }

  for (const seam of pattern.seams) {
    const a = pathLength(pattern, seam.a);
    const b = pathLength(pattern, seam.b);
    if (seam.kind === "seam") {
      const difference = Math.abs(a - b);
      if (difference > 1) report.error("pattern", `${seam.name}: tomonlar ${a.toFixed(1)} va ${b.toFixed(1)} sm, farq ${difference.toFixed(1)} sm.`);
      else if (difference > 0.3) report.warn("pattern", `${seam.name}: tomonlar farqi ${difference.toFixed(2)} sm.`);
    } else {
      const ratio = b / a;
      report.metric(`ribRatio:${seam.name}`, ratio);
      if (ratio < 0.7 || ratio > 0.98) report.warn("pattern", `${seam.name}: rezinka nisbati ${ratio.toFixed(2)} (odatda 0,75–0,95).`);
    }
  }

  for (const notch of pattern.notches) {
    try {
      edgeOf(pieceOf(pattern, notch.piece), notch.edge);
    } catch {
      report.error("pattern", `Kesikcha mavjud boʻlmagan qirrada: ${notch.piece}/${notch.edge}.`);
    }
  }

  const sized = measurementsFor(spec, pattern.size);
  for (const [key, derived] of Object.entries(pattern.derived) as [MeasurementKey, number][]) {
    const wanted = sized[key];
    if (wanted === undefined) continue;
    const difference = Math.abs(derived - wanted);
    report.metric(`derived:${key}`, derived);
    if (difference > 3) report.error("pattern", `${MEASUREMENTS[key].label}: lekalodan ${derived.toFixed(1)} sm chiqdi, spec ${wanted} sm.`);
    else if (difference > 1) report.warn("pattern", `${MEASUREMENTS[key].label}: lekalodan ${derived.toFixed(1)} sm, spec ${wanted} sm (${MEASUREMENTS[key].howTo})`);
  }
  for (const assumption of pattern.assumptions) report.info("pattern", assumption);
}

export type MeshFacts = {
  positions: Float64Array;
  triangles: [number, number, number][];
  /** Signed distance to the body at each vertex. */
  bodyDistance: (index: number) => number;
  /** Each edge's length over its pattern length, and the fabric's allowed stretch. */
  stretch: { ratio: number; allowed: number; piece?: string }[];
  seamGapBeforeWeld: number;
  simulationMs: number;
};

export function checkMesh(report: ReportBuilder, facts: MeshFacts) {
  const count = facts.positions.length / 3;
  report.metric("vertices", count);
  report.metric("triangles", facts.triangles.length);
  report.metric("simulationSeconds", facts.simulationMs / 1000);
  report.metric("seamGapBeforeWeldMm", facts.seamGapBeforeWeld * 1000);

  // Every edge in at most two triangles, and traversed in opposite directions by the two.
  const edges = new Map<string, number[]>();
  facts.triangles.forEach(([a, b, c]) => {
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = p < q ? `${p}_${q}` : `${q}_${p}`;
      const list = edges.get(key) ?? [];
      list.push(p < q ? 1 : -1);
      edges.set(key, list);
    }
  });
  let nonManifold = 0;
  let flipped = 0;
  let boundary = 0;
  for (const list of edges.values()) {
    if (list.length > 2) nonManifold += 1;
    else if (list.length === 2 && list[0] === list[1]) flipped += 1;
    else if (list.length === 1) boundary += 1;
  }
  report.metric("boundaryEdges", boundary);
  if (nonManifold) report.error("mesh", `${nonManifold} ta qirra ikkitadan ortiq uchburchakka tegishli (non-manifold).`);
  if (flipped) report.error("mesh", `${flipped} ta qirrada qoʻshni uchburchaklar normallari qarama-qarshi (teskari normal).`);

  let degenerate = 0;
  for (const [a, b, c] of facts.triangles) {
    const p = (v: number) => [facts.positions[v * 3]!, facts.positions[v * 3 + 1]!, facts.positions[v * 3 + 2]!] as const;
    const [ax, ay, az] = p(a);
    const [bx, by, bz] = p(b);
    const [cx, cy, cz] = p(c);
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.hypot(nx, ny, nz) < 1e-10) degenerate += 1;
  }
  if (degenerate) report.warn("mesh", `${degenerate} ta uchburchak yuzasi nolga teng.`);

  let inside = 0;
  let deepest = 0;
  for (let v = 0; v < count; v += 1) {
    const d = facts.bodyDistance(v);
    if (d < 0) {
      inside += 1;
      deepest = Math.min(deepest, d);
    }
  }
  report.metric("verticesInsideBody", inside);
  report.metric("deepestPenetrationMm", -deepest * 1000);
  if (inside / count > 0.005) report.error("mesh", `${inside} ta vertex (${((inside / count) * 100).toFixed(1)} %) tana ichida.`);
  else if (inside) report.warn("mesh", `${inside} ta vertex tana ichida, eng chuquri ${(-deepest * 1000).toFixed(1)} mm.`);

  const ratios = facts.stretch.map((edge) => edge.ratio).sort((a, b) => a - b);
  const percentile = (p: number) => ratios[Math.min(ratios.length - 1, Math.floor(p * ratios.length))] ?? 1;
  report.metric("stretchP50", percentile(0.5));
  report.metric("stretchP99", percentile(0.99));
  report.metric("stretchMax", ratios[ratios.length - 1] ?? 1);
  const overEdges = facts.stretch.filter((edge) => edge.ratio > 1 + edge.allowed);
  const over = overEdges.length;
  report.metric("overstretchedEdges", over);
  const byPiece = new Map<string, number>();
  for (const edge of overEdges) byPiece.set(edge.piece ?? "?", (byPiece.get(edge.piece ?? "?") ?? 0) + 1);
  const where = [...byPiece].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([piece, n]) => `${piece}: ${n}`).join(", ");
  const message = `${over} ta qirra matoning ruxsat etilgan choʻzilishidan ortiq choʻzilgan (${where}).`;
  if (over / Math.max(1, facts.stretch.length) > 0.02) report.error("mesh", message);
  else if (over) report.warn("mesh", message);
  if (facts.seamGapBeforeWeld > 0.006) report.warn("mesh", `Tikish oxirida eng katta chok oraligʻi ${(facts.seamGapBeforeWeld * 1000).toFixed(1)} mm edi (payvandlashdan oldin).`);
}

export function checkSkin(report: ReportBuilder, joints: Uint16Array, weights: Float32Array, influences: number) {
  let badSum = 0;
  let badJoint = 0;
  for (let v = 0; v < weights.length / influences; v += 1) {
    let sum = 0;
    for (let k = 0; k < influences; k += 1) {
      sum += weights[v * influences + k]!;
      if (joints[v * influences + k]! >= BONES.length) badJoint += 1;
    }
    if (Math.abs(sum - 1) > 1e-3) badSum += 1;
  }
  if (badSum) report.error("skin", `${badSum} ta vertexda vaznlar yigʻindisi 1 emas.`);
  if (badJoint) report.error("skin", `${badJoint} ta bogʻlanish mavjud boʻlmagan suyakka.`);
}
