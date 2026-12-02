import type { BodyProfile, BoneName } from "../../src/lib/garments/body";
import { RIG } from "../../src/lib/garments/body";
import type { Vec3 } from "./vec";
import { add, cross, len, lerp3, normalize, scale, sub } from "./vec";

/*
 * A measured mannequin built from a body profile: a torso lofted through superellipse
 * cross-sections whose perimeters equal the profile's circumferences, tapered tubes for the
 * neck, arms, hands and thighs, an ellipsoid head, and the rig's joints in its rest A-pose.
 * Metres, +Y up, +Z forward, +X the wearer's left. It is a dress form for draping and fitting,
 * not an anatomical model: it has the measured girths where they are measured, and smooth
 * interpolation between them.
 */

export type Section = { y: number; a: number; b: number; cz: number; n: number };
export type Tube = { name: string; points: Vec3[]; radii: number[] };
export type Ellipsoid = { center: Vec3; radii: Vec3 };

export type Mannequin = {
  profile: BodyProfile;
  /** Torso cross-sections, bottom to top. */
  sections: Section[];
  tubes: Tube[];
  head: Ellipsoid;
  joints: Record<BoneName, Vec3>;
  /** Heights and points the garment placement reads. */
  marks: {
    yNeck: number;
    yNeckTop: number;
    yShoulder: number;
    yArmpit: number;
    yChest: number;
    yWaist: number;
    yHip: number;
    yBottom: number;
    shoulderPointL: Vec3;
    shoulderPointR: Vec3;
    wristL: Vec3;
    wristR: Vec3;
    armDirL: Vec3;
    armDirR: Vec3;
  };
};

/** Perimeter of the superellipse |x/a|^n + |z/b|^n = 1, numerically. */
export function superellipsePerimeter(a: number, b: number, n: number, steps = 720): number {
  let total = 0;
  let previous = superellipsePoint(a, b, n, 0);
  for (let i = 1; i <= steps; i += 1) {
    const point = superellipsePoint(a, b, n, (i / steps) * Math.PI * 2);
    total += Math.hypot(point[0] - previous[0], point[1] - previous[1]);
    previous = point;
  }
  return total;
}

/** The point at parameter t on the superellipse, as [x, z]. */
export function superellipsePoint(a: number, b: number, n: number, t: number): [number, number] {
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [a * Math.sign(c) * Math.abs(c) ** (2 / n), b * Math.sign(s) * Math.abs(s) ** (2 / n)];
}

/** A cross-section whose perimeter is `circumference`, `depthRatio` times as deep as it is wide. */
function sectionFromGirth(y: number, circumference: number, depthRatio: number, n: number, cz = 0): Section {
  const unit = superellipsePerimeter(1, depthRatio, n);
  const a = circumference / unit;
  return { y, a, b: a * depthRatio, cz, n };
}

/** The torso's cross-section at height y, interpolated, or null above or below the torso. */
export function sectionAt(sections: readonly Section[], y: number): Section | null {
  if (y < sections[0]!.y || y > sections[sections.length - 1]!.y) return null;
  for (let i = 1; i < sections.length; i += 1) {
    const upper = sections[i]!;
    if (y <= upper.y) {
      const lower = sections[i - 1]!;
      const t = upper.y === lower.y ? 0 : (y - lower.y) / (upper.y - lower.y);
      // Smoothstep between sections, so the loft has no creases at the measured heights.
      const s = t * t * (3 - 2 * t);
      return { y, a: lower.a + (upper.a - lower.a) * s, b: lower.b + (upper.b - lower.b) * s, cz: lower.cz + (upper.cz - lower.cz) * s, n: lower.n + (upper.n - lower.n) * s };
    }
  }
  return sections[sections.length - 1]!;
}

