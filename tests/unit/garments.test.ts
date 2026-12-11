import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BONES, STANDARD_BODIES } from "@/lib/garments/body";
import { FABRICS, fabricPreset } from "@/lib/garments/fabrics";
import { fitForEase } from "@/lib/garments/fit";
import { registry } from "@/lib/garments/registry";
import type { GarmentSpec } from "@/lib/garments/spec";
import { estimatedMeasurements, garmentSpecSchema, measurementsFor, missingMeasurements, REQUIRED_MEASUREMENTS } from "@/lib/garments/spec";
import { DRAFTS } from "../../tools/garments/drafts";
import { readGarment } from "../../tools/garments/export";
import { buildMannequin, insideTorso, superellipsePerimeter } from "../../tools/garments/mannequin";
import { buildMesh } from "../../tools/garments/mesh";
import { outline, pathLength, signedArea } from "../../tools/garments/pattern";
import type { BodyField } from "../../tools/garments/sdf";
import { computeSkin, mergeAllowed } from "../../tools/garments/skin";
import { orientConsistently, simulateCloth } from "../../tools/garments/solver";
import { checkPattern, checkSpec, ReportBuilder } from "../../tools/garments/validate";

const spec = (id: string): GarmentSpec => garmentSpecSchema.parse(JSON.parse(readFileSync(path.join("garments", "specs", `${id}.json`), "utf8")));
const tee = spec("cut-line-futbolka");
const hoodie = spec("noir-oversize-hudi");

describe("measurement specs", () => {
  it("parse, and hold every measurement their type requires", () => {
    for (const garment of [tee, hoodie]) expect(missingMeasurements(garment)).toEqual([]);
  });

  it("say which numbers are estimates, so a prototype stays a prototype", () => {
    expect(tee.status).toBe("prototype");
    expect(estimatedMeasurements(tee)).toContain("neckWidth");
    expect(estimatedMeasurements(tee)).not.toContain("chestCircumference");
  });

  it("grade by the spec's rules, not by scaling", () => {
    const m = measurementsFor(tee, "M");
    const xl = measurementsFor(tee, "XL");
    expect(xl.chestCircumference! - m.chestCircumference!).toBe(12);
    expect(xl.totalLength! - m.totalLength!).toBe(4);
    expect(xl.neckbandHeight).toBe(m.neckbandHeight);
  });

  it("refuse unknown fields and impossible values", () => {
    expect(garmentSpecSchema.safeParse({ ...tee, extra: 1 }).success).toBe(false);
    expect(garmentSpecSchema.safeParse({ ...tee, measurements: { ...tee.measurements, chestCircumference: { cm: -4, source: "measured" } } }).success).toBe(false);
  });

  it("know the bomber's measurements even though it has no draft yet", () => {
    expect(REQUIRED_MEASUREMENTS.bomber).toContain("zipperLength");
    expect(() => DRAFTS.bomber(tee, "M")).toThrow(/No pattern draft/);
  });
});

describe("fabrics and fit", () => {
  it("label every preset approximate", () => {
    for (const fabric of Object.values(FABRICS)) expect(fabric.source).toBe("approximate");
    expect(() => fabricPreset("silk")).toThrow(/Unknown fabric/);
  });

  it("read ease into a fit by garment type", () => {
    expect(fitForEase("tshirt", 12)).toBe("regular");
    expect(fitForEase("hoodie", 30)).toBe("oversized");
    expect(fitForEase("tshirt", 4)).toBe("slim");
  });
});

describe("patterns", () => {
  const drafts = [DRAFTS.tshirt(tee, "M"), DRAFTS.hoodie(hoodie, "M")];

  it("draw every piece counter-clockwise and closed", () => {
    for (const pattern of drafts) for (const piece of pattern.pieces) expect(signedArea(outline(piece))).toBeGreaterThan(0);
  });

  it("make both sides of every plain seam the same length", () => {
    for (const pattern of drafts) {
      for (const seam of pattern.seams.filter((entry) => entry.kind === "seam")) {
        expect(Math.abs(pathLength(pattern, seam.a) - pathLength(pattern, seam.b)), seam.name).toBeLessThan(0.05);
      }
    }
  });

  it("solve the sleeve cap to its armhole", () => {
    const pattern = drafts[0]!;
    const cap = pattern.seams.find((seam) => seam.name === "Chap yeng kallagi (old)")!;
    expect(pathLength(pattern, cap.b)).toBeCloseTo(pathLength(pattern, cap.a), 1);
  });

  it("stretch each rib by the spec's ratio", () => {
    for (const pattern of drafts) {
      for (const seam of pattern.seams.filter((entry) => entry.kind === "rib")) {
        expect(pathLength(pattern, seam.b) / pathLength(pattern, seam.a)).toBeCloseTo(0.85, 1);
      }
    }
  });

  it("reproduce the spec's measurements", () => {
    const [tPattern, hPattern] = drafts;
    expect(tPattern!.derived.chestCircumference).toBeCloseTo(110, 1);
    expect(tPattern!.derived.shoulderWidth).toBeCloseTo(48, 3);
    expect(hPattern!.derived.totalLength).toBeCloseTo(70, 3);
    expect(hPattern!.derived.hemCircumference).toBeCloseTo(104, 1);
  });

  it("join the hood to exactly half the neckline on each side", () => {
    const pattern = drafts[1]!;
    for (const name of ["Kapyushon, chap old yoqa", "Kapyushon, chap orqa yoqa"]) {
      const seam = pattern.seams.find((entry) => entry.name === name)!;
      expect(pathLength(pattern, seam.a)).toBeCloseTo(pathLength(pattern, seam.b), 2);
    }
  });

  it("pass their own validation", () => {
    for (const [pattern, garment] of [
      [drafts[0]!, tee],
      [drafts[1]!, hoodie],
    ] as const) {
      const report = new ReportBuilder(garment);
      checkPattern(report, pattern, garment);
      expect(report.findings.filter((finding) => finding.level === "error")).toEqual([]);
    }
  });
});

