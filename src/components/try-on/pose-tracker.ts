"use client";

import type { PoseLandmarker } from "@mediapipe/tasks-vision";
import type { Landmark } from "@/lib/try-on/geometry";

/** Served by this site: the WASM from node_modules through a route, the model from public/. No third-party request. */
const WASM_BASE = "/vendor/mediapipe/wasm";
const MODEL_URL = "/vendor/mediapipe/pose_landmarker_lite.task";

/** One person in one frame: image landmarks (normalised to the frame) and world landmarks (metres, origin between the hips). */
export type PoseFrame = { image: Landmark[]; world: Landmark[] | undefined };

export type PoseTracker = {
  /** The most prominent person in this frame, or undefined when nobody is found. */
  detect: (video: HTMLVideoElement, timeMs: number) => PoseFrame | undefined;
  close: () => void;
  delegate: "GPU" | "CPU";
};

/**
 * Loads MediaPipe Pose Landmarker (lite) on demand: the library chunk, its WASM and the 5.8 MB
 * model are only fetched after the visitor starts the camera. Tries the preferred delegate first and
 * falls back to the CPU, which every browser with WebAssembly can run.
 */
export async function createPoseTracker(preferred: "GPU" | "CPU" = "GPU"): Promise<PoseTracker> {
  const { FilesetResolver, PoseLandmarker } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);

  const make = (delegate: "GPU" | "CPU") =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

  let landmarker: PoseLandmarker;
  let delegate = preferred;
  try {
    landmarker = await make(preferred);
  } catch {
    delegate = "CPU";
    landmarker = await make("CPU");
  }

  return {
    delegate,
    detect(video, timeMs) {
      const result = landmarker.detectForVideo(video, timeMs);
      const image = result.landmarks[0];
      return image ? { image, world: result.worldLandmarks[0] } : undefined;
    },
    close() {
      landmarker.close();
    },
  };
}