export function buildMannequin(profile: BodyProfile): Mannequin {
  const cm = (value: number) => value / 100;
  const H = cm(profile.heightCm);
  const k = H / 1.78;

  const yNeck = 0.83 * H;
  const yNeckTop = 0.875 * H;
  const yShoulder = yNeck - 0.032 * k;
  const yArmpit = yShoulder - 0.12 * k;
  const yChest = yShoulder - 0.165 * k;
  const yWaist = yNeck - cm(profile.torsoLengthCm);
  const yHip = yWaist - 0.19 * k;
  const yBottom = yHip - 0.1 * k;

  const halfShoulders = cm(profile.shoulderWidthCm) / 2;
  const sections: Section[] = [
    sectionFromGirth(yBottom, cm(profile.hipCm) * 0.9, 0.78, 2.2, 0),
    sectionFromGirth(yHip, cm(profile.hipCm), 0.72, 2.4, -0.008 * k),
    sectionFromGirth(yWaist, cm(profile.waistCm), 0.76, 2.2, 0),
    sectionFromGirth(yChest, cm(profile.chestCm), 0.72, 2.5, 0.006 * k),
    sectionFromGirth(yArmpit, cm(profile.chestCm) * 0.98, 0.68, 2.7, 0.002 * k),
    // The shoulder line: acromion to acromion, flat front to back, boxy.
    { y: yShoulder - 0.012 * k, a: halfShoulders - 0.012 * k, b: 0.088 * k, cz: -0.008 * k, n: 3 },
    { y: yShoulder + 0.008 * k, a: halfShoulders - 0.05 * k, b: 0.078 * k, cz: -0.01 * k, n: 2.6 },
    sectionFromGirth(yNeck, cm(profile.neckCm) * 1.12, 0.86, 2.1, -0.014 * k),
  ];

  const neckRadius = cm(profile.neckCm) / (2 * Math.PI);
  const angle = (RIG.aPoseDegrees * Math.PI) / 180;
  const armDirL: Vec3 = normalize([Math.sin(angle), -Math.cos(angle), 0.04]);
  const armDirR: Vec3 = [-armDirL[0], armDirL[1], armDirL[2]];
  const armLength = cm(profile.armLengthCm);
  const upperArm = armLength * 0.56;
  const forearm = armLength * 0.44;
  const upperArmRadius = cm(profile.upperArmCm) / (2 * Math.PI);
  const wristRadius = cm(profile.wristCm) / (2 * Math.PI);

  const shoulderPointL: Vec3 = [halfShoulders, yShoulder, -0.008 * k];
  const shoulderPointR: Vec3 = [-halfShoulders, yShoulder, -0.008 * k];
  // The ball of the shoulder sits a little inside and below the acromion.
  const shoulderJointL: Vec3 = [halfShoulders - 0.04 * k, yShoulder - 0.038 * k, -0.008 * k];
  const shoulderJointR: Vec3 = [-shoulderJointL[0], shoulderJointL[1], shoulderJointL[2]];
  const elbowL = add(shoulderJointL, scale(armDirL, upperArm - 0.02 * k));
  const elbowR = add(shoulderJointR, scale(armDirR, upperArm - 0.02 * k));
  const wristL = add(elbowL, scale(armDirL, forearm));
  const wristR = add(elbowR, scale(armDirR, forearm));
  const handL = add(wristL, scale(armDirL, 0.18 * k));
  const handR = add(wristR, scale(armDirR, 0.18 * k));

  const arm = (name: string, joint: Vec3, elbow: Vec3, wrist: Vec3): Tube => ({
    name,
    points: [add(joint, scale(normalize(sub(elbow, joint)), -0.015 * k)), lerp3(joint, elbow, 0.35), elbow, lerp3(elbow, wrist, 0.45), wrist],
    radii: [0.052 * k, upperArmRadius, upperArmRadius * 0.78, wristRadius * 1.3, wristRadius],
  });
  const hand = (name: string, wrist: Vec3, end: Vec3): Tube => ({ name, points: [wrist, lerp3(wrist, end, 0.5), end], radii: [wristRadius * 1.05, 0.03 * k, 0.018 * k] });

  const hipJointL: Vec3 = [0.09 * k, yHip - 0.04 * k, 0];
  const hipJointR: Vec3 = [-0.09 * k, yHip - 0.04 * k, 0];
  const kneeL: Vec3 = [0.1 * k, 0.285 * H, 0.01 * k];
  const kneeR: Vec3 = [-0.1 * k, 0.285 * H, 0.01 * k];
  const thighRadius = (cm(profile.hipCm) / (2 * Math.PI)) * 0.52;
  const leg = (name: string, hip: Vec3, knee: Vec3): Tube => ({ name, points: [hip, lerp3(hip, knee, 0.5), knee], radii: [thighRadius, thighRadius * 0.82, 0.055 * k] });

  const tubes: Tube[] = [
    { name: "neck", points: [[0, yNeck - 0.03 * k, -0.014 * k], [0, yNeckTop, -0.004 * k]], radii: [neckRadius * 1.05, neckRadius * 0.95] },
    arm("arm_L", shoulderJointL, elbowL, wristL),
    arm("arm_R", shoulderJointR, elbowR, wristR),
    hand("hand_L", wristL, handL),
    hand("hand_R", wristR, handR),
    leg("leg_L", hipJointL, kneeL),
    leg("leg_R", hipJointR, kneeR),
  ];

  const head: Ellipsoid = { center: [0, yNeckTop + 0.085 * k, 0.012 * k], radii: [0.077 * k, 0.112 * k, 0.098 * k] };

  const joints: Record<BoneName, Vec3> = {
    hips: [0, yHip, 0],
    spine: [0, yWaist, 0],
    chest: [0, yArmpit, 0],
    neck: [0, yNeck - 0.02 * k, -0.014 * k],
    head: [0, yNeckTop, -0.004 * k],
    shoulder_L: [0.03 * k, yShoulder - 0.01 * k, 0.01 * k],
    upper_arm_L: shoulderJointL,
    forearm_L: elbowL,
    hand_L: wristL,
    shoulder_R: [-0.03 * k, yShoulder - 0.01 * k, 0.01 * k],
    upper_arm_R: shoulderJointR,
    forearm_R: elbowR,
    hand_R: wristR,
    thigh_L: hipJointL,
    shin_L: kneeL,
    thigh_R: hipJointR,
    shin_R: kneeR,
  };

  return {
    profile,
    sections,
    tubes,
    head,
    joints,
    marks: { yNeck, yNeckTop, yShoulder, yArmpit, yChest, yWaist, yHip, yBottom, shoulderPointL, shoulderPointR, wristL, wristR, armDirL, armDirR },
  };
}