describe("meshes", () => {
  it("pair every seam point to a point on the other side, and keep every piece", () => {
    const pattern = DRAFTS.hoodie(hoodie, "M");
    const mesh = buildMesh(pattern);
    expect(mesh.pieces.map((piece) => piece.piece)).not.toContain("hood_L_lining");
    for (const seam of mesh.seams) {
      expect(seam.pairs.length).toBeGreaterThan(1);
      for (const [a, b] of seam.pairs) expect(a).not.toBe(b);
    }
    const rib = mesh.pieces.find((piece) => piece.piece === "waistband")!;
    // Narrow pieces get a finer mesh: at least three rows across.
    expect(new Set(rib.uv.map(([, y]) => y.toFixed(2))).size).toBeGreaterThanOrEqual(4);
  });
});

describe("mannequin", () => {
  it("has the profile's girths at its measured heights", () => {
    const body = buildMannequin(STANDARD_BODIES.M);
    const chest = body.sections.find((section) => Math.abs(section.y - body.marks.yChest) < 1e-9)!;
    expect(superellipsePerimeter(chest.a, chest.b, chest.n) * 100).toBeCloseTo(98, 0);
    const waist = body.sections.find((section) => Math.abs(section.y - body.marks.yWaist) < 1e-9)!;
    expect(superellipsePerimeter(waist.a, waist.b, waist.n) * 100).toBeCloseTo(84, 0);
    expect(insideTorso(body.sections, [0, body.marks.yChest, 0])).toBe(true);
    expect(insideTorso(body.sections, [0.4, body.marks.yChest, 0])).toBe(false);
  });

  it("grows with the size", () => {
    expect(buildMannequin(STANDARD_BODIES.XL).joints.upper_arm_L[0]).toBeGreaterThan(buildMannequin(STANDARD_BODIES.S).joints.upper_arm_L[0]);
  });
});

describe("cloth solver", () => {
  // A sphere of radius 0.15 m at the origin stands in for the body.
  const sphere: BodyField = {
    distance: (p) => Math.hypot(p[0], p[1], p[2]) - 0.15,
    sample: (p) => {
      const length = Math.hypot(p[0], p[1], p[2]) || 1;
      return { distance: length - 0.15, normal: [p[0] / length, p[1] / length, p[2] / length] };
    },
    setHead: () => undefined,
  };
  /** Two 10 × 10 cm squares side by side, 2 cm apart, the facing edges to be sewn. */
  function twoSquares() {
    const n = 6;
    const positions: number[] = [];
    const uv: number[] = [];
    const piece: number[] = [];
    const triangles: [number, number, number][] = [];
    for (let p = 0; p < 2; p += 1) {
      const base = positions.length / 3;
      for (let j = 0; j < n; j += 1) {
        for (let i = 0; i < n; i += 1) {
          const u = (i / (n - 1)) * 10;
          const v = (j / (n - 1)) * 10;
          positions.push((p === 0 ? -0.11 : 0.01) + u / 100, 0.2, -0.05 + v / 100);
          uv.push(u, v);
          piece.push(p);
        }
      }
      for (let j = 0; j < n - 1; j += 1) {
        for (let i = 0; i < n - 1; i += 1) {
          const a = base + j * n + i;
          triangles.push([a, a + 1, a + n + 1], [a, a + n + 1, a + n]);
        }
      }
    }
    const seams: [number, number][] = Array.from({ length: n }, (_, j) => [j * n + (n - 1), n * n + j * n] as [number, number]);
    const fabric = { stretchCompliance: 4e-5, bendCompliance: 0.1, gsm: 240, thickness: 0.0008, damping: 0.25, friction: 0.45 };
    return { positions: Float64Array.from(positions), uv: Float64Array.from(uv), piece: Int32Array.from(piece), triangles, seams, fabrics: [fabric, fabric] };
  }

  it("sews the seam closed, welds it and drapes without entering the body", () => {
    const input = twoSquares();
    const result = simulateCloth({ ...input, attachments: [], field: sphere }, { sewFrames: 60, drapeFrames: 60 });
    expect(result.sources.length).toBe(2 * 36 - 6);
    expect(result.stats.maxSeamGapBeforeWeld).toBeLessThan(0.003);
    for (let v = 0; v < result.sources.length; v += 1) {
      const p: [number, number, number] = [result.positions[v * 3]!, result.positions[v * 3 + 1]!, result.positions[v * 3 + 2]!];
      expect(Number.isFinite(p[0])).toBe(true);
      expect(sphere.distance(p)).toBeGreaterThan(-0.001);
    }
    // Gravity pulled it down onto the sphere.
    const lowest = Math.min(...Array.from({ length: result.sources.length }, (_, v) => result.positions[v * 3 + 1]!));
    expect(lowest).toBeLessThan(0.15);
  });

  it("orients a mesh so neighbours agree", () => {
    const triangles: [number, number, number][] = [
      [0, 1, 2],
      [1, 2, 3],
    ];
    const flipped = orientConsistently(triangles, Int32Array.from([0, 0, 0, 0]), [[0], [1], [2], [3]]);
    expect(flipped).toBe(1);
    expect(triangles[1]).toEqual([1, 3, 2]);
  });
});

