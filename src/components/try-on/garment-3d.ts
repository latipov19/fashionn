"use client";

import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { LightEstimate } from "@/lib/try-on/light";
import { lightingFor, NEUTRAL_LIGHT } from "@/lib/try-on/light";
import type { Q, V3 } from "@/lib/try-on/quat";
import type { BodyPose } from "@/lib/try-on/skeleton";
import { spineRotation } from "@/lib/try-on/skeleton";

/*
 * The 3D garment over the camera picture. A garment GLB from the pipeline (docs/GARMENTS.md)
 * holds the garment, skinned to the rig, and the dress form it was draped on. Each frame the rig
 * is posed from the wearer's world landmarks, scaled to their shoulders, and an orthographic
 * camera is fitted so the rig's shoulder joints land on the shoulders seen in the picture.
 *
 * The dress form is drawn twice and never seen: first into depth only, so the garment's inside
 * and back are hidden behind the wearer; then as a shadow catcher, so the garment's shadow falls
 * on the wearer's neck and chest. Lighting follows a light estimate from the camera frame.
 */

export type ScreenAnchors = {
  /** Shoulder joints in frame pixels (unmirrored), the points the rig is fitted to. */
  shoulderL: [number, number];
  shoulderR: [number, number];
  /** Hip midpoint in frame pixels, when seen: a second scale reference for a body turned side-on. */
  hipMid: [number, number] | null;
};

export type Projected = {
  /** The garment's neckline front, the neck base and the wrist joints, in frame pixels. */
  neckBase: [number, number];
  chin: [number, number];
  wristL: [number, number];
  wristR: [number, number];
  /** Pixels per metre at the wearer's distance. */
  scale: number;
};

export type Garment3D = {
  load: (url: string, color: string) => Promise<void>;
  setColor: (color: string) => void;
  /** Poses, fits and draws one frame. Returns where the rig's key points landed. */
  render: (frame: { width: number; height: number }, pose: BodyPose, anchors: ScreenAnchors, light: LightEstimate | null) => Projected | null;
  clear: () => void;
  setQuality: (quality: "high" | "low") => void;
  readonly loadedUrl: string | null;
  readonly info: { triangles: number; calls: number };
  dispose: () => void;
};

/**
 * The darkest base colour a garment is drawn with. A catalogue black such as #17171A decodes to
 * under 1 %, which hides the folds; highlights and fuzz then add to this, as on real black cotton.
 * Darker colours are lifted to this floor, keeping their hue.
 */
const MIN_FABRIC_ALBEDO = 0.012;

/** Highlights against solid plastic: a weave scatters most of them, and at full strength they grey out black. */
const FABRIC_SPECULAR = 0.4;
/** Fuzz against the fabric's own colour. */
const FABRIC_SHEEN = 0.5;

export function fabricAlbedo(hex: string): THREE.Color {
  const color = new THREE.Color(hex);
  const luminance = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
  if (luminance >= MIN_FABRIC_ALBEDO) return color;
  if (luminance <= 1e-5) return new THREE.Color(MIN_FABRIC_ALBEDO, MIN_FABRIC_ALBEDO, MIN_FABRIC_ALBEDO);
  return color.multiplyScalar(MIN_FABRIC_ALBEDO / luminance);
}

const ARM_LENGTH_CLAMP: [number, number] = [0.85, 1.18];

const toQuat = (q: Q) => new THREE.Quaternion(q[0], q[1], q[2], q[3]);
const toVec = (v: V3) => new THREE.Vector3(v[0], v[1], v[2]);
const clamp = (value: number, [min, max]: [number, number]) => Math.min(max, Math.max(min, value));

type Rig = {
  root: THREE.Object3D;
  bones: Map<string, THREE.Bone>;
  /** Rest world positions of every joint, metres. */
  rest: Map<string, THREE.Vector3>;
  restLocal: Map<string, THREE.Vector3>;
  garmentMaterials: THREE.MeshStandardMaterial[];
  trimMaterials: THREE.MeshStandardMaterial[];
  disposables: { dispose: () => void }[];
};

/** Frees a loaded scene that was never shown. */
function disposeScene(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const material of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[]) {
      material.normalMap?.dispose();
      material.dispose();
    }
  });
}