/* Signed distance, negative inside. The torso's comes from a grid (sdf.ts); these are analytic. */

/** A tube's distance: segments with radii interpolated along them. Close to exact for gently tapering tubes. */
export function tubeDistance(tube: Tube, p: Vec3): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < tube.points.length; i += 1) {
    const a = tube.points[i - 1]!;
    const b = tube.points[i]!;
    const ab = sub(b, a);
    const t = Math.max(0, Math.min(1, dot3(sub(p, a), ab) / dot3(ab, ab)));
    const radius = tube.radii[i - 1]! + (tube.radii[i]! - tube.radii[i - 1]!) * t;
    best = Math.min(best, len(sub(p, add(a, scale(ab, t)))) - radius);
  }
  return best;
}

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Inigo Quilez's ellipsoid bound: exact on the surface, good near it. */
export function ellipsoidDistance(ellipsoid: Ellipsoid, p: Vec3): number {
  const q = sub(p, ellipsoid.center);
  const [rx, ry, rz] = ellipsoid.radii;
  const k0 = Math.hypot(q[0] / rx, q[1] / ry, q[2] / rz);
  const k1 = Math.hypot(q[0] / (rx * rx), q[1] / (ry * ry), q[2] / (rz * rz));
  return k1 === 0 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}

/** True when p is inside the torso loft. */
export function insideTorso(sections: readonly Section[], p: Vec3): boolean {
  const section = sectionAt(sections, p[1]);
  if (!section) return false;
  return Math.abs(p[0] / section.a) ** section.n + Math.abs((p[2] - section.cz) / section.b) ** section.n <= 1;
}

