import { describe, expect, it } from "vitest";
import { LandmarkSmoother } from "@/lib/try-on/body";
import type { Landmark } from "@/lib/try-on/geometry";
import { WorldSmoother } from "@/lib/try-on/skeleton";

type Smoother = { smooth: (landmarks: Landmark[], time: number) => Landmark[] };

/** A left elbow: both smoothers filter it. */
const ELBOW = 13;

const everyJoint = (point: Landmark): Landmark[] => Array.from({ length: 33 }, () => point);

/** How far behind a steady move the smoothed joint runs, in milliseconds. */
function lagMs(smoother: Smoother, axis: "x" | "y" | "z", speed: number, fps: number): number {
  let behind = 0;
  for (let frame = 0; frame < fps * 1.5; frame += 1) {
    const time = frame / fps;
    // Still for half a second, then moving at constant speed.
    const value = time < 0.5 ? 0.2 : 0.2 + (time - 0.5) * speed;
    const point: Landmark = { x: 0.5, y: 0.5, z: 0, visibility: 1, [axis]: value };
    behind = value - smoother.smooth(everyJoint(point), time)[ELBOW]![axis];
  }
  return (behind / speed) * 1000;
}

/** Repeatable Gaussian noise. */
function noise(seed: number): () => number {
  let state = seed;
  const uniform = () => ((state = (state * 1664525 + 1013904223) % 4294967296) + 0.5) / 4294967296;
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

/** How much a still joint jumps from one frame to the next once smoothed: what the eye sees as trembling. */
function tremble(smoother: Smoother, sigma: number, fps = 30): number {
  const random = noise(7);
  let previous = 0;
  let sum = 0;
  let count = 0;
  for (let frame = 0; frame < fps * 30; frame += 1) {
    const { x } = smoother.smooth(everyJoint({ x: 0.5 + random() * sigma, y: 0.5, z: 0, visibility: 1 }), frame / fps)[ELBOW]!;
    if (frame > fps) {
      sum += (x - previous) ** 2;
      count += 1;
    }
    previous = x;
  }
  return Math.sqrt(sum / count);
}

describe("landmark smoothing", () => {
  it.each([21, 30])("keeps the picture's joints within 40 ms of a moving body at %i frames a second", (fps) => {
    expect(lagMs(new LandmarkSmoother(), "x", 0.3, fps)).toBeLessThan(40);
    expect(lagMs(new LandmarkSmoother(), "y", 0.6, fps)).toBeLessThan(40);
  });

  it("keeps the 3D joints within 40 ms across the picture, and depth within 100 ms", () => {
    expect(lagMs(new WorldSmoother(), "x", 0.3, 30)).toBeLessThan(40);
    expect(lagMs(new WorldSmoother(), "y", 1, 30)).toBeLessThan(40);
    expect(lagMs(new WorldSmoother(), "z", 0.3, 30)).toBeLessThan(100);
  });

  it("does not tremble on a still body", () => {
    // 2 px of detector noise at 1280 across comes out under half a pixel from frame to frame.
    expect(tremble(new LandmarkSmoother(), 2 / 1280) * 1280).toBeLessThan(0.5);
    // 5 mm of noise in metres comes out at about 1 mm.
    expect(tremble(new WorldSmoother(), 0.005)).toBeLessThan(0.0011);
  });
});
