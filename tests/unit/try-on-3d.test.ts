import { describe, expect, it } from "vitest";
import type { Landmark } from "@/lib/try-on/geometry";
import { fabricAlbedo } from "@/components/try-on/garment-3d";
import { blendLight, cameraMatchFilter, estimateLight, lightingFor, type LightEstimate } from "@/lib/try-on/light";
import type { Q, V3 } from "@/lib/try-on/quat";
import { angleBetween, conjugate, fromBasis, fromUnitVectors, IDENTITY, multiply, rotate, slerp, v3 } from "@/lib/try-on/quat";
import { solvePose, toRig, WorldSmoother } from "@/lib/try-on/skeleton";

const close = (a: V3, b: V3, digits = 5) => a.forEach((value, i) => expect(value).toBeCloseTo(b[i]!, digits));

describe("quaternions", () => {
  it("rotate the shortest way from one direction to another", () => {
    const q = fromUnitVectors([1, 0, 0], [0, 1, 0]);
    close(rotate(q, [1, 0, 0]), [0, 1, 0]);
    close(rotate(fromUnitVectors([0, 0, 1], [0, 0, -1]), [0, 0, 1]), [0, 0, -1]);
  });

  it("build a rotation from its axes", () => {
    expect(angleBetween(fromBasis([1, 0, 0], [0, 1, 0], [0, 0, 1]), IDENTITY)).toBeCloseTo(0, 6);
    const turned = fromBasis([0, 0, -1], [0, 1, 0], [1, 0, 0]);
    close(rotate(turned, [1, 0, 0]), [0, 0, -1]);
    close(rotate(turned, [0, 0, 1]), [1, 0, 0]);
  });

  it("compose, invert and interpolate", () => {
    const a = fromUnitVectors([1, 0, 0], [0, 1, 0]);
    close(rotate(multiply(conjugate(a), a), [0.3, 0.4, 0.5]), [0.3, 0.4, 0.5]);
    const half = slerp(IDENTITY, a, 0.5);
    expect(angleBetween(IDENTITY, half)).toBeCloseTo(Math.PI / 4, 5);
  });
});

/**
 * MediaPipe world landmarks for a person facing the camera: metres, x to the image's right (their
 * left), y down, z away from the camera. Arms are given as directions from each shoulder.
 */
function person({ turn = 0, armL = [0.2, 1, 0] as V3, armR = [-0.2, 1, 0] as V3, hidden = [] as number[] } = {}): Landmark[] {
  const world: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0.95 }));
  // Rotate about the vertical axis by `turn`: positive takes the left shoulder away from the camera.
  const place = (x: number, y: number, z: number): Landmark => ({ x: x * Math.cos(turn) - z * Math.sin(turn), y, z: x * Math.sin(turn) + z * Math.cos(turn), visibility: 0.95 });
  world[11] = place(0.2, -0.5, 0);
  world[12] = place(-0.2, -0.5, 0);
  world[23] = place(0.1, 0, 0);
  world[24] = place(-0.1, 0, 0);
  const limb = (from: Landmark, dir: V3, length: number) => ({ x: from.x + dir[0] * length, y: from.y + dir[1] * length, z: from.z + dir[2] * length, visibility: 0.95 });
  const dl = v3.normalize(armL);
  const dr = v3.normalize(armR);
  world[13] = limb(world[11]!, dl, 0.3);
  world[15] = limb(world[13]!, dl, 0.25);
  world[14] = limb(world[12]!, dr, 0.3);
  world[16] = limb(world[14]!, dr, 0.25);
  for (const index of hidden) world[index] = { ...world[index]!, visibility: 0.1 };
  return world;
}

describe("pose from world landmarks", () => {
  it("maps MediaPipe's camera axes onto the rig: left is +X, up is +Y, toward the camera is +Z", () => {
    close(toRig({ x: 0.2, y: -0.5, z: -0.1 }), [0.2, 0.5, 0.1]);
  });

  it("reads a person facing the camera as the rest pose", () => {
    const pose = solvePose(person())!;
    expect(angleBetween(pose.chest, IDENTITY)).toBeLessThan(1e-6);
    expect(angleBetween(pose.hips, IDENTITY)).toBeLessThan(1e-6);
    expect(pose.shoulderWidth).toBeCloseTo(0.4, 6);
    expect(pose.yaw).toBeCloseTo(0, 6);
  });

  it("reads a turn as a rotation about the spine", () => {
    const pose = solvePose(person({ turn: 0.4 }))!;
    expect(pose.yaw).toBeCloseTo(0.4, 5);
    // The left shoulder going back is a turn to the wearer's left: the chest now faces toward +X.
    const forward = rotate(pose.chest as Q, [0, 0, 1]);
    expect(forward[0]).toBeCloseTo(Math.sin(0.4), 5);
    expect(forward[2]).toBeCloseTo(Math.cos(0.4), 5);
  });

  it("points each arm where the landmarks put it", () => {
    const pose = solvePose(person({ armL: [1, 0, 0], armR: [0, 0, -1] }))!;
    // Raised sideways: out along +X. Reaching toward the camera: +Z in the rig (z is negative toward the lens).
    close(pose.armL.upper, [1, 0, 0]);
    close(pose.armR.upper, [0, 0, 1]);
    expect(pose.armL.upperLength).toBeCloseTo(0.3, 6);
    expect(pose.armL.seen).toBe(true);
  });

  it("lets an unseen arm hang instead of guessing", () => {
    const pose = solvePose(person({ hidden: [13, 15] }))!;
    expect(pose.armL.seen).toBe(false);
    expect(pose.armL.upper[1]).toBeLessThan(-0.9);
    expect(pose.armR.seen).toBe(true);
  });

  it("gives no pose without both shoulders", () => {
    expect(solvePose(person({ hidden: [11] }))).toBeNull();
  });

  it("holds still when the landmarks only jitter", () => {
    const smoother = new WorldSmoother();
    let last: Landmark[] = [];
    for (let frame = 0; frame < 60; frame += 1) {
      const jitter = person().map((landmark, index) => (index === 13 ? { ...landmark, z: landmark.z + (frame % 2 ? 0.02 : -0.02) } : landmark));
      last = smoother.smooth(jitter, frame / 30);
    }
    expect(Math.abs(last[13]!.z)).toBeLessThan(0.01);
  });
});