describe("skinning", () => {
  it("binds a sleeve only to its arm, weights summing to one", () => {
    const body = buildMannequin(STANDARD_BODIES.M);
    const elbow = body.joints.forearm_L;
    const positions = Float64Array.from([...elbow, ...body.joints.chest]);
    const skin = computeSkin(positions, [mergeAllowed(["sleeve_L"]), mergeAllowed(["torso"])], [[], []], body, 0);
    const bones = (v: number) => Array.from(skin.joints.slice(v * 4, v * 4 + 4)).filter((_, k) => skin.weights[v * 4 + k]! > 0).map((index) => BONES[index]);
    expect(bones(0)).toContain("forearm_L");
    expect(bones(0)).not.toContain("spine");
    expect(bones(1)).not.toContain("forearm_L");
    for (const v of [0, 1]) expect(skin.weights.slice(v * 4, v * 4 + 4).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
  });
});

describe("validation", () => {
  it("refuses a production claim built on estimates", () => {
    const report = new ReportBuilder({ ...tee, status: "production" });
    checkSpec(report, { ...tee, status: "production" }, STANDARD_BODIES.M);
    expect(report.findings.some((finding) => finding.level === "error" && /Production/.test(finding.message))).toBe(true);
    expect(report.build("M").productionReady).toBe(false);
  });

  it("says when the declared fit does not match the ease", () => {
    const report = new ReportBuilder(hoodie);
    checkSpec(report, hoodie, STANDARD_BODIES.M);
    expect(report.findings.some((finding) => finding.level === "warning" && /oversized/.test(finding.message))).toBe(true);
  });
});

describe("built garments", () => {
  it("are in the registry with their GLB, rig and honest status", async () => {
    expect(registry.garments.map((entry) => entry.id).sort()).toEqual(["cut-line-futbolka", "noir-oversize-hudi"]);
    for (const entry of registry.garments) {
      const file = path.join("public", entry.model.url);
      expect(existsSync(file), file).toBe(true);
      expect(entry.status).toBe("prototype");
      expect(entry.validation.productionReady).toBe(false);
      expect(entry.validation.errors).toBe(0);
      const document = await readGarment(new Uint8Array(readFileSync(file)));
      const skins = document.getRoot().listSkins();
      expect(skins).toHaveLength(1);
      expect(skins[0]!.listJoints().map((joint) => joint.getName())).toEqual([...BONES]);
      const nodes = document.getRoot().listNodes();
      expect(nodes.find((node) => node.getName() === "body_occluder")?.getExtras()).toMatchObject({ role: "occluder" });
      const materials = document.getRoot().listMaterials().map((material) => material.getName());
      expect(materials).toContain(entry.fabric.preset);
      expect(document.getRoot().listMaterials().find((material) => material.getName() === entry.fabric.preset)?.getNormalTexture()).not.toBeNull();
    }
  });

  it("carry a whole set of values for every vertex, and real shading in their vertex colours", async () => {
    for (const entry of registry.garments) {
      const document = await readGarment(new Uint8Array(readFileSync(path.join("public", entry.model.url))));
      const garment = document.getRoot().listNodes().find((node) => node.getName() === "garment")!.getMesh()!;
      for (const primitive of garment.listPrimitives()) {
        const count = primitive.getAttribute("POSITION")!.getCount();
        for (const name of primitive.listSemantics()) expect(primitive.getAttribute(name)!.getCount(), `${entry.id} ${name}`).toBe(count);
      }
      // These multiply the fabric colour: 0 paints the garment black whatever its colour, 1 everywhere is no shading.
      const shades = garment.listPrimitives().flatMap((primitive) => [...primitive.getAttribute("COLOR_0")!.getArray()!]);
      const darkest = shades.reduce((low, shade) => Math.min(low, shade), 1);
      const lightest = shades.reduce((high, shade) => Math.max(high, shade), 0);
      expect(darkest, entry.id).toBeGreaterThan(0);
      expect(darkest, entry.id).toBeLessThan(lightest * 0.9);
    }
  });
});
