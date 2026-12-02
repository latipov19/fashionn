import type { BoneName } from "../../src/lib/garments/body";
import { BONES } from "../../src/lib/garments/body";
import type { Mannequin } from "./mannequin";
import type { SkinRegion } from "./pattern";
import type { Vec3 } from "./vec";
import { add, dot, len, scale, sub } from "./vec";

/*
 * Skin weights for the rig. Each vertex may only follow the bones of the body part its piece
 * belongs to (a sleeve never follows the spine, a hood never follows the head), weighted by its
 * distance to each bone; the weights are then smoothed along the mesh, so seams blend instead of
 * tearing, and cut to the four strongest, which is what glTF and the GPU take.
 */

export const MAX_INFLUENCES = 4;

export type SkinWeights = { joints: Uint16Array<ArrayBuffer>; weights: Float32Array<ArrayBuffer> };

/** Each bone as a segment from its joint to the next joint down the chain. */
export function boneSegments(body: Mannequin): Record<BoneName, [Vec3, Vec3]> {
  const j = body.joints;
  const along = (from: Vec3, to: Vec3, extra: number): Vec3 => add(to, scale(sub(to, from), extra));
  return {
    hips: [j.hips, j.spine],
    spine: [j.spine, j.chest],
    chest: [j.chest, j.neck],
    neck: [j.neck, j.head],
    head: [j.head, add(j.head, [0, 0.2, 0])],
    shoulder_L: [j.shoulder_L, j.upper_arm_L],
    upper_arm_L: [j.upper_arm_L, j.forearm_L],
    forearm_L: [j.forearm_L, j.hand_L],
    hand_L: [j.hand_L, along(j.forearm_L, j.hand_L, 0.65)],
    shoulder_R: [j.shoulder_R, j.upper_arm_R],
    upper_arm_R: [j.upper_arm_R, j.forearm_R],
    forearm_R: [j.forearm_R, j.hand_R],
    hand_R: [j.hand_R, along(j.forearm_R, j.hand_R, 0.65)],
    thigh_L: [j.thigh_L, j.shin_L],
    shin_L: [j.shin_L, add(j.shin_L, [0, -0.42, 0])],
    thigh_R: [j.thigh_R, j.shin_R],
    shin_R: [j.shin_R, add(j.shin_R, [0, -0.42, 0])],
  };
}

/** The bones a region may follow, each with a distance penalty (1 is none). */
export const REGION_BONES: Record<SkinRegion | "body_torso" | "body_neck" | "body_head" | "body_arm_L" | "body_arm_R" | "body_hand_L" | "body_hand_R" | "body_leg_L" | "body_leg_R", Partial<Record<BoneName, number>>> = {
  torso: { hips: 1, spine: 1, chest: 1, neck: 1.6, shoulder_L: 1.2, shoulder_R: 1.2, upper_arm_L: 1.8, upper_arm_R: 1.8 },
  hem: { hips: 1, spine: 1.2 },
  neck: { neck: 1, chest: 1.3 },
  hood: { neck: 1, chest: 1.1, spine: 1.6 },
  sleeve_L: { shoulder_L: 1.3, upper_arm_L: 1, forearm_L: 1, hand_L: 1.4, chest: 2 },
  sleeve_R: { shoulder_R: 1.3, upper_arm_R: 1, forearm_R: 1, hand_R: 1.4, chest: 2 },
  cuff_L: { forearm_L: 1, hand_L: 1.2 },
  cuff_R: { forearm_R: 1, hand_R: 1.2 },
  body_torso: { hips: 1, spine: 1, chest: 1, neck: 1.5, shoulder_L: 1.2, shoulder_R: 1.2, thigh_L: 1.5, thigh_R: 1.5 },
  body_neck: { neck: 1, head: 1.3, chest: 1.4 },
  body_head: { head: 1 },
  body_arm_L: { shoulder_L: 1.4, upper_arm_L: 1, forearm_L: 1 },
  body_arm_R: { shoulder_R: 1.4, upper_arm_R: 1, forearm_R: 1 },
  body_hand_L: { hand_L: 1, forearm_L: 1.5 },
  body_hand_R: { hand_R: 1, forearm_R: 1.5 },
  body_leg_L: { thigh_L: 1, shin_L: 1, hips: 1.6 },
  body_leg_R: { thigh_R: 1, shin_R: 1, hips: 1.6 },
};