export function createGarment3D(canvas: HTMLCanvasElement): Garment3D {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance", premultipliedAlpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  // Plain PCF with a filter radius: soft enough at this distance, far cheaper than PCFSoft on a laptop GPU.
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;
  scene.environmentIntensity = 0.85;

  const hemisphere = new THREE.HemisphereLight(0xffffff, 0x3a3a40, 1.1);
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.set(768, 768);
  key.shadow.camera.left = -0.7;
  key.shadow.camera.right = 0.7;
  key.shadow.camera.top = 0.7;
  key.shadow.camera.bottom = -0.7;
  key.shadow.camera.near = 0.1;
  key.shadow.camera.far = 6;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.012;
  key.shadow.radius = 3;
  const fill = new THREE.DirectionalLight(0xffffff, 0.45);
  // From above and behind: catches the top of the shoulders and the hood, so a dark garment keeps its outline.
  const rim = new THREE.DirectionalLight(0xffffff, 0.7);
  scene.add(hemisphere, key, key.target, fill, rim);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  camera.position.set(0, 0, 5);
  scene.add(camera);

  let rig: Rig | null = null;
  let loadedUrl: string | null = null;
  /** Counts calls to load, so a slow download cannot replace a garment chosen after it. */
  let attempt = 0;
  // Below the camera's resolution: the canvas is stretched back and softened, which a webcam picture hides.
  let renderScale = 0.85;
  let lastScale = 0;

  const disposeRig = () => {
    if (!rig) return;
    scene.remove(rig.root);
    for (const item of rig.disposables) item.dispose();
    rig = null;
    loadedUrl = null;
  };

  const setColor = (color: string) => {
    if (!rig) return;
    const albedo = fabricAlbedo(color);
    for (const material of rig.garmentMaterials) material.color.copy(albedo);
    // Rib trim is knitted from the same yarn, a shade darker for its deeper texture.
    for (const material of rig.trimMaterials) material.color.copy(albedo).multiplyScalar(0.88);
    for (const material of [...rig.garmentMaterials, ...rig.trimMaterials]) {
      if (!(material instanceof THREE.MeshPhysicalMaterial)) continue;
      // The file's fuzz is tinted for the colour it was built in; it has to follow the one on show.
      material.sheenColor.copy(material.color).multiplyScalar(FABRIC_SHEEN);
      material.specularIntensity = FABRIC_SPECULAR;
    }
  };

  const load = async (url: string, color: string) => {
    const id = ++attempt;
    if (loadedUrl === url && rig) {
      setColor(color);
      return;
    }
    const gltf: GLTF = await new GLTFLoader().loadAsync(url);
    if (id !== attempt) {
      disposeScene(gltf.scene);
      return;
    }
    disposeRig();
    const bones = new Map<string, THREE.Bone>();
    const garmentMaterials: THREE.MeshStandardMaterial[] = [];
    const trimMaterials: THREE.MeshStandardMaterial[] = [];
    const disposables: { dispose: () => void }[] = [];
    let occluder: THREE.SkinnedMesh | null = null;
    gltf.scene.traverse((object) => {
      if ((object as THREE.Bone).isBone) bones.set(object.name, object as THREE.Bone);
      const mesh = object as THREE.SkinnedMesh;
      if (!mesh.isMesh) return;
      disposables.push(mesh.geometry);
      mesh.frustumCulled = false;
      if (object.userData.role === "occluder" || object.name.includes("occluder")) {
        occluder = mesh;
        return;
      }
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials as THREE.MeshStandardMaterial[]) {
        disposables.push(material);
        if (material.normalMap) disposables.push(material.normalMap);
        (material.name === "rib-knit" ? trimMaterials : garmentMaterials).push(material);
      }
    });
    if (!occluder) throw new Error("garment GLB has no body occluder");
    const body = occluder as THREE.SkinnedMesh;
    // 1. Depth only: hides what is behind the wearer.
    (body.material as THREE.Material).dispose();
    body.material = new THREE.MeshBasicMaterial({ colorWrite: false });
    body.renderOrder = -1;
    disposables.push(body.material);
    // 2. The same body as a shadow catcher, drawn after the garment, transparent but for shadows.
    // Soft: the dress form only approximates the wearer, so its shadows are a hint of contact, not a cast shape.
    const shadowMaterial = new THREE.ShadowMaterial({ opacity: 0.2, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const catcher = new THREE.SkinnedMesh(body.geometry, shadowMaterial);
    catcher.bind(body.skeleton, body.bindMatrix);
    catcher.receiveShadow = true;
    catcher.frustumCulled = false;
    catcher.renderOrder = 2;
    body.parent?.add(catcher);
    disposables.push(shadowMaterial);

    gltf.scene.updateMatrixWorld(true);
    const rest = new Map<string, THREE.Vector3>();
    const restLocal = new Map<string, THREE.Vector3>();
    for (const [name, bone] of bones) {
      rest.set(name, bone.getWorldPosition(new THREE.Vector3()));
      restLocal.set(name, bone.position.clone());
    }
    for (const name of ["hips", "upper_arm_L", "upper_arm_R", "forearm_L", "forearm_R", "hand_L", "hand_R", "neck", "head"]) {
      if (!bones.has(name)) throw new Error(`garment GLB has no ${name} bone`);
    }
    scene.add(gltf.scene);
    rig = { root: gltf.scene, bones, rest, restLocal, garmentMaterials, trimMaterials, disposables };
    loadedUrl = url;
    lastScale = 0;
    setColor(color);
  };

  /** Aims a bone so its rest direction points along `target`, keeping the twist its parent gives it. */
  const aim = (current: Rig, name: string, child: string, parentWorld: THREE.Quaternion, target: V3): THREE.Quaternion => {
    const restDir = current.rest.get(child)!.clone().sub(current.rest.get(name)!).normalize();
    const now = restDir.clone().applyQuaternion(parentWorld);
    const delta = new THREE.Quaternion().setFromUnitVectors(now, toVec(target).normalize());
    const world = delta.multiply(parentWorld.clone());
    current.bones.get(name)!.quaternion.copy(parentWorld.clone().invert().multiply(world));
    return world;
  };

  const pose = (current: Rig, body: BodyPose) => {
    const { bones, rest, restLocal } = current;
    const hips = toQuat(body.hips);
    const spine = toQuat(spineRotation(body));
    const chest = toQuat(body.chest);
    bones.get("hips")!.quaternion.copy(hips);
    bones.get("spine")?.quaternion.copy(hips.clone().invert().multiply(spine));
    bones.get("chest")?.quaternion.copy(spine.clone().invert().multiply(chest));
    for (const side of ["L", "R"] as const) {
      const arm = side === "L" ? body.armL : body.armR;
      const shoulder = bones.get(`shoulder_${side}`);
      shoulder?.quaternion.identity();
      const upperWorld = aim(current, `upper_arm_${side}`, `forearm_${side}`, chest, arm.upper);
      aim(current, `forearm_${side}`, `hand_${side}`, upperWorld, arm.lower);
      // Arm segments take the wearer's proportions, within reason, so the cuff ends at their wrist.
      const restUpper = rest.get(`forearm_${side}`)!.distanceTo(rest.get(`upper_arm_${side}`)!);
      const restLower = rest.get(`hand_${side}`)!.distanceTo(rest.get(`forearm_${side}`)!);
      const scale = (rest.get(`upper_arm_L`)!.distanceTo(rest.get(`upper_arm_R`)!) || 1) / Math.max(body.shoulderWidth, 0.2);
      const upperRatio = arm.seen ? clamp((arm.upperLength * scale) / restUpper, ARM_LENGTH_CLAMP) : 1;
      const lowerRatio = arm.seen ? clamp((arm.lowerLength * scale) / restLower, ARM_LENGTH_CLAMP) : 1;
      bones.get(`forearm_${side}`)!.position.copy(restLocal.get(`forearm_${side}`)!).multiplyScalar(upperRatio);
      bones.get(`hand_${side}`)!.position.copy(restLocal.get(`hand_${side}`)!).multiplyScalar(lowerRatio);
    }
    bones.get("neck")?.quaternion.identity();
    bones.get("head")?.quaternion.identity();
  };

  const setQuality = (quality: "high" | "low") => {
    renderScale = quality === "high" ? 0.85 : 0.65;
    renderer.shadowMap.enabled = quality === "high";
    key.castShadow = quality === "high";
  };

  const render: Garment3D["render"] = (frame, body, anchors, light) => {
    const current = rig;
    if (!current) return null;
    const width = Math.round(frame.width * renderScale);
    const height = Math.round(frame.height * renderScale);
    if (canvas.width !== width || canvas.height !== height) renderer.setSize(width, height, false);

    pose(current, body);
    current.root.updateMatrixWorld(true);

    const world = (name: string) => current.bones.get(name)!.getWorldPosition(new THREE.Vector3());
    const shoulderL = world("upper_arm_L");
    const shoulderR = world("upper_arm_R");
    const pixelSpan = Math.hypot(anchors.shoulderL[0] - anchors.shoulderR[0], anchors.shoulderL[1] - anchors.shoulderR[1]);
    const modelSpan = Math.hypot(shoulderL.x - shoulderR.x, shoulderL.y - shoulderR.y);
    let scale = modelSpan > 0.06 ? pixelSpan / modelSpan : lastScale;
    if (anchors.hipMid && modelSpan <= 0.12) {
      // Side-on, the shoulder line is too short to measure; the torso's height still is.
      const hips = world("hips");
      const mid = shoulderL.clone().add(shoulderR).multiplyScalar(0.5);
      const pixelTorso = Math.hypot((anchors.shoulderL[0] + anchors.shoulderR[0]) / 2 - anchors.hipMid[0], (anchors.shoulderL[1] + anchors.shoulderR[1]) / 2 - anchors.hipMid[1]);
      const modelTorso = Math.hypot(mid.x - hips.x, mid.y - hips.y);
      if (modelTorso > 0.1) scale = pixelTorso / modelTorso;
    }
    if (!(scale > 0)) return null;
    lastScale = scale;

    // An orthographic camera in metres whose frame matches the picture: the rig's shoulder
    // midpoint projects onto the picture's shoulder midpoint at `scale` pixels per metre.
    const midX = (shoulderL.x + shoulderR.x) / 2;
    const midY = (shoulderL.y + shoulderR.y) / 2;
    const pixelX = (anchors.shoulderL[0] + anchors.shoulderR[0]) / 2;
    const pixelY = (anchors.shoulderL[1] + anchors.shoulderR[1]) / 2;
    camera.left = midX - pixelX / scale;
    camera.right = midX + (frame.width - pixelX) / scale;
    camera.top = midY + pixelY / scale;
    camera.bottom = midY - (frame.height - pixelY) / scale;
    camera.updateProjectionMatrix();

    const lighting = lightingFor(light ?? NEUTRAL_LIGHT);
    renderer.toneMappingExposure = lighting.exposure;
    hemisphere.color.setRGB(...lighting.color);
    key.color.setRGB(...lighting.color);
    key.position.set(midX + lighting.keyX * 0.9 + 0.35, midY + 1.6, 1.8);
    key.target.position.set(midX, midY - 0.25, 0);
    fill.position.set(midX - lighting.keyX * 0.9 - 0.4, midY + 0.4, 1.5);
    rim.position.set(midX - lighting.keyX * 0.5, midY + 1.2, -1.4);
    rim.color.setRGB(...lighting.color);

    renderer.render(scene, camera);

    const toPixel = (point: THREE.Vector3): [number, number] => [(point.x - camera.left) * scale, (camera.top - point.y) * scale];
    const neck = world("neck");
    const head = world("head");
    return {
      neckBase: toPixel(neck),
      chin: toPixel(head.clone().lerp(neck, -0.6)),
      wristL: toPixel(world("hand_L")),
      wristR: toPixel(world("hand_R")),
      scale,
    };
  };

  return {
    load,
    setColor,
    render,
    clear: () => renderer.clear(),
    setQuality,
    get loadedUrl() {
      return loadedUrl;
    },
    get info() {
      return { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls };
    },
    dispose: () => {
      attempt += 1;
      disposeRig();
      environment.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