/* Triangle meshes, for the depth occluder, the viewer and the torso's distance grid. */

export type BodyMesh = { positions: number[]; indices: number[]; parts: { name: string; start: number; count: number }[] };

const SEGMENTS = 40;

/** Rings of the torso loft, closed at the bottom and open at the neck (the neck tube continues it). */
function torsoRings(sections: readonly Section[], ringCount = 46): Vec3[][] {
  const bottom = sections[0]!.y;
  const top = sections[sections.length - 1]!.y;
  const rings: Vec3[][] = [];
  for (let r = 0; r < ringCount; r += 1) {
    // Clamped: the last ring's sum can land a hair above the top section.
    const y = Math.min(top, bottom + ((top - bottom) * r) / (ringCount - 1));
    const section = sectionAt(sections, y)!;
    const ring: Vec3[] = [];
    for (let s = 0; s < SEGMENTS; s += 1) {
      const [x, z] = superellipsePoint(section.a, section.b, section.n, (s / SEGMENTS) * Math.PI * 2);
      ring.push([x, y, z + section.cz]);
    }
    rings.push(ring);
  }
  return rings;
}

/**
 * Adds a ring sequence as a surface with outward normals. The side's winding is read from its
 * first quad; each cap triangle is wound so its normal points away from the body along the axis.
 */
function addRings(mesh: BodyMesh, rings: Vec3[][], capStart: Vec3 | null, capEnd: Vec3 | null) {
  const base = mesh.positions.length / 3;
  for (const ring of rings) for (const point of ring) mesh.positions.push(...point);
  const segments = rings[0]!.length;
  const outward = orientationOf(rings);
  for (let r = 1; r < rings.length; r += 1) {
    for (let s = 0; s < segments; s += 1) {
      const next = (s + 1) % segments;
      const a = base + (r - 1) * segments + s;
      const b = base + (r - 1) * segments + next;
      const c = base + r * segments + next;
      const d = base + r * segments + s;
      if (outward) mesh.indices.push(a, b, c, a, c, d);
      else mesh.indices.push(a, c, b, a, d, c);
    }
  }
  const at = (index: number): Vec3 => [mesh.positions[index * 3]!, mesh.positions[index * 3 + 1]!, mesh.positions[index * 3 + 2]!];
  const cap = (pole: Vec3, ringIndex: number, inward: Vec3) => {
    const poleIndex = mesh.positions.length / 3;
    mesh.positions.push(...pole);
    // Away from the body is away from the neighbouring ring.
    const away = normalize(sub(ringCenter(rings[ringIndex]!), inward));
    for (let s = 0; s < segments; s += 1) {
      const a = base + ringIndex * segments + s;
      const b = base + ringIndex * segments + ((s + 1) % segments);
      const normal = cross(sub(at(a), pole), sub(at(b), pole));
      if (dot3(normal, away) >= 0) mesh.indices.push(poleIndex, a, b);
      else mesh.indices.push(poleIndex, b, a);
    }
  };
  if (capStart) cap(capStart, 0, ringCenter(rings[1]!));
  if (capEnd) cap(capEnd, rings.length - 1, ringCenter(rings[rings.length - 2]!));
}

const ringCenter = (ring: readonly Vec3[]): Vec3 => scale(ring.reduce<Vec3>((sum, point) => add(sum, point), [0, 0, 0]), 1 / ring.length);

