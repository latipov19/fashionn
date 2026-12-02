import type { Edge, Piece, Placement, SkinRegion } from "../pattern";
import { chain, cubic, line, mirrorX, polylineLength, reversed, solveMonotone } from "../pattern";
import type { Vec2 } from "../vec";

/*
 * The blocks every upper-body garment is drafted from: a body panel (front or back), a sleeve
 * whose cap is solved to fit its armhole, and rib rectangles. All numbers are finished
 * centimetres on the sewing line.
 */

export type BodyBlock = {
  /** High point of shoulder to the panel's hem. */
  length: number;
  chest: number;
  waist: number;
  hem: number;
  shoulderWidth: number;
  neckWidth: number;
  /** Front or back neck depth, below the HPS line. */
  neckDepth: number;
  armholeDepth: number;
  /** Vertical fall from the high point of shoulder to the shoulder point. */
  shoulderDrop: number;
  /** Where the waist is measured, below the HPS. */
  waistBelowHps: number;
};

export type BodyGeometry = {
  piece: Piece;
  underarmY: number;
  chestY: number;
  shoulderPoint: Vec2;
  hps: Vec2;
  armholeLength: number;
  neckHalfLength: number;
};

/** The right half's armhole, underarm to shoulder point: leaves the side seam level, rises vertically to the shoulder. */
function armhole(underarm: Vec2, shoulder: Vec2): Vec2[] {
  const inset = Math.max(1, underarm[0] - shoulder[0]);
  return cubic(underarm, [underarm[0] - inset * 0.55 - 0.8, underarm[1]], [shoulder[0], underarm[1] + (shoulder[1] - underarm[1]) * 0.45], shoulder);
}

/** The right half's neckline, HPS to centre: drops straight from the HPS, sweeps round to the centre level. */
function neckline(hps: Vec2, depth: number): Vec2[] {
  const centre: Vec2 = [0, hps[1] - depth];
  return cubic(hps, [hps[0], hps[1] - depth * 0.55], [hps[0] * 0.55, centre[1]], centre);
}

export function bodyPanel(name: "front" | "back", label: string, block: BodyBlock): BodyGeometry {
  const { length: L, chest, waist, hem, shoulderWidth, neckWidth, neckDepth, armholeDepth, shoulderDrop, waistBelowHps } = block;
  const shoulderPoint: Vec2 = [shoulderWidth / 2, L - shoulderDrop];
  const hps: Vec2 = [neckWidth / 2, L];
  const underarmY = L - shoulderDrop - armholeDepth;
  const chestY = underarmY - 2.5;
  const underarm: Vec2 = [chest / 4, underarmY];
  const waistY = L - waistBelowHps;

  const sidePoints: Vec2[] = [[hem / 4, 0]];
  if (waistY > 1 && waistY < chestY - 1) sidePoints.push([waist / 4, waistY]);
  sidePoints.push([chest / 4, chestY], underarm);
  const sideL = chain(...sidePoints.slice(1).map((point, i) => line(sidePoints[i]!, point)));

  const armholeL = armhole(underarm, shoulderPoint);
  const shoulderL = line(shoulderPoint, hps);
  const neckL = neckline(hps, neckDepth);

  const edges: Edge[] = [
    { name: "hem", points: line([-hem / 4, 0], [hem / 4, 0]) },
    { name: "side_L", points: sideL },
    { name: "armhole_L", points: armholeL },
    { name: "shoulder_L", points: shoulderL },
    { name: "neck_L", points: neckL },
    { name: "neck_R", points: reversed(mirrorX(neckL)) },
    { name: "shoulder_R", points: reversed(mirrorX(shoulderL)) },
    { name: "armhole_R", points: reversed(mirrorX(armholeL)) },
    { name: "side_R", points: reversed(mirrorX(sideL)) },
  ];

  const piece: Piece = {
    name,
    label,
    edges,
    fabric: "main",
    grain: 90,
    cut: { count: 1, mirrored: false },
    free: ["hem"],
    region: "torso",
    placement: { kind: "torso", side: name, hpsY: L },
    simulate: true,
  };
  return { piece, underarmY, chestY, shoulderPoint, hps, armholeLength: polylineLength(armholeL), neckHalfLength: polylineLength(neckL) };
}

