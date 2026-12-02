import { measurementsFor } from "../../../src/lib/garments/spec";
import type { Draft, Edge, Pattern, Piece } from "../pattern";
import { chain, cubic, line, pointAtLength, polylineLength, require, solveIncreasing, widthAt } from "../pattern";
import type { Vec2 } from "../vec";
import { dist2 } from "../vec";
import { bodyPanel, ribPiece, sleevePiece } from "./blocks";
import { SHOULDER_DROP_CM, sleeveSeams, WAIST_BELOW_HPS_CM } from "./tshirt";

/** Splits a polyline at a length along it: the part before and the part after. */
function splitAt(points: readonly Vec2[], length: number): [Vec2[], Vec2[]] {
  const cut = pointAtLength(points, length);
  const before: Vec2[] = [];
  const after: Vec2[] = [cut];
  let walked = 0;
  let passed = false;
  for (let i = 0; i < points.length; i += 1) {
    if (i > 0) walked += dist2(points[i - 1]!, points[i]!);
    if (!passed && walked < length) before.push(points[i]!);
    else {
      passed = true;
      if (dist2(points[i]!, cut) > 1e-6) after.push(points[i]!);
    }
  }
  before.push(cut);
  return [before, after];
}

/**
 * One side of a two-piece hood, drafted in its own side view: u from the face edge (0) toward the
 * back, v up from the neck seam. The neck edge's length is solved to half the body's neckline, so
 * the hood sews onto the neck exactly; a notch marks where the shoulder seam meets it.
 */
function hoodPanel(name: "hood_L" | "hood_R", label: string, height: number, depth: number, neckFront: number, neckBack: number, simulate: Piece["simulate"], fabric: Piece["fabric"]): Piece {
  const neckLength = neckFront + neckBack;
  const neckCurve = (span: number) => cubic([0, 0], [span * 0.35, -1.6], [span * 0.72, -0.6], [span, 2]);
  const span = solveIncreasing((value) => polylineLength(neckCurve(value)), neckLength, 5, 80);
  const neck = neckCurve(span);
  const [neckFrontPoints, neckBackPoints] = splitAt(neck, neckFront);
  const back = chain(
    cubic([span, 2], [span + (depth - span) * 0.9, 2 + height * 0.05], [depth, height * 0.24], [depth, height * 0.42]),
    cubic([depth, height * 0.42], [depth, height * 0.76], [depth * 0.8, height], [depth * 0.5, height]),
    cubic([depth * 0.5, height], [depth * 0.3, height], [depth * 0.12, height - 0.6], [depth * 0.06, height - 3]),
  );
  const face = cubic([depth * 0.06, height - 3], [-0.5, height * 0.66], [-0.5, height * 0.33], [0, 0]);
  const edges: Edge[] = [
    { name: "neck_front", points: neckFrontPoints },
    { name: "neck_back", points: neckBackPoints },
    { name: "back", points: back },
    { name: "face", points: face },
  ];
  return {
    name,
    label,
    edges,
    fabric,
    grain: 90,
    cut: { count: 1, mirrored: name === "hood_R" },
    free: ["face"],
    region: "hood",
    placement: { kind: "hood", side: name === "hood_L" ? "L" : "R" },
    simulate,
  };
}

/**
 * A pullover hoodie: front and back cut to the waistband, set sleeves gathered into rib cuffs, a
 * rib waistband, a two-piece hood (with its lining as pattern pieces), and a kangaroo pocket whose
 * top and bottom are stitched to the front and whose sides are the hand openings.
 */