function segmentDistance(p: Vec3, [a, b]: [Vec3, Vec3]): number {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(dot(ab, ab), 1e-12)));
  return len(sub(p, add(a, scale(ab, t))));
}

/**
 * Weights for every vertex. `allowed` gives each vertex its allowed bones (a seam vertex shared by
 * a sleeve and a body panel gets both sets); `neighbours` drives the smoothing.
 */
export function computeSkin(positions: Float64Array, allowed: Partial<Record<BoneName, number>>[], neighbours: number[][], body: Mannequin, smoothing = 6): SkinWeights {
  const count = positions.length / 3;
  const segments = boneSegments(body);
  const boneCount = BONES.length;
  let dense = new Float32Array(count * boneCount);
  for (let v = 0; v < count; v += 1) {
    const p: Vec3 = [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
    let total = 0;
    BONES.forEach((bone, b) => {
      const penalty = allowed[v]![bone];
      if (penalty === undefined) return;
      const d = Math.max(0.01, segmentDistance(p, segments[bone]) * penalty);
      const weight = 1 / d ** 4;
      dense[v * boneCount + b] = weight;
      total += weight;
    });
    for (let b = 0; b < boneCount; b += 1) dense[v * boneCount + b] = total > 0 ? dense[v * boneCount + b]! / total : b === 0 ? 1 : 0;
  }
  // Laplacian smoothing, half own, half neighbours' mean, only into bones the vertex may follow.
  for (let pass = 0; pass < smoothing; pass += 1) {
    const next = new Float32Array(dense.length);
    for (let v = 0; v < count; v += 1) {
      const around = neighbours[v]!;
      let total = 0;
      for (let b = 0; b < boneCount; b += 1) {
        if (allowed[v]![BONES[b]!] === undefined) continue;
        let mean = 0;
        for (const u of around) mean += dense[u * boneCount + b]!;
        const value = 0.5 * dense[v * boneCount + b]! + (around.length ? (0.5 * mean) / around.length : 0.5 * dense[v * boneCount + b]!);
        next[v * boneCount + b] = value;
        total += value;
      }
      for (let b = 0; b < boneCount; b += 1) next[v * boneCount + b] = total > 0 ? next[v * boneCount + b]! / total : 0;
    }
    dense = next;
  }
  // Keep the strongest four, renormalised.
  const joints = new Uint16Array(count * MAX_INFLUENCES);
  const weights = new Float32Array(count * MAX_INFLUENCES);
  for (let v = 0; v < count; v += 1) {
    const ranked = Array.from({ length: boneCount }, (_, b) => [b, dense[v * boneCount + b]!] as const)
      .filter(([, weight]) => weight > 1e-4)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_INFLUENCES);
    const total = ranked.reduce((sum, [, weight]) => sum + weight, 0) || 1;
    ranked.forEach(([bone, weight], k) => {
      joints[v * MAX_INFLUENCES + k] = bone;
      weights[v * MAX_INFLUENCES + k] = weight / total;
    });
    if (!ranked.length) weights[v * MAX_INFLUENCES] = 1;
  }
  return { joints, weights };
}

/** The union of the allowed bones of several regions, the smaller penalty winning. */
export function mergeAllowed(regions: readonly (keyof typeof REGION_BONES)[]): Partial<Record<BoneName, number>> {
  const out: Partial<Record<BoneName, number>> = {};
  for (const region of regions) {
    for (const [bone, penalty] of Object.entries(REGION_BONES[region]) as [BoneName, number][]) {
      out[bone] = Math.min(out[bone] ?? Infinity, penalty);
    }
  }
  return out;
}