export type SleeveBlock = {
  /** Cap top to the sleeve's end (a cuff, when there is one, continues past it). */
  length: number;
  upperArm: number;
  /** Width of the sleeve's end, full circumference. */
  end: number;
  /** Circumference halfway down, when the spec gives one. */
  elbow?: number;
  /** Lengths the cap's front and back halves must have: the armholes they are sewn into, plus ease. */
  capFront: number;
  capBack: number;
};

export type SleeveGeometry = { piece: Piece; capHeight: number; underarmY: number; capLengths: { front: number; back: number } };

/** The front half's cap, underarm to top, for a cap height: starts flat at the underarm, rounds over the top. */
function capCurve(halfWidth: number, underarmY: number, topY: number, lean: number): Vec2[] {
  return cubic([halfWidth, underarmY], [halfWidth * (0.6 - lean), underarmY + (topY - underarmY) * 0.08], [halfWidth * (0.36 - lean / 2), topY], [0, topY]);
}

/**
 * A sleeve with its cap height solved so each half of the cap is exactly as long as the
 * armhole it goes into: the defining construction constraint of a set sleeve.
 */
export function sleevePiece(name: "sleeve_L" | "sleeve_R", label: string, block: SleeveBlock, placement: Placement, region: SkinRegion): SleeveGeometry {
  const half = block.upperArm / 2;
  if (half > Math.max(block.capFront, block.capBack)) {
    throw new Error(`${name}: an upper arm of ${block.upperArm} cm cannot fit armholes of ${block.capFront.toFixed(1)} and ${block.capBack.toFixed(1)} cm`);
  }
  const top = block.length;
  const capFrontLength = (height: number) => polylineLength(capCurve(half, top - height, top, 0));
  const capHeight = solveMonotone(capFrontLength, block.capFront, 0.5, Math.min(40, top - 2), `${name} cap height`);
  const underarmY = top - capHeight;
  const front = capCurve(half, underarmY, top, 0);
  // The back half is drafted to its own armhole length by leaning the curve; equal armholes need no lean.
  const capBackLength = (lean: number) => polylineLength(capCurve(half, underarmY, top, lean));
  const lean = Math.abs(block.capBack - block.capFront) < 0.05 ? 0 : solveMonotone(capBackLength, block.capBack, -0.25, 0.25, `${name} back cap`);
  const back = capCurve(half, underarmY, top, lean);

  const endHalf = block.end / 2;
  const underarmFront = block.elbow
    ? chain(line([endHalf, 0], [block.elbow / 2, underarmY / 2]), line([block.elbow / 2, underarmY / 2], [half, underarmY]))
    : line([endHalf, 0], [half, underarmY]);

  const edges: Edge[] = [
    { name: "hem", points: line([-endHalf, 0], [endHalf, 0]) },
    { name: "underarm_front", points: underarmFront },
    { name: "cap_front", points: front },
    { name: "cap_back", points: reversed(mirrorX(back)) },
    { name: "underarm_back", points: reversed(mirrorX(underarmFront)) },
  ];
  const piece: Piece = {
    name,
    label,
    edges,
    fabric: "main",
    grain: 90,
    cut: { count: 1, mirrored: name === "sleeve_R" },
    free: [],
    region,
    placement,
    simulate: true,
  };
  return { piece, capHeight, underarmY, capLengths: { front: polylineLength(front), back: polylineLength(back) } };
}

/**
 * A rib rectangle: `bottom` along y = 0, `top` along y = height, its two ends sewn into a ring.
 * Walking the outline: bottom left to right, up end_B, top right to left, down end_A.
 */
export function ribPiece(name: string, label: string, width: number, height: number, free: string[], region: SkinRegion, placement: Placement): Piece {
  return {
    name,
    label,
    edges: [
      { name: "bottom", points: line([0, 0], [width, 0]) },
      { name: "end_B", points: line([width, 0], [width, height]) },
      { name: "top", points: line([width, height], [0, height]) },
      { name: "end_A", points: line([0, height], [0, 0]) },
    ],
    fabric: "trim",
    // Ribs run across the band, so the stretch goes round the body.
    grain: 90,
    cut: { count: 1, mirrored: false },
    free,
    region,
    placement,
    simulate: true,
  };
}