describe("light estimate", () => {
  const frame = (r: number, g: number, b: number, rightBoost = 0) => {
    const data = new Uint8ClampedArray(8 * 4 * 4);
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const i = (y * 8 + x) * 4;
        const boost = x >= 4 ? rightBoost : 0;
        data.set([Math.min(255, r + boost), Math.min(255, g + boost), Math.min(255, b + boost), 255], i);
      }
    }
    return estimateLight(data, 8, 4);
  };

  it("measures brightness and the light's colour", () => {
    const warm = frame(200, 150, 100);
    expect(warm.tint[0]).toBe(1);
    expect(warm.tint[2]).toBeLessThan(warm.tint[1]);
    expect(frame(230, 230, 230).luminance).toBeGreaterThan(frame(60, 60, 60).luminance);
  });

  it("finds the brighter side", () => {
    expect(frame(80, 80, 80, 120).balance).toBeGreaterThan(0.2);
  });

  it("reads the picture's black and white points and matches the render to them", () => {
    const dim = frame(40, 40, 40, 100);
    expect(dim.black).toBeCloseTo(40 / 255, 2);
    expect(dim.white).toBeCloseTo(140 / 255, 2);
    // A lifted, low-contrast webcam picture asks for lower contrast; a full-range one leaves the render alone.
    const lifted = cameraMatchFilter({ ...dim, black: 0.1, white: 0.8 });
    expect(lifted).toMatch(/^contrast\(0\.80\d\) brightness\(1\.02\d\)$/);
    expect(cameraMatchFilter({ ...dim, black: 0, white: 1 })).toBe("contrast(1.000) brightness(1.000)");
  });

  it("keeps a white garment white in a room full of dark things, and dims it with the room", () => {
    // Where the render's black and white end up on screen.
    const range = (estimate: LightEstimate) => {
      const [contrast, brightness] = cameraMatchFilter(estimate).match(/[\d.]+/g)!.map(Number) as [number, number];
      return { black: (0.5 - 0.5 * contrast) * brightness, white: Math.min(1, lightingFor(estimate).exposure) * (0.5 + 0.5 * contrast) * brightness };
    };
    const room: LightEstimate = { luminance: 0.45, tint: [1, 1, 1], balance: 0, black: 0.05, white: 0.8 };
    // A dark jacket and curtains lower the picture's mean; the light on the wearer is the same.
    expect(range({ ...room, luminance: 0.1 }).white).toBeGreaterThan(0.85);
    expect(range({ ...room, luminance: 0.02, white: 0.3 }).white).toBeLessThan(0.4);
    // A bright picture with nothing dark in it does not grey out a black garment.
    expect(range({ ...room, black: 0.45, white: 0.9 }).black).toBeLessThan(0.11);
  });

  it("lifts a catalogue black enough to show its folds, keeping lighter colours", () => {
    const black = fabricAlbedo("#17171A");
    expect(0.2126 * black.r + 0.7152 * black.g + 0.0722 * black.b).toBeCloseTo(0.012, 3);
    expect(black.b).toBeGreaterThan(black.r);
    const milk = fabricAlbedo("#EFE9DD");
    expect(milk.getHexString()).toBe("efe9dd");
  });

  it("keeps exposure in a readable range and changes it gradually", () => {
    expect(lightingFor(frame(0, 0, 0)).exposure).toBeGreaterThanOrEqual(0.55);
    expect(lightingFor(frame(255, 255, 255)).exposure).toBeLessThanOrEqual(1.35);
    const halfway = blendLight(frame(0, 0, 0), frame(255, 255, 255), 0.25);
    expect(halfway.luminance).toBeGreaterThan(0);
    expect(halfway.luminance).toBeLessThan(0.5);
  });
});
