/**
 * Builds garments from their specs: measurement check, pattern draft, mesh, placement, sewing and
 * drape, skinning, validation, GLB export, pattern sheet and registry entry.
 *
 *   npm run garments:build -- <id> [<id> ...] | all   [--size M]
 *
 * Inputs:  garments/specs/<id>.json
 * Outputs: public/media/garments/<id>.glb
 *          garments/out/<id>/pattern-<size>.svg, pattern-<size>.json, report-<size>.json, report-<size>.md
 *          src/content/garments.generated.json (the registry the shop reads)
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BoneName } from "../../src/lib/garments/body";
import { BONES, RIG, STANDARD_BODIES } from "../../src/lib/garments/body";
import type { FabricPreset } from "../../src/lib/garments/fabrics";
import { fabricPreset } from "../../src/lib/garments/fabrics";
import type { Registry, RegistryEntry } from "../../src/lib/garments/registry";
import type { GarmentSpec, MeasurementKey, SizeLabel } from "../../src/lib/garments/spec";
import { garmentSpecSchema, measurementsFor, SIZES } from "../../src/lib/garments/spec";
import { DRAFTS } from "./drafts";
import type { ExportPrimitive } from "./export";
import { exportGarment, readGarment } from "./export";
import type { Mannequin } from "./mannequin";
import { buildMannequin, mannequinMesh } from "./mannequin";
import type { GarmentMesh } from "./mesh";
import { buildMesh } from "./mesh";
import type { Pattern, SkinRegion } from "./pattern";
import { pieceOf } from "./pattern";
import { placeGarment } from "./placement";
import type { BodyField } from "./sdf";
import { buildBodyField } from "./sdf";
import type { REGION_BONES } from "./skin";
import { computeSkin, MAX_INFLUENCES, mergeAllowed } from "./skin";
import type { ClothInput } from "./solver";
import { simulateCloth } from "./solver";
import { patternSvg } from "./svg";
import type { Report } from "./validate";
import { checkMesh, checkPattern, checkSkin, checkSpec, ReportBuilder } from "./validate";
import { bakeOcclusion } from "./occlusion";

const ROOT = process.cwd();
const SPECS = path.join(ROOT, "garments", "specs");
const OUT = path.join(ROOT, "garments", "out");
const PUBLIC = path.join(ROOT, "public", "media", "garments");
const REGISTRY = path.join(ROOT, "src", "content", "garments.generated.json");

const log = (line: string) => console.log(line);

/** How far inside the dress form the try-on's depth occluder sits, metres. */
const OCCLUDER_INSET = 0.015;

/** Barycentric weights of p in triangle abc, or null when p is outside it. */
function barycentric(p: [number, number], a: [number, number], b: [number, number], c: [number, number]): [number, number, number] | null {
  const v0 = [b[0] - a[0], b[1] - a[1]];
  const v1 = [c[0] - a[0], c[1] - a[1]];
  const v2 = [p[0] - a[0], p[1] - a[1]];
  const d00 = v0[0]! * v0[0]! + v0[1]! * v0[1]!;
  const d01 = v0[0]! * v1[0]! + v0[1]! * v1[1]!;
  const d11 = v1[0]! * v1[0]! + v1[1]! * v1[1]!;
  const d20 = v2[0]! * v0[0]! + v2[1]! * v0[1]!;
  const d21 = v2[0]! * v1[0]! + v2[1]! * v1[1]!;
  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) < 1e-12) return null;
  const v = (d11 * d20 - d01 * d21) / denom;
  const w = (d00 * d21 - d01 * d20) / denom;
  const u = 1 - v - w;
  return u >= -1e-6 && v >= -1e-6 && w >= -1e-6 ? [u, v, w] : null;
}

