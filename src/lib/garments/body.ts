import type { SizeLabel } from "./spec";

/*
 * Body measurement profiles. The standard bodies are reference men's bodies for each letter size,
 * built from typical ranges in published sizing practice; they are not measurements of a person
 * and are marked approximate. A garment is draped on the body of its base size, and its ease is
 * judged against that body.
 */

export type BodyProfile = {
  label: string;
  heightCm: number;
  neckCm: number;
  /** Acromion to acromion, straight across the back. */
  shoulderWidthCm: number;
  chestCm: number;
  waistCm: number;
  hipCm: number;
  /** Acromion to wrist bone, arm hanging. */
  armLengthCm: number;
  upperArmCm: number;
  wristCm: number;
  /** Neck base (C7) to natural waist, down the back. */
  torsoLengthCm: number;
  source: "approximate" | "measured";
};

export const BODY_FIELDS: { key: keyof Omit<BodyProfile, "label" | "source">; label: string }[] = [
  { key: "heightCm", label: "Boʻy" },
  { key: "shoulderWidthCm", label: "Yelka kengligi" },
  { key: "chestCm", label: "Koʻkrak aylanasi" },
  { key: "waistCm", label: "Bel aylanasi" },
  { key: "hipCm", label: "Son aylanasi" },
  { key: "neckCm", label: "Boʻyin aylanasi" },
  { key: "armLengthCm", label: "Qoʻl uzunligi" },
  { key: "upperArmCm", label: "Qoʻl (yuqori) aylanasi" },
  { key: "wristCm", label: "Bilak aylanasi" },
  { key: "torsoLengthCm", label: "Tana uzunligi (C7 → bel)" },
];

export const STANDARD_BODIES: Record<SizeLabel, BodyProfile> = {
  S: { label: "S", heightCm: 172, neckCm: 37, shoulderWidthCm: 42, chestCm: 92, waistCm: 78, hipCm: 94, armLengthCm: 58, upperArmCm: 29, wristCm: 16.5, torsoLengthCm: 44, source: "approximate" },
  M: { label: "M", heightCm: 178, neckCm: 39, shoulderWidthCm: 44, chestCm: 98, waistCm: 84, hipCm: 99, armLengthCm: 60, upperArmCm: 31, wristCm: 17, torsoLengthCm: 45, source: "approximate" },
  L: { label: "L", heightCm: 182, neckCm: 41, shoulderWidthCm: 46, chestCm: 104, waistCm: 90, hipCm: 104, armLengthCm: 62, upperArmCm: 33, wristCm: 17.5, torsoLengthCm: 46, source: "approximate" },
  XL: { label: "XL", heightCm: 186, neckCm: 43, shoulderWidthCm: 48, chestCm: 110, waistCm: 97, hipCm: 109, armLengthCm: 63, upperArmCm: 35, wristCm: 18, torsoLengthCm: 47, source: "approximate" },
};

/** Bone names shared by every garment, the mannequin and the try-on solver. Never rename one without a rig version bump. */
export const BONES = [
  "hips",
  "spine",
  "chest",
  "neck",
  "head",
  "shoulder_L",
  "upper_arm_L",
  "forearm_L",
  "hand_L",
  "shoulder_R",
  "upper_arm_R",
  "forearm_R",
  "hand_R",
  "thigh_L",
  "shin_L",
  "thigh_R",
  "shin_R",
] as const;
export type BoneName = (typeof BONES)[number];

/** Each bone's parent; `hips` is the root. */
export const BONE_PARENT: Record<BoneName, BoneName | null> = {
  hips: null,
  spine: "hips",
  chest: "spine",
  neck: "chest",
  head: "neck",
  shoulder_L: "chest",
  upper_arm_L: "shoulder_L",
  forearm_L: "upper_arm_L",
  hand_L: "forearm_L",
  shoulder_R: "chest",
  upper_arm_R: "shoulder_R",
  forearm_R: "upper_arm_R",
  hand_R: "forearm_R",
  thigh_L: "hips",
  shin_L: "thigh_L",
  thigh_R: "hips",
  shin_R: "thigh_R",
};

/** The rig every garment is built for. Bump `version` when bone names, rest pose or conventions change. */
export const RIG = {
  type: "vybeverse-humanoid",
  version: 1,
  /**
   * Arms hang this many degrees out from vertical in the rest pose. 30° rather than the common 45°:
   * the garments are draped in this pose, and a dropped-shoulder armhole sits well below the
   * armpit, so at 45° its sleeve would be dragged off the arm. Try-on arms mostly hang, so a lower
   * rest pose also needs less skin deformation.
   */
  aPoseDegrees: 30,
  units: "meters",
  up: "+Y",
  forward: "+Z",
  /** +X is the wearer's left, as glTF's +Z-forward, +Y-up, right-handed frame gives. */
  left: "+X",
} as const;