/** Rings along a tube with a parallel-transported frame, so the surface never twists. */
function tubeRings(tube: Tube, perSegment = 6, segments = 20): Vec3[][] {
  const rings: Vec3[][] = [];
  let normal: Vec3 | null = null;
  for (let i = 1; i < tube.points.length; i += 1) {
    const a = tube.points[i - 1]!;
    const b = tube.points[i]!;
    const axis = normalize(sub(b, a));
    if (!normal) {
      const helper: Vec3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      normal = normalize(cross(axis, helper));
    } else {
      normal = normalize(sub(normal, scale(axis, dot3(normal, axis))));
    }
    const binormal = cross(axis, normal);
    const steps = i === tube.points.length - 1 ? perSegment + 1 : perSegment;
    for (let j = 0; j < steps; j += 1) {
      const t = j / perSegment;
      const center = lerp3(a, b, t);
      const radius = tube.radii[i - 1]! + (tube.radii[i]! - tube.radii[i - 1]!) * t;
      const ring: Vec3[] = [];
      for (let s = 0; s < segments; s += 1) {
        const theta = (s / segments) * Math.PI * 2;
        ring.push(add(center, add(scale(normal, Math.cos(theta) * radius), scale(binormal, Math.sin(theta) * radius))));
      }
      rings.push(ring);
    }
  }
  return rings;
}

function ellipsoidMesh(mesh: BodyMesh, ellipsoid: Ellipsoid, rings = 18, segments = 28) {
  const list: Vec3[][] = [];
  for (let r = 1; r < rings; r += 1) {
    const phi = (r / rings) * Math.PI;
    const ring: Vec3[] = [];
    for (let s = 0; s < segments; s += 1) {
      const theta = (s / segments) * Math.PI * 2;
      ring.push([
        ellipsoid.center[0] + ellipsoid.radii[0] * Math.sin(phi) * Math.cos(theta),
        ellipsoid.center[1] - ellipsoid.radii[1] * Math.cos(phi),
        ellipsoid.center[2] - ellipsoid.radii[2] * Math.sin(phi) * Math.sin(theta),
      ]);
    }
    list.push(ring);
  }
  addRings(mesh, list, [ellipsoid.center[0], ellipsoid.center[1] - ellipsoid.radii[1], ellipsoid.center[2]], [ellipsoid.center[0], ellipsoid.center[1] + ellipsoid.radii[1], ellipsoid.center[2]]);
}

/** The whole mannequin as one mesh with named parts: torso, neck, head, arms, hands, legs. */
export function mannequinMesh(body: Mannequin): BodyMesh {
  const mesh: BodyMesh = { positions: [], indices: [], parts: [] };
  const part = (name: string, build: () => void) => {
    const start = mesh.indices.length;
    build();
    mesh.parts.push({ name, start, count: mesh.indices.length - start });
  };
  part("torso", () => {
    const rings = torsoRings(body.sections);
    addRings(mesh, rings, [0, body.sections[0]!.y, 0], null);
  });
  for (const tube of body.tubes) {
    part(tube.name, () => {
      const rings = tubeRings(tube);
      addRings(mesh, rings, tube.points[0]!, tube.points[tube.points.length - 1]!);
    });
  }
  part("head", () => ellipsoidMesh(mesh, body.head));
  return mesh;
}

/** Whether a ring sequence winds counter-clockwise seen from outside, decided from its first quad. */
function orientationOf(rings: Vec3[][]): boolean {
  const a = rings[0]![0]!;
  const b = rings[0]![1]!;
  const c = rings[1]![1]!;
  const normal = cross(sub(b, a), sub(c, a));
  return dot3(normal, sub(a, ringCenter(rings[0]!))) > 0;
}

/** The torso mesh alone, for its distance grid. */
export function torsoMesh(body: Mannequin): { positions: number[]; indices: number[] } {
  const mesh: BodyMesh = { positions: [], indices: [], parts: [] };
  const rings = torsoRings(body.sections, 60);
  const top = body.sections[body.sections.length - 1]!;
  addRings(mesh, rings, [0, body.sections[0]!.y, 0], [0, top.y, top.cz]);
  return { positions: mesh.positions, indices: mesh.indices };
}