/** Tack constraints for every patch: each vertex on a stitched edge to the host point under it. */
function attachmentsFor(pattern: Pattern, mesh: GarmentMesh, report: ReportBuilder): ClothInput["attachments"] {
  const out: ClothInput["attachments"] = [];
  for (const attachment of pattern.attachments) {
    const patch = pieceOf(pattern, attachment.patch);
    if (patch.placement.kind !== "patch") continue;
    const offset = patch.placement.offset;
    const patchMesh = mesh.pieces.find((piece) => piece.piece === attachment.patch)!;
    const hostMesh = mesh.pieces.find((piece) => piece.piece === attachment.host)!;
    let missed = 0;
    const vertices = new Set(attachment.edges.flatMap((edge) => patchMesh.edges[edge]!));
    for (const local of vertices) {
      const [u, v] = patchMesh.uv[local]!;
      const target: [number, number] = [u + offset[0], v + offset[1]];
      let found = false;
      for (const [a, b, c] of hostMesh.triangles) {
        const weights = barycentric(target, hostMesh.uv[a]!, hostMesh.uv[b]!, hostMesh.uv[c]!);
        if (!weights) continue;
        const base = mesh.offsets[attachment.host]!;
        out.push({ vertex: mesh.offsets[attachment.patch]! + local, triangle: [base + a, base + b, base + c], weights });
        found = true;
        break;
      }
      if (!found) missed += 1;
    }
    if (missed) report.error("pattern", `${patch.label}: ${missed} ta tikish nuqtasi ${attachment.host} boʻlagidan tashqariga tushdi.`);
  }
  return out;
}

const PART_REGION: Record<string, keyof typeof REGION_BONES> = {
  torso: "body_torso",
  neck: "body_neck",
  head: "body_head",
  arm_L: "body_arm_L",
  arm_R: "body_arm_R",
  hand_L: "body_hand_L",
  hand_R: "body_hand_R",
  leg_L: "body_leg_L",
  leg_R: "body_leg_R",
};

function vertexNormals(positions: ArrayLike<number>, triangles: readonly (readonly [number, number, number])[]): Float32Array<ArrayBuffer> {
  const normals = new Float32Array(positions.length);
  for (const [a, b, c] of triangles) {
    const ax = positions[a * 3]!;
    const ay = positions[a * 3 + 1]!;
    const az = positions[a * 3 + 2]!;
    const ux = positions[b * 3]! - ax;
    const uy = positions[b * 3 + 1]! - ay;
    const uz = positions[b * 3 + 2]! - az;
    const vx = positions[c * 3]! - ax;
    const vy = positions[c * 3 + 1]! - ay;
    const vz = positions[c * 3 + 2]! - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) {
      normals[v * 3] = normals[v * 3]! + nx;
      normals[v * 3 + 1] = normals[v * 3 + 1]! + ny;
      normals[v * 3 + 2] = normals[v * 3 + 2]! + nz;
    }
  }
  for (let v = 0; v < normals.length / 3; v += 1) {
    const length = Math.hypot(normals[v * 3]!, normals[v * 3 + 1]!, normals[v * 3 + 2]!) || 1;
    normals[v * 3] = normals[v * 3]! / length;
    normals[v * 3 + 1] = normals[v * 3 + 1]! / length;
    normals[v * 3 + 2] = normals[v * 3 + 2]! / length;
  }
  return normals;
}

function neighbourLists(count: number, triangles: readonly (readonly [number, number, number])[]): number[][] {
  const sets = Array.from({ length: count }, () => new Set<number>());
  for (const [a, b, c] of triangles) {
    sets[a]!.add(b).add(c);
    sets[b]!.add(a).add(c);
    sets[c]!.add(a).add(b);
  }
  return sets.map((set) => [...set]);
}

