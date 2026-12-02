import { measurementsFor } from "../../../src/lib/garments/spec";
import type { Draft, Pattern, Seam } from "../pattern";
import { polylineLength, require, widthAt } from "../pattern";
import { bodyPanel, ribPiece, sleevePiece } from "./blocks";

/** Fall from the HPS to the shoulder point. No measurement in the spec fixes it; a typical knit top value. */
export const SHOULDER_DROP_CM = 4;
/** Where the waist is taken, below the HPS, as the measurement guide defines it. */
export const WAIST_BELOW_HPS_CM = 42;

/**
 * A T-shirt: front and back on the fold, two set sleeves with caps solved to the armholes, and a
 * rib neckband stretched onto the neckline. The hem is turned (its allowance is in the spec), so
 * it is not a separate piece.
 */
export const draftTshirt: Draft = (spec, size) => {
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
    "sleeveOpening",
    "neckbandHeight",
  ]);
  const block = {
    length: m.totalLength,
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

  const sleeveBlock = { length: m.sleeveLength, upperArm: m.upperArmCircumference, end: m.sleeveOpening, capFront: front.armholeLength, capBack: back.armholeLength };
  const sleeveL = sleevePiece("sleeve_L", "Chap yeng", sleeveBlock, { kind: "sleeve", arm: "L", capY: m.sleeveLength }, "sleeve_L");
  const sleeveR = sleevePiece("sleeve_R", "Oʻng yeng", sleeveBlock, { kind: "sleeve", arm: "R", capY: m.sleeveLength }, "sleeve_R");
  sleeveL.piece.free = ["hem"];
  sleeveR.piece.free = ["hem"];

  const neckline = 2 * (front.neckHalfLength + back.neckHalfLength);
  const bandLength = neckline * spec.construction.ribRatio;
  const frontShare = (2 * front.neckHalfLength) / neckline;
  const band = ribPiece("neckband", "Yoqa tasmasi (rezinka)", bandLength, m.neckbandHeight, ["top"], "neck", {
    kind: "ring",
    around: "neck",
    seamY: 0,
    // The band starts at the left shoulder; the centre front is halfway along its front share.
    frontX: (bandLength * frontShare) / 2,
  });

  const pattern: Pattern = {
    garment: spec.id,
    size,
    pieces: [front.piece, back.piece, sleeveL.piece, sleeveR.piece, band],
    seams: [
      { name: "Chap yon chok", kind: "seam", a: [{ piece: "front", edge: "side_L" }], b: [{ piece: "back", edge: "side_L" }] },
      { name: "Oʻng yon chok", kind: "seam", a: [{ piece: "front", edge: "side_R" }], b: [{ piece: "back", edge: "side_R" }] },
      { name: "Chap yelka choki", kind: "seam", a: [{ piece: "front", edge: "shoulder_L" }], b: [{ piece: "back", edge: "shoulder_L" }] },
      { name: "Oʻng yelka choki", kind: "seam", a: [{ piece: "front", edge: "shoulder_R" }], b: [{ piece: "back", edge: "shoulder_R" }] },
      ...sleeveSeams(),
      {
        name: "Yoqa tasmasi",
        kind: "rib",
        a: [
          { piece: "front", edge: "neck_L" },
          { piece: "front", edge: "neck_R" },
          { piece: "back", edge: "neck_R", reversed: true },
          { piece: "back", edge: "neck_L", reversed: true },
        ],
        b: [{ piece: "neckband", edge: "bottom" }],
      },
      { name: "Yoqa tasmasi choki", kind: "seam", a: [{ piece: "neckband", edge: "end_B" }], b: [{ piece: "neckband", edge: "end_A", reversed: true }] },
    ],
    notches: [
      { piece: "front", edge: "armhole_L", t: 0.4, count: 1 },
      { piece: "front", edge: "armhole_R", t: 0.6, count: 1 },
      { piece: "back", edge: "armhole_L", t: 0.4, count: 2 },
      { piece: "back", edge: "armhole_R", t: 0.6, count: 2 },
      { piece: "sleeve_L", edge: "cap_front", t: 1, count: 1 },
      { piece: "sleeve_R", edge: "cap_front", t: 1, count: 1 },
      { piece: "neckband", edge: "bottom", t: frontShare, count: 1 },
    ],
    attachments: [],
    derived: {},
    assumptions: [
      `Yelka qiyaligi ${SHOULDER_DROP_CM} sm (HPS dan yelka uchigacha): spec'da oʻlchami yoʻq, trikotaj ustki kiyim uchun odatiy qiymat.`,
      `Bel HPS dan ${WAIST_BELOW_HPS_CM} sm pastda olinadi (oʻlchash yoʻriqnomasiga koʻra).`,
      "Old va orqa yeng oʻmizi bir xil chizilgan; haqiqiy lekaloda old oʻmiz odatda chuqurroq boʻladi.",
      "Yeng kallagining ease'i 0 sm (trikotaj uchun).",
      "Etak buklab tikiladi: 3D'da bitta qatlam, buklash haqi faqat lekalo varagʻida.",
    ],
  };

  pattern.derived = {
    totalLength: m.totalLength,
    // Front and back are each half the circumference wide.
    chestCircumference: widthAt(front.piece, front.chestY) + widthAt(back.piece, back.chestY),
    hemCircumference: widthAt(front.piece, 0.01) + widthAt(back.piece, 0.01),
    shoulderWidth: front.shoulderPoint[0] * 2,
    neckWidth: front.hps[0] * 2,
    armholeDepth: m.totalLength - SHOULDER_DROP_CM - front.underarmY,
    sleeveLength: m.sleeveLength,
    upperArmCircumference: widthAt(sleeveL.piece, sleeveL.underarmY - 2.5),
    sleeveOpening: polylineLength(sleeveL.piece.edges[0]!.points),
    neckbandHeight: m.neckbandHeight,
  };
  return pattern;
};

/**
 * Armhole and underarm seams for both sleeves. On either arm the sleeve's +x half faces the front,
 * so `cap_front` always meets the front armhole; only the walking directions differ, because the
 * right armholes are drafted shoulder-to-underarm and the left ones underarm-to-shoulder.
 */
export function sleeveSeams(): Seam[] {
  return [
    { name: "Chap yeng kallagi (old)", kind: "seam", a: [{ piece: "front", edge: "armhole_L" }], b: [{ piece: "sleeve_L", edge: "cap_front" }] },
    { name: "Chap yeng kallagi (orqa)", kind: "seam", a: [{ piece: "back", edge: "armhole_L" }], b: [{ piece: "sleeve_L", edge: "cap_back", reversed: true }] },
    { name: "Oʻng yeng kallagi (old)", kind: "seam", a: [{ piece: "front", edge: "armhole_R" }], b: [{ piece: "sleeve_R", edge: "cap_front", reversed: true }] },
    { name: "Oʻng yeng kallagi (orqa)", kind: "seam", a: [{ piece: "back", edge: "armhole_R" }], b: [{ piece: "sleeve_R", edge: "cap_back" }] },
    { name: "Chap yeng choki", kind: "seam", a: [{ piece: "sleeve_L", edge: "underarm_front" }], b: [{ piece: "sleeve_L", edge: "underarm_back", reversed: true }] },
    { name: "Oʻng yeng choki", kind: "seam", a: [{ piece: "sleeve_R", edge: "underarm_front" }], b: [{ piece: "sleeve_R", edge: "underarm_back", reversed: true }] },
  ];
}
