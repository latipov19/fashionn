"use client";

import type { Landmark } from "@/lib/try-on/geometry";
import type { PoseFrame, PoseTracker } from "./pose-tracker";

/*
 * Development only (the studio imports it only when NODE_ENV is not production): a pose source
 * that stands in for MediaPipe in automated browser QA, where no camera shows a person. It drives
 * the real pipeline after detection (smoothing, solver, renderer, states) with known poses:
 * `?qa=synthetic&qaPose=down|raise|reach|turn|lost`. It proves nothing about detection itself,
 * which only a real camera and a real person can test.
 */

type Pose = "down" | "raise" | "reach" | "turn" | "lost";

const POSES: Record<Exclude<Pose, "lost">, { turn: number; armL: [number, number, number]; armR: [number, number, number]; foreL?: [number, number, number] }> = {
  down: { turn: 0, armL: [0.18, 1, 0.02], armR: [-0.18, 1, 0.02] },
  raise: { turn: 0, armL: [1, -0.15, 0], armR: [-0.35, 1, -0.3], foreL: [0.3, -1, 0] },
  reach: { turn: 0, armL: [0.2, 0.3, -1], armR: [-0.15, 1, 0] },
  turn: { turn: 0.55, armL: [0.18, 1, 0.02], armR: [-0.18, 1, 0.02] },
};

const normalize = (v: [number, number, number]): [number, number, number] => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** World landmarks (metres, MediaPipe's axes) for a pose, and image landmarks by a weak perspective. */
function frameFor(pose: Exclude<Pose, "lost">, aspect: number): PoseFrame {
  const spec = POSES[pose];
  const world: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0.05 }));
  const place = (x: number, y: number, z: number): Landmark => ({ x: x * Math.cos(spec.turn) - z * Math.sin(spec.turn), y, z: x * Math.sin(spec.turn) + z * Math.cos(spec.turn), visibility: 0.95 });
  world[0] = place(0, -0.68, -0.08);
  world[11] = place(0.19, -0.5, 0);
  world[12] = place(-0.19, -0.5, 0);
  world[23] = place(0.1, 0, 0);
  world[24] = place(-0.1, 0, 0);
  const limb = (from: Landmark, direction: [number, number, number], length: number): Landmark => {
    const d = normalize(direction);
    return { x: from.x + d[0] * length, y: from.y + d[1] * length, z: from.z + d[2] * length, visibility: 0.95 };
  };
  world[13] = limb(world[11]!, spec.armL, 0.29);
  world[15] = limb(world[13]!, spec.foreL ?? spec.armL, 0.25);
  world[14] = limb(world[12]!, spec.armR, 0.29);
  world[16] = limb(world[14]!, spec.armR, 0.25);
  for (const [hand, wrist, side] of [
    [17, 15, 1],
    [19, 15, 1],
    [18, 16, -1],
    [20, 16, -1],
  ] as const) world[hand] = { ...world[wrist]!, x: world[wrist]!.x + 0.02 * side, y: world[wrist]!.y + 0.07 };
  // Weak perspective: 0.62 of the frame's height per metre, hips a little below the middle.
  const image = world.map((landmark) => ({ x: 0.5 + (landmark.x * 0.62) / aspect, y: 0.66 + landmark.y * 0.62, z: landmark.z * 0.62, visibility: landmark.visibility }));
  return { image, world };
}

export function createSyntheticTracker(pose: string): PoseTracker {
  const chosen = (pose in POSES || pose === "lost" ? pose : "down") as Pose;
  return {
    delegate: "CPU",
    detect(video): PoseFrame | undefined {
      if (chosen === "lost") return undefined;
      return frameFor(chosen, (video.videoWidth || 16) / (video.videoHeight || 9));
    },
    close() {},
  };
}