/** The dress form as the occluder: positions, normals, skin. */
function occluderFor(body: Mannequin) {
  const mesh = mannequinMesh(body);
  const triangles: [number, number, number][] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) triangles.push([mesh.indices[i]!, mesh.indices[i + 1]!, mesh.indices[i + 2]!]);
  const count = mesh.positions.length / 3;
  const allowed = Array.from({ length: count }, () => ({}) as Partial<Record<BoneName, number>>);
  for (const part of mesh.parts) {
    const region = PART_REGION[part.name] ?? "body_torso";
    for (let i = part.start; i < part.start + part.count; i += 1) Object.assign(allowed[mesh.indices[i]!]!, mergeAllowed([region]));
  }
  const positions = Float64Array.from(mesh.positions);
  const skin = computeSkin(positions, allowed, neighbourLists(count, triangles), body, 3);
  const normals = vertexNormals(mesh.positions, triangles);
  // The occluder only has to hide the garment's inside and back. Shrunk 1.5 cm inside the
  // dress form, it never pokes through the fabric when the shoulders and arms move, where it
  // would otherwise punch holes in the garment.
  const shrunk = Float32Array.from(mesh.positions, (value, index) => value - normals[index]! * OCCLUDER_INSET);
  // No head: the wearer's own head is cut back in front of the garment from the camera picture
  // (hair and face segmentation). A dress-form head would instead carve the hood behind it into
  // an egg shape that matches nobody's head.
  const head = mesh.parts.find((part) => part.name === "head");
  const indices = head ? [...mesh.indices.slice(0, head.start), ...mesh.indices.slice(head.start + head.count)] : mesh.indices;
  return { positions: shrunk, normals, skin, indices: Uint32Array.from(indices) };
}

function reportMarkdown(report: Report, spec: GarmentSpec, glbBytes: number | null): string {
  const levels = { error: "Xato", warning: "Ogohlantirish", info: "Maʼlumot" } as const;
  const lines = [
    `# ${spec.name}: validatsiya hisoboti (${report.size})`,
    "",
    `- Holat: **${spec.status === "production" ? "production" : "prototip"}**`,
    `- Production uchun tayyor: **${report.productionReady ? "ha" : "yoʻq"}**`,
    `- Xatolar: ${report.findings.filter((finding) => finding.level === "error").length}, ogohlantirishlar: ${report.findings.filter((finding) => finding.level === "warning").length}`,
    glbBytes !== null ? `- GLB hajmi: ${(glbBytes / 1024).toFixed(0)} KB` : "- GLB eksport qilinmadi",
    "",
    "## Koʻrsatkichlar",
    "",
    "| Koʻrsatkich | Qiymat |",
    "|---|---|",
    ...Object.entries(report.metrics).map(([name, value]) => `| ${name} | ${value} |`),
    "",
    "## Topilmalar",
    "",
    ...report.findings.map((finding) => `- **${levels[finding.level]}** (${finding.area}): ${finding.message}`),
    "",
  ];
  return lines.join("\n");
}

const fields = new Map<string, BodyField>();