export const draftHoodie: Draft = (spec, size) => {
  const m = require(measurementsFor(spec, size), [
    "totalLength",
    "chestCircumference",
    "waistCircumference",
    "hemCircumference",
    "shoulderWidth",
    "neckWidth",
    "frontNeckDepth",
    "backNeckDepth",
    "armholeDepth",
    "sleeveLength",
    "upperArmCircumference",
    "elbowCircumference",
    "cuffCircumference",
    "cuffHeight",
    "waistbandCircumference",
    "waistbandHeight",
    "hoodHeight",
    "hoodDepth",
    "pocketWidth",
    "pocketTopWidth",
    "pocketHeight",
    "pocketPosition",
  ]);
  const rib = spec.construction.ribRatio;
  const bodyLength = m.totalLength - m.waistbandHeight;
  const block = {
    length: bodyLength,
    chest: m.chestCircumference,
    waist: m.waistCircumference,
    hem: m.hemCircumference,
    shoulderWidth: m.shoulderWidth,
    neckWidth: m.neckWidth,
    armholeDepth: m.armholeDepth,
    shoulderDrop: SHOULDER_DROP_CM,
    waistBelowHps: WAIST_BELOW_HPS_CM,
  };
  const front = bodyPanel("front", "Old boʻlak (buklamda bichiladi)", { ...block, neckDepth: m.frontNeckDepth });
  const back = bodyPanel("back", "Orqa boʻlak (buklamda bichiladi)", { ...block, neckDepth: m.backNeckDepth });

  // The sleeve is gathered into the cuff: its end is the cuff's relaxed width over the rib ratio.
  const sleeveLength = m.sleeveLength - m.cuffHeight;
  const sleeveBlock = {
    length: sleeveLength,
    upperArm: m.upperArmCircumference,
    end: m.cuffCircumference / rib,
    elbow: m.elbowCircumference,
    capFront: front.armholeLength,
    capBack: back.armholeLength,
  };
  const sleeveL = sleevePiece("sleeve_L", "Chap yeng", sleeveBlock, { kind: "sleeve", arm: "L", capY: sleeveLength }, "sleeve_L");
  const sleeveR = sleevePiece("sleeve_R", "Oʻng yeng", sleeveBlock, { kind: "sleeve", arm: "R", capY: sleeveLength }, "sleeve_R");

  const cuff = (side: "L" | "R") =>
    ribPiece(`cuff_${side}`, side === "L" ? "Chap manjet (rezinka)" : "Oʻng manjet (rezinka)", m.cuffCircumference, m.cuffHeight, ["bottom"], `cuff_${side}`, {
      kind: "ring",
      around: side === "L" ? "wrist_L" : "wrist_R",
      seamY: m.cuffHeight,
      frontX: m.cuffCircumference / 2,
    });

  const waistband = ribPiece("waistband", "Belbogʻ (rezinka)", m.waistbandCircumference, m.waistbandHeight, ["bottom"], "hem", {
    kind: "ring",
    around: "hip",
    seamY: m.waistbandHeight,
    frontX: m.waistbandCircumference / 4,
  });

  const hood = (name: "hood_L" | "hood_R", label: string) => hoodPanel(name, label, m.hoodHeight, m.hoodDepth, front.neckHalfLength, back.neckHalfLength, true, "main");
  const lining = (name: "hood_L" | "hood_R", label: string): Piece => ({
    ...hoodPanel(name, label, m.hoodHeight, m.hoodDepth, front.neckHalfLength, back.neckHalfLength, { reason: "Astar 3D'da alohida qatlam sifatida simulyatsiya qilinmaydi: kapyushon bitta qalinroq qatlam." }, "lining"),
    name: `${name}_lining`,
  });

  const pocketBottom = m.pocketWidth / 2;
  const pocketTop = m.pocketTopWidth / 2;
  const pocket: Piece = {
    name: "pocket",
    label: "Kenguru choʻntak",
    edges: [
      { name: "bottom", points: line([-pocketBottom, 0], [pocketBottom, 0]) },
      { name: "opening_L", points: cubic([pocketBottom, 0], [pocketBottom - 1, m.pocketHeight * 0.45], [pocketTop + 2.5, m.pocketHeight * 0.85], [pocketTop, m.pocketHeight]) },
      { name: "top", points: line([pocketTop, m.pocketHeight], [-pocketTop, m.pocketHeight]) },
      { name: "opening_R", points: cubic([-pocketTop, m.pocketHeight], [-pocketTop - 2.5, m.pocketHeight * 0.85], [-pocketBottom + 1, m.pocketHeight * 0.45], [-pocketBottom, 0]) },
    ],
    fabric: "main",
    grain: 90,
    cut: { count: 1, mirrored: false },
    free: ["opening_L", "opening_R"],
    region: "torso",
    placement: { kind: "patch", host: "front", offset: [0, m.pocketPosition] },
    simulate: true,
  };

  const pattern: Pattern = {
    garment: spec.id,
    size,
    pieces: [
      front.piece,
      back.piece,
      sleeveL.piece,
      sleeveR.piece,
      cuff("L"),
      cuff("R"),
      waistband,
      hood("hood_L", "Kapyushon, chap boʻlak"),
      hood("hood_R", "Kapyushon, oʻng boʻlak"),
      lining("hood_L", "Kapyushon astari, chap"),
      lining("hood_R", "Kapyushon astari, oʻng"),
      pocket,
    ],
    seams: [
      { name: "Chap yon chok", kind: "seam", a: [{ piece: "front", edge: "side_L" }], b: [{ piece: "back", edge: "side_L" }] },
      { name: "Oʻng yon chok", kind: "seam", a: [{ piece: "front", edge: "side_R" }], b: [{ piece: "back", edge: "side_R" }] },
      { name: "Chap yelka choki", kind: "seam", a: [{ piece: "front", edge: "shoulder_L" }], b: [{ piece: "back", edge: "shoulder_L" }] },
      { name: "Oʻng yelka choki", kind: "seam", a: [{ piece: "front", edge: "shoulder_R" }], b: [{ piece: "back", edge: "shoulder_R" }] },
      ...sleeveSeams(),
      { name: "Chap manjet", kind: "rib", a: [{ piece: "sleeve_L", edge: "hem" }], b: [{ piece: "cuff_L", edge: "top", reversed: true }] },
      { name: "Oʻng manjet", kind: "rib", a: [{ piece: "sleeve_R", edge: "hem" }], b: [{ piece: "cuff_R", edge: "top", reversed: true }] },
      { name: "Chap manjet choki", kind: "seam", a: [{ piece: "cuff_L", edge: "end_B" }], b: [{ piece: "cuff_L", edge: "end_A", reversed: true }] },
      { name: "Oʻng manjet choki", kind: "seam", a: [{ piece: "cuff_R", edge: "end_B" }], b: [{ piece: "cuff_R", edge: "end_A", reversed: true }] },
      {
        name: "Belbogʻ",
        kind: "rib",
        a: [
          { piece: "front", edge: "hem", reversed: true },
          { piece: "back", edge: "hem" },
        ],
        b: [{ piece: "waistband", edge: "top", reversed: true }],
      },
      { name: "Belbogʻ choki", kind: "seam", a: [{ piece: "waistband", edge: "end_B" }], b: [{ piece: "waistband", edge: "end_A", reversed: true }] },
      { name: "Kapyushon markaziy choki", kind: "seam", a: [{ piece: "hood_L", edge: "back" }], b: [{ piece: "hood_R", edge: "back" }] },
      { name: "Kapyushon, chap old yoqa", kind: "seam", a: [{ piece: "front", edge: "neck_L" }], b: [{ piece: "hood_L", edge: "neck_front", reversed: true }] },
      { name: "Kapyushon, chap orqa yoqa", kind: "seam", a: [{ piece: "back", edge: "neck_L" }], b: [{ piece: "hood_L", edge: "neck_back" }] },
      { name: "Kapyushon, oʻng old yoqa", kind: "seam", a: [{ piece: "front", edge: "neck_R" }], b: [{ piece: "hood_R", edge: "neck_front" }] },
      { name: "Kapyushon, oʻng orqa yoqa", kind: "seam", a: [{ piece: "back", edge: "neck_R" }], b: [{ piece: "hood_R", edge: "neck_back", reversed: true }] },
    ],
    notches: [
      { piece: "front", edge: "armhole_L", t: 0.4, count: 1 },
      { piece: "front", edge: "armhole_R", t: 0.6, count: 1 },
      { piece: "back", edge: "armhole_L", t: 0.4, count: 2 },
      { piece: "back", edge: "armhole_R", t: 0.6, count: 2 },
      { piece: "sleeve_L", edge: "cap_front", t: 1, count: 1 },
      { piece: "sleeve_R", edge: "cap_front", t: 1, count: 1 },
      { piece: "hood_L", edge: "neck_front", t: 1, count: 1 },
      { piece: "hood_R", edge: "neck_front", t: 1, count: 1 },
      { piece: "waistband", edge: "top", t: 0.5, count: 1 },
    ],
    attachments: [{ patch: "pocket", edges: ["bottom", "top"], host: "front" }],
    derived: {},
    assumptions: [
      `Yelka qiyaligi ${SHOULDER_DROP_CM} sm: spec'da oʻlchami yoʻq, trikotaj ustki kiyim uchun odatiy qiymat.`,
      `Bel HPS dan ${WAIST_BELOW_HPS_CM} sm pastda olinadi.`,
      "Old va orqa yeng oʻmizi bir xil chizilgan.",
      `Yeng uchi manjetga yigʻib tikiladi: yeng ogʻzi = manjet aylanasi / ${rib}.`,
      "Kapyushon ikki boʻlakli; uning astari lekaloda bor, lekin 3D'da alohida qatlam sifatida simulyatsiya qilinmaydi.",
      "Kenguru choʻntakning yuqori va pastki choki old boʻlakka tikilgan, yon tomonlari qoʻl kiradigan ochiq joy.",
      "Old markazda kapyushon chetlari ustma-ust tushmaydi, uchma-uch tikiladi.",
    ],
  };

  pattern.derived = {
    totalLength: bodyLength + m.waistbandHeight,
    // Front and back are each half the circumference wide.
    chestCircumference: widthAt(front.piece, front.chestY) + widthAt(back.piece, back.chestY),
    hemCircumference: widthAt(front.piece, 0.01) + widthAt(back.piece, 0.01),
    shoulderWidth: front.shoulderPoint[0] * 2,
    neckWidth: front.hps[0] * 2,
    armholeDepth: bodyLength - SHOULDER_DROP_CM - front.underarmY,
    sleeveLength: sleeveLength + m.cuffHeight,
    upperArmCircumference: widthAt(sleeveL.piece, sleeveL.underarmY - 2.5),
    elbowCircumference: widthAt(sleeveL.piece, sleeveL.underarmY / 2),
    cuffCircumference: m.cuffCircumference,
    waistbandCircumference: m.waistbandCircumference,
    hoodHeight: m.hoodHeight,
    hoodDepth: m.hoodDepth,
    pocketWidth: m.pocketWidth,
    pocketTopWidth: m.pocketTopWidth,
  };
  return pattern;
};
