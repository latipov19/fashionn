import type { Landmark } from "./geometry";
import { OneEuroFilter } from "./geometry";
import type { Q, V3 } from "./quat";
import { fromBasis, rotate, slerp, v3 } from "./quat";

/*
 * Body pose for the 3D garment, from MediaPipe Pose's world landmarks: metres, origin between the
 * hips, axes aligned with the camera (x to the image's right, y down, z away from the camera).
 * The rig's frame is +X the wearer's left, +Y up, +Z forward, so a person facing the camera maps
 * with x, -y, -z: their left shoulder is on the image's right and their chest faces the lens.
 * Pure functions, tested without a browser.
 */

export const LM = {
  nose: 0,
  shoulderL: 11,
  shoulderR: 12,
  elbowL: 13,
  elbowR: 14,
  wristL: 15,
  wristR: 16,
  hipL: 23,
  hipR: 24,
} as const;

export const toRig = (landmark: Landmark): V3 => [landmark.x, -landmark.y, -landmark.z];

export type ArmPose = {
  /** Unit direction shoulder to elbow, rig frame. */
  upper: V3;
  /** Unit direction elbow to wrist, rig frame. */
  lower: V3;
  upperLength: number;
  lowerLength: number;
  /** False when the arm was not seen and hangs relaxed instead. */
  seen: boolean;
};

export type BodyPose = {
  /** World rotations of the pelvis and the ribcage, rig frame. */
  hips: Q;
  chest: Q;
  armL: ArmPose;
  armR: ArmPose;
  /** Shoulder joint to shoulder joint, metres. */
  shoulderWidth: number;
  /** Turn from facing the camera, radians: positive turns the left shoulder away. */
  yaw: number;
  /** Mean visibility of the landmarks used. */
  confidence: number;
};

const visible = (landmark: Landmark | undefined, min: number) => (landmark?.visibility ?? 0) >= min;

/** A relaxed arm in the ribcage's frame: hanging, a little out from the side and forward. */
const RELAXED_L: V3 = v3.normalize([0.2, -1, 0.06]);
const RELAXED_R: V3 = [-RELAXED_L[0], RELAXED_L[1], RELAXED_L[2]];

/**
 * The pose, or null when the shoulders are not both seen. Arms that are not seen hang relaxed
 * from the ribcage, so a garment never follows a guessed limb somewhere odd.
 */
export function solvePose(world: readonly Landmark[], minVisibility = 0.5): BodyPose | null {
  const sl = world[LM.shoulderL];
  const sr = world[LM.shoulderR];
  if (!sl || !sr || !visible(sl, minVisibility) || !visible(sr, minVisibility)) return null;
  const shoulderL = toRig(sl);
  const shoulderR = toRig(sr);
  const hipL = world[LM.hipL] ? toRig(world[LM.hipL]!) : null;
  const hipR = world[LM.hipR] ? toRig(world[LM.hipR]!) : null;
  const shoulderMid = v3.lerp(shoulderL, shoulderR, 0.5);
  // The world origin is between the hips; their landmarks refine the up axis when seen.
  const hipsSeen = hipL && hipR && visible(world[LM.hipL], 0.3) && visible(world[LM.hipR], 0.3);
  const hipMid: V3 = hipsSeen ? v3.lerp(hipL!, hipR!, 0.5) : [0, 0, 0];
  let up = v3.normalize(v3.sub(shoulderMid, hipMid));
  if (v3.length(up) === 0) up = [0, 1, 0];

  const basis = (across: V3) => {
    const right = v3.normalize(v3.sub(across, v3.scale(up, v3.dot(across, up))));
    return fromBasis(right, up, v3.cross(right, up));
  };
  const chest = basis(v3.sub(shoulderL, shoulderR));
  const hips = hipsSeen ? basis(v3.sub(hipL!, hipR!)) : chest;

  const arm = (side: "L" | "R"): ArmPose => {
    const shoulder = side === "L" ? shoulderL : shoulderR;
    const elbow = world[side === "L" ? LM.elbowL : LM.elbowR];
    const wrist = world[side === "L" ? LM.wristL : LM.wristR];
    if (elbow && wrist && visible(elbow, minVisibility) && visible(wrist, minVisibility)) {
      const e = toRig(elbow);
      const w = toRig(wrist);
      return { upper: v3.normalize(v3.sub(e, shoulder)), lower: v3.normalize(v3.sub(w, e)), upperLength: v3.length(v3.sub(e, shoulder)), lowerLength: v3.length(v3.sub(w, e)), seen: true };
    }
    const hang = rotate(chest, side === "L" ? RELAXED_L : RELAXED_R);
    return { upper: hang, lower: hang, upperLength: 0, lowerLength: 0, seen: false };
  };

  const across = v3.sub(shoulderL, shoulderR);
  const used = [sl, sr, world[LM.elbowL], world[LM.elbowR], world[LM.wristL], world[LM.wristR]].filter(Boolean) as Landmark[];
  return {
    hips,
    chest,
    armL: arm("L"),
    armR: arm("R"),
    shoulderWidth: v3.length(across),
    // Facing the camera the shoulder line is along +X; turning puts depth into it.
    yaw: Math.atan2(-across[2], across[0]),
    confidence: used.reduce((sum, landmark) => sum + (landmark.visibility ?? 0), 0) / used.length,
  };
}

/** The spine sits halfway between pelvis and ribcage. */
export const spineRotation = (pose: BodyPose): Q => slerp(pose.hips, pose.chest, 0.5);

/**
 * World landmarks are in metres, and an arm moves at 0.3 to 1 metre a second. Across the picture the
 * filter keeps up (about 30 ms behind at 0.3 m/s). Depth is the noisiest axis by far, so it is held
 * more firmly and pays for that with more lag (about 80 ms).
 */
const WORLD_FILTER = { minCutoff: 0.8, beta: 8 } as const;
const DEPTH_FILTER = { minCutoff: 0.5, beta: 1.5 } as const;

/** One Euro filters on every coordinate of the world landmarks the pose reads. */
export class WorldSmoother {
  private readonly filters = new Map<number, [OneEuroFilter, OneEuroFilter, OneEuroFilter]>();
  private static readonly USED = new Set<number>(Object.values(LM));

  smooth(world: readonly Landmark[], timeSeconds: number): Landmark[] {
    return world.map((landmark, index) => {
      if (!WorldSmoother.USED.has(index)) return landmark;
      let filters = this.filters.get(index);
      if (!filters) {
        const across = () => new OneEuroFilter(WORLD_FILTER.minCutoff, WORLD_FILTER.beta);
        filters = [across(), across(), new OneEuroFilter(DEPTH_FILTER.minCutoff, DEPTH_FILTER.beta)];
        this.filters.set(index, filters);
      }
      return { ...landmark, x: filters[0].filter(landmark.x, timeSeconds), y: filters[1].filter(landmark.y, timeSeconds), z: filters[2].filter(landmark.z, timeSeconds) };
    });
  }

  reset(): void {
    this.filters.clear();
  }
}