async function buildOne(spec: GarmentSpec, size: SizeLabel): Promise<{ entry: RegistryEntry | null; report: Report }> {
  const started = Date.now();
  const profile = STANDARD_BODIES[size];
  const body = buildMannequin(profile);
  const report = new ReportBuilder(spec);
  const outDir = path.join(OUT, spec.id);
  await mkdir(outDir, { recursive: true });
  const finish = async (glbBytes: number | null) => {
    const built = report.build(size);
    await writeFile(path.join(outDir, `report-${size}.json`), JSON.stringify(built, null, 2));
    await writeFile(path.join(outDir, `report-${size}.md`), reportMarkdown(built, spec, glbBytes));
    return built;
  };

  checkSpec(report, spec, profile);
  let pattern: Pattern;
  try {
    pattern = DRAFTS[spec.type](spec, size);
  } catch (error) {
    report.error("pattern", error instanceof Error ? error.message : String(error));
    return { entry: null, report: await finish(null) };
  }
  checkPattern(report, pattern, spec);
  await writeFile(path.join(outDir, `pattern-${size}.svg`), patternSvg(pattern, spec.construction.seamAllowanceCm, spec.construction.hemAllowanceCm, spec.name));
  const round = (value: number) => Math.round(value * 100) / 100;
  await writeFile(
    path.join(outDir, `pattern-${size}.json`),
    JSON.stringify(
      {
        garment: pattern.garment,
        size,
        units: "cm",
        pieces: pattern.pieces.map((piece) => ({ name: piece.name, label: piece.label, fabric: piece.fabric, grain: piece.grain, cut: piece.cut, free: piece.free, simulated: piece.simulate === true, edges: piece.edges.map((edge) => ({ name: edge.name, points: edge.points.filter((_, i) => i % 4 === 0 || i === edge.points.length - 1).map(([x, y]) => [round(x), round(y)]) })) })),
        seams: pattern.seams,
        notches: pattern.notches,
        attachments: pattern.attachments,
        derived: Object.fromEntries(Object.entries(pattern.derived).map(([key, value]) => [key, round(value)])),
        assumptions: pattern.assumptions,
      },
      null,
      1,
    ),
  );
  if (report.findings.some((finding) => finding.level === "error" && finding.area !== "spec")) {
    log("  pattern errors: not simulating");
    return { entry: null, report: await finish(null) };
  }

  const main = fabricPreset(spec.fabric.preset);
  const trim = fabricPreset(spec.trimFabric?.preset ?? spec.fabric.preset);
  const fabricOf = (fabric: "main" | "trim" | "lining"): FabricPreset => (fabric === "trim" ? trim : main);
  const mesh = buildMesh(pattern);
  log(`  mesh: ${mesh.vertexCount} vertices`);
  let field = fields.get(size);
  if (!field) {
    field = buildBodyField(body);
    fields.set(size, field);
  }
  const placed = placeGarment(pattern, mesh, body, main.thicknessMm / 1000);

  const pieceIndex = new Int32Array(mesh.vertexCount);
  const uv = new Float64Array(mesh.vertexCount * 2);
  mesh.pieces.forEach((pieceMesh, index) => {
    const offset = mesh.offsets[pieceMesh.piece]!;
    pieceMesh.uv.forEach(([u, v], local) => {
      pieceIndex[offset + local] = index;
      uv[(offset + local) * 2] = u;
      uv[(offset + local) * 2 + 1] = v;
    });
  });
  const pieceFabric = mesh.pieces.map((pieceMesh) => fabricOf(pieceOf(pattern, pieceMesh.piece).fabric));
  const fabrics = mesh.pieces.map((pieceMesh, index) => {
    const preset = pieceFabric[index]!;
    const isMain = pieceOf(pattern, pieceMesh.piece).fabric === "main";
    return { stretchCompliance: preset.stretchCompliance, bendCompliance: preset.bendCompliance, gsm: isMain ? (spec.fabric.weightGsm ?? preset.weightGsm) : preset.weightGsm, thickness: preset.thicknessMm / 1000, damping: preset.damping, friction: preset.friction };
  });
  const inputTriangles = mesh.pieces.flatMap((pieceMesh) => placed.triangles.get(pieceMesh.piece)!);
  const result = simulateCloth(
    { positions: placed.positions, triangles: inputTriangles, uv, piece: pieceIndex, fabrics, seams: mesh.seams.flatMap((seam) => seam.pairs), attachments: attachmentsFor(pattern, mesh, report), field },
    {
      log: (line) => log(`  ${line}`),
      // A hood is sewn up over the head, then folded back and down onto the shoulders.
      fold: pattern.pieces.some((piece) => piece.region === "hood" && piece.simulate === true)
        ? { particles: (original) => pieceOf(pattern, mesh.pieces[pieceIndex[original]!]!.piece).region === "hood", frames: 40, acceleration: [0, -6, -10] }
        : undefined,
    },
  );

  const count = result.sources.length;
  const pieceOfWelded = (v: number) => [...new Set(result.sources[v]!.map((source) => pieceIndex[source]!))];

  // A patch lies on its host one fabric thickness out. The particles keep it there, but at 2 cm
  // spacing the two surfaces still cross between particles, so the patch is lifted a few
  // millimetres away from the body to render above its host without flicker.
  const patchPieces = new Set(mesh.pieces.map((pieceMesh, index) => (pieceOf(pattern, pieceMesh.piece).placement.kind === "patch" ? index : -1)).filter((index) => index >= 0));
  if (patchPieces.size) {
    const lift = main.thicknessMm / 1000 + 0.002;
    for (let v = 0; v < count; v += 1) {
      if (!pieceOfWelded(v).every((piece) => patchPieces.has(piece))) continue;
      const p: [number, number, number] = [result.positions[v * 3]!, result.positions[v * 3 + 1]!, result.positions[v * 3 + 2]!];
      const { normal } = field.sample(p);
      result.positions[v * 3] = p[0] + normal[0] * lift;
      result.positions[v * 3 + 1] = p[1] + normal[1] * lift;
      result.positions[v * 3 + 2] = p[2] + normal[2] * lift;
    }
  }
  const stretch: { ratio: number; allowed: number; piece: string }[] = [];
  const seenEdges = new Set<string>();
  for (const [a, b, c] of result.triangles) {
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = p < q ? `${p}_${q}` : `${q}_${p}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      let rest = Infinity;
      let piece = -1;
      for (const sa of result.sources[p]!) {
        for (const sb of result.sources[q]!) {
          if (pieceIndex[sa] !== pieceIndex[sb]) continue;
          const d = Math.hypot(uv[sa * 2]! - uv[sb * 2]!, uv[sa * 2 + 1]! - uv[sb * 2 + 1]!) / 100;
          if (d < rest) {
            rest = d;
            piece = pieceIndex[sa]!;
          }
        }
      }
      if (!Number.isFinite(rest) || rest <= 0) continue;
      const length = Math.hypot(result.positions[p * 3]! - result.positions[q * 3]!, result.positions[p * 3 + 1]! - result.positions[q * 3 + 1]!, result.positions[p * 3 + 2]! - result.positions[q * 3 + 2]!);
      stretch.push({ ratio: length / rest, allowed: pieceFabric[piece]!.maxStretch, piece: mesh.pieces[piece]!.piece });
    }
  }
  checkMesh(report, {
    positions: result.positions,
    triangles: result.triangles,
    bodyDistance: (v) => field.distance([result.positions[v * 3]!, result.positions[v * 3 + 1]!, result.positions[v * 3 + 2]!]),
    stretch,
    seamGapBeforeWeld: result.stats.maxSeamGapBeforeWeld,
    simulationMs: result.stats.milliseconds,
  });

  // Skin: each welded vertex may follow the bones of every piece it belongs to.
  const regionOf = (piece: number): SkinRegion => pieceOf(pattern, mesh.pieces[piece]!.piece).region;
  const allowed = Array.from({ length: count }, (_, v) => mergeAllowed(pieceOfWelded(v).map(regionOf)));
  const garmentNeighbours = neighbourLists(count, result.triangles);
  const skin = computeSkin(result.positions, allowed, garmentNeighbours, body);
  checkSkin(report, skin.joints, skin.weights, MAX_INFLUENCES);
  const normals = vertexNormals(result.positions, result.triangles);
  const occlusion = bakeOcclusion(result.positions, normals, garmentNeighbours, field);
  report.metric("meanOcclusion", occlusion.reduce((sum, value) => sum + value, 0) / Math.max(1, occlusion.length));

  // Render vertices: one per original pattern vertex, so every piece keeps its own UVs at a seam.
  const primitives: ExportPrimitive[] = [];
  for (const fabricKind of ["main", "trim"] as const) {
    const remapRender = new Map<number, number>();
    const positions: number[] = [];
    const vertexNormalsOut: number[] = [];
    const uvCm: number[] = [];
    const joints: number[] = [];
    const weights: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    result.triangles.forEach((triangle, t) => {
      const source = inputTriangles[result.triangleSource[t]!]!;
      const piece = pieceIndex[source[0]]!;
      if (pieceOf(pattern, mesh.pieces[piece]!.piece).fabric !== fabricKind) return;
      triangle.forEach((welded, corner) => {
        const original = source[corner]!;
        let index = remapRender.get(original);
        if (index === undefined) {
          index = positions.length / 3;
          remapRender.set(original, index);
          positions.push(result.positions[welded * 3]!, result.positions[welded * 3 + 1]!, result.positions[welded * 3 + 2]!);
          vertexNormalsOut.push(normals[welded * 3]!, normals[welded * 3 + 1]!, normals[welded * 3 + 2]!);
          uvCm.push(uv[original * 2]!, uv[original * 2 + 1]!);
          const shade = occlusion[welded]!;
          colors.push(shade, shade, shade);
          for (let k = 0; k < MAX_INFLUENCES; k += 1) {
            joints.push(skin.joints[welded * MAX_INFLUENCES + k]!);
            weights.push(skin.weights[welded * MAX_INFLUENCES + k]!);
          }
        }
        indices.push(index);
      });
    });
    if (!indices.length) continue;
    primitives.push({
      name: fabricKind,
      fabric: fabricKind === "trim" ? trim : main,
      color: spec.colors[0]!.hex,
      positions: Float32Array.from(positions),
      normals: Float32Array.from(vertexNormalsOut),
      uvCm: Float32Array.from(uvCm),
      skin: { joints: Uint16Array.from(joints), weights: Float32Array.from(weights) },
      occlusion: Float32Array.from(colors),
      indices: Uint32Array.from(indices),
    });
  }

  const sized = measurementsFor(spec, size);
  const exported = await exportGarment({
    id: spec.id,
    joints: body.joints,
    primitives,
    occluder: occluderFor(body),
    extras: { garment: spec.id, name: spec.name, type: spec.type, size, status: spec.status, colors: spec.colors, fabric: spec.fabric.preset },
  });

  // Read the file back the way a loader will, and check what it holds.
  const document = await readGarment(exported.glb);
  const skins = document.getRoot().listSkins();
  const names = skins[0]?.listJoints().map((joint) => joint.getName()) ?? [];
  if (skins.length !== 1 || names.join(",") !== BONES.join(",")) report.error("export", `GLB skeleti rig'ga mos emas: ${names.join(", ")}.`);
  const garmentNode = document.getRoot().listNodes().find((node) => node.getName() === "garment");
  if (!garmentNode?.getMesh()) report.error("export", "GLB'da kiyim mesh'i yoʻq.");
  let minY = Infinity;
  let maxY = -Infinity;
  for (let v = 0; v < count; v += 1) {
    minY = Math.min(minY, result.positions[v * 3 + 1]!);
    maxY = Math.max(maxY, result.positions[v * 3 + 1]!);
  }
  report.metric("garmentHeightM", maxY - minY);
  if (maxY - minY < 0.3 || maxY - minY > 1.4) report.error("export", `Kiyim balandligi ${(maxY - minY).toFixed(2)} m: masshtab notoʻgʻri.`);
  const frontPiece = mesh.pieces.findIndex((piece) => piece.piece === "front");
  const backPiece = mesh.pieces.findIndex((piece) => piece.piece === "back");
  if (frontPiece >= 0 && backPiece >= 0) {
    const meanZ = (piece: number) => {
      let sum = 0;
      let n = 0;
      for (let v = 0; v < count; v += 1) {
        if (pieceOfWelded(v).length === 1 && pieceOfWelded(v)[0] === piece) {
          sum += result.positions[v * 3 + 2]!;
          n += 1;
        }
      }
      return sum / Math.max(1, n);
    };
    if (meanZ(frontPiece) <= meanZ(backPiece)) report.error("export", "Old boʻlak orqa boʻlakdan oldinda emas: yoʻnalish notoʻgʻri.");
  }
  report.metric("glbKilobytes", exported.glb.byteLength / 1024);
  if (exported.glb.byteLength > 4 * 1024 * 1024) report.warn("export", `GLB ${(exported.glb.byteLength / 1048576).toFixed(1)} MB: try-on uchun ogʻir.`);
  report.metric("buildSeconds", (Date.now() - started) / 1000);

  const built = await finish(exported.glb.byteLength);
  const errors = built.findings.filter((finding) => finding.level === "error").length;
  if (errors && spec.status === "production") {
    log(`  ${errors} errors: a production garment is not exported with errors`);
    return { entry: null, report: built };
  }
  await mkdir(PUBLIC, { recursive: true });
  const fileName = size === spec.baseSize ? `${spec.id}.glb` : `${spec.id}-${size}.glb`;
  await writeFile(path.join(PUBLIC, fileName), exported.glb);

  const entry: RegistryEntry = {
    id: spec.id,
    productHandle: spec.productHandle,
    name: spec.name,
    type: spec.type,
    status: spec.status,
    fit: spec.fit,
    baseSize: size,
    fabric: { preset: main.id, label: main.label, weightGsm: spec.fabric.weightGsm ?? main.weightGsm, composition: spec.fabric.composition },
    model: { url: `/media/garments/${fileName}`, bytes: exported.glb.byteLength, triangles: exported.triangles, vertices: exported.vertices },
    pattern: { svg: `garments/out/${spec.id}/pattern-${size}.svg`, pieces: pattern.pieces.length, seams: pattern.seams.length },
    colors: spec.colors,
    measurements: Object.fromEntries(
      (Object.keys(spec.measurements) as MeasurementKey[]).map((key) => [key, { cm: Math.round((sized[key] ?? 0) * 10) / 10, source: spec.measurements[key]!.source }]),
    ),
    rig: { type: RIG.type, version: RIG.version, aPoseDegrees: RIG.aPoseDegrees },
    validation: { errors, warnings: built.findings.filter((finding) => finding.level === "warning").length, productionReady: built.productionReady },
    builtAt: new Date().toISOString(),
  };
  return { entry, report: built };
}

async function main() {
  const args = process.argv.slice(2);
  const sizeFlag = args.indexOf("--size");
  const size = sizeFlag >= 0 ? (args[sizeFlag + 1] as SizeLabel) : null;
  if (size && !SIZES.includes(size)) throw new Error(`--size must be one of ${SIZES.join(", ")}`);
  const named = args.filter((arg, index) => !arg.startsWith("--") && !(sizeFlag >= 0 && index === sizeFlag + 1));
  const available = (await readdir(SPECS)).filter((file) => file.endsWith(".json")).map((file) => file.replace(/\.json$/, ""));
  const ids = named.length === 0 || named.includes("all") ? available : named;
  if (!ids.length) throw new Error("No specs in garments/specs");

  const registry = JSON.parse(await readFile(REGISTRY, "utf8")) as Registry;
  let failed = 0;
  for (const id of ids) {
    if (!available.includes(id)) throw new Error(`No spec garments/specs/${id}.json`);
    const spec = garmentSpecSchema.parse(JSON.parse(await readFile(path.join(SPECS, `${id}.json`), "utf8")));
    const chosen = size ?? spec.baseSize;
    log(`\n${spec.name} (${spec.type}, ${chosen})`);
    const { entry, report } = await buildOne(spec, chosen);
    const errors = report.findings.filter((finding) => finding.level === "error");
    const warnings = report.findings.filter((finding) => finding.level === "warning");
    for (const finding of [...errors, ...warnings]) log(`  ${finding.level === "error" ? "ERROR" : "warn "} [${finding.area}] ${finding.message}`);
    log(`  ${entry ? `exported ${entry.model.url} (${(entry.model.bytes / 1024).toFixed(0)} KB, ${entry.model.triangles} triangles)` : "not exported"}; ${errors.length} errors, ${warnings.length} warnings; production-ready: ${report.productionReady ? "yes" : "no"}`);
    if (!entry) failed += 1;
    if (entry && chosen === spec.baseSize) {
      registry.garments = [...registry.garments.filter((existing) => existing.id !== entry.id), entry].sort((a, b) => a.id.localeCompare(b.id));
    }
  }
  await writeFile(REGISTRY, `${JSON.stringify(registry, null, 2)}\n`);
  log(`\nregistry: ${registry.garments.length} garments`);
  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
