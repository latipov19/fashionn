import type { Material, Node } from "@gltf-transform/core";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRMaterialsSheen } from "@gltf-transform/extensions";
import type { BoneName } from "../../src/lib/garments/body";
import { BONE_PARENT, BONES, RIG } from "../../src/lib/garments/body";
import type { FabricPreset } from "../../src/lib/garments/fabrics";
import { MAX_INFLUENCES } from "./skin";
import type { SkinWeights } from "./skin";
import { normalMap, surfaceFor } from "./textures";
import type { Vec3 } from "./vec";

/*
 * The GLB every garment ships as, to one standard (docs/GARMENTS.md, "Eksport standarti"):
 * metres, +Y up, +Z front, origin on the floor under the body; one skeleton with the rig's bone
 * names in its rest A-pose, identity rotations; the garment as one skinned mesh with a primitive
 * per fabric; and the dress-form the garment was draped on, skinned to the same skeleton, as a
 * node marked `extras.role = "occluder"`, which the try-on draws into depth only so the garment's
 * inside never shows through the wearer.
 */

export type ExportPrimitive = {
  name: string;
  fabric: FabricPreset;
  color: string;
  positions: Float32Array<ArrayBuffer>;
  normals: Float32Array<ArrayBuffer>;
  /** Pattern centimetres; scaled to the fabric's texture tile here. */
  uvCm: Float32Array<ArrayBuffer>;
  skin: SkinWeights;
  /** Baked ambient occlusion per vertex, written as an RGB vertex colour that multiplies the fabric colour. */
  occlusion: Float32Array<ArrayBuffer>;
  indices: Uint32Array<ArrayBuffer>;
};

export type ExportInput = {
  id: string;
  joints: Record<BoneName, Vec3>;
  primitives: ExportPrimitive[];
  occluder: { positions: Float32Array<ArrayBuffer>; normals: Float32Array<ArrayBuffer>; skin: SkinWeights; indices: Uint32Array<ArrayBuffer> };
  extras: Record<string, unknown>;
};

/** sRGB hex to linear RGB, as glTF colour factors are. */
export function linearColor(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [channel((value >> 16) & 255), channel((value >> 8) & 255), channel(value & 255)];
}

export async function exportGarment(input: ExportInput): Promise<{ glb: Uint8Array; triangles: number; vertices: number }> {
  const doc = new Document();
  doc.getRoot().getAsset().generator = "VYBEVERSE garment pipeline";
  const buffer = doc.createBuffer();
  const scene = doc.createScene("garment");
  const root = doc.createNode("garment_root").setExtras({ ...input.extras, rig: { type: RIG.type, version: RIG.version, aPoseDegrees: RIG.aPoseDegrees }, units: RIG.units, up: RIG.up, forward: RIG.forward });
  scene.addChild(root);

  // The skeleton: translations only, so every joint's rest rotation is the identity.
  const bones = {} as Record<BoneName, Node>;
  for (const bone of BONES) {
    const parent = BONE_PARENT[bone];
    const at = input.joints[bone];
    const from = parent ? input.joints[parent] : ([0, 0, 0] as Vec3);
    bones[bone] = doc.createNode(bone).setTranslation([at[0] - from[0], at[1] - from[1], at[2] - from[2]]);
  }
  for (const bone of BONES) {
    const parent = BONE_PARENT[bone];
    if (parent) bones[parent].addChild(bones[bone]);
    else root.addChild(bones[bone]);
  }
  const inverseBind = new Float32Array(BONES.length * 16);
  BONES.forEach((bone, index) => {
    const [x, y, z] = input.joints[bone];
    inverseBind.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1], index * 16);
  });
  const skin = doc
    .createSkin("vybeverse_rig")
    .setSkeleton(bones.hips)
    .setInverseBindMatrices(doc.createAccessor("inverse_bind").setType("MAT4").setArray(inverseBind).setBuffer(buffer));
  for (const bone of BONES) skin.addJoint(bones[bone]);

  const sheenExtension = doc.createExtension(KHRMaterialsSheen);
  const materials = new Map<string, Material>();
  const materialFor = async (primitive: ExportPrimitive) => {
    const key = `${primitive.fabric.id}/${primitive.color}`;
    const existing = materials.get(key);
    if (existing) return existing;
    const surface = surfaceFor(primitive.fabric.kind, primitive.fabric.id);
    const texture = doc.createTexture(`${primitive.fabric.id}_normal`).setImage(await normalMap(surface)).setMimeType("image/png");
    const [r, g, b] = linearColor(primitive.color);
    const material = doc
      .createMaterial(primitive.fabric.id)
      .setBaseColorFactor([r, g, b, 1])
      .setMetallicFactor(0)
      .setRoughnessFactor(primitive.fabric.roughness)
      .setDoubleSided(true)
      .setNormalTexture(texture)
      .setNormalScale(1)
      .setExtras({ fabric: primitive.fabric.id, tileCm: surface.tileCm });
    if (primitive.fabric.sheen > 0) {
      const sheen = sheenExtension
        .createSheen()
        .setSheenColorFactor([Math.min(1, r * 1.6 + 0.08), Math.min(1, g * 1.6 + 0.08), Math.min(1, b * 1.6 + 0.08)].map((value) => value * primitive.fabric.sheen) as [number, number, number])
        .setSheenRoughnessFactor(0.85);
      material.setExtension("KHR_materials_sheen", sheen);
    }
    materials.set(key, material);
    return material;
  };

  const garmentMesh = doc.createMesh("garment");
  let triangles = 0;
  let vertices = 0;
  for (const primitive of input.primitives) {
    // A browser reads a missing value as 0, so one attribute left short draws the garment wrong without any error.
    const count = primitive.positions.length / 3;
    const lengths = { normals: primitive.normals.length / 3, uv: primitive.uvCm.length / 2, joints: primitive.skin.joints.length / 4, weights: primitive.skin.weights.length / 4, occlusion: primitive.occlusion.length / 3 };
    for (const [name, length] of Object.entries(lengths)) if (length !== count) throw new Error(`${primitive.name}: ${name} covers ${length} of ${count} vertices`);
    const surface = surfaceFor(primitive.fabric.kind, primitive.fabric.id);
    const uv = Float32Array.from(primitive.uvCm, (value) => value / surface.tileCm);
    const prim = doc
      .createPrimitive()
      .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(primitive.positions).setBuffer(buffer))
      .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(primitive.normals).setBuffer(buffer))
      .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(uv).setBuffer(buffer))
      .setAttribute("JOINTS_0", doc.createAccessor().setType("VEC4").setArray(primitive.skin.joints).setBuffer(buffer))
      .setAttribute("WEIGHTS_0", doc.createAccessor().setType("VEC4").setArray(primitive.skin.weights).setBuffer(buffer))
      .setAttribute("COLOR_0", doc.createAccessor().setType("VEC3").setArray(primitive.occlusion).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(primitive.indices).setBuffer(buffer))
      .setMaterial(await materialFor(primitive));
    prim.setExtras({ piece: primitive.name });
    garmentMesh.addPrimitive(prim);
    triangles += primitive.indices.length / 3;
    vertices += primitive.positions.length / 3;
  }
  root.addChild(doc.createNode("garment").setMesh(garmentMesh).setSkin(skin).setExtras({ role: "garment" }));

  const occluderMaterial = doc.createMaterial("occluder").setBaseColorFactor([0.78, 0.72, 0.65, 1]).setRoughnessFactor(0.8).setMetallicFactor(0);
  const occluder = doc
    .createPrimitive()
    .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(input.occluder.positions).setBuffer(buffer))
    .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(input.occluder.normals).setBuffer(buffer))
    .setAttribute("JOINTS_0", doc.createAccessor().setType("VEC4").setArray(input.occluder.skin.joints).setBuffer(buffer))
    .setAttribute("WEIGHTS_0", doc.createAccessor().setType("VEC4").setArray(input.occluder.skin.weights).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(input.occluder.indices).setBuffer(buffer))
    .setMaterial(occluderMaterial);
  root.addChild(doc.createNode("body_occluder").setMesh(doc.createMesh("body_occluder").addPrimitive(occluder)).setSkin(skin).setExtras({ role: "occluder" }));

  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const glb = await io.writeBinary(doc);
  return { glb, triangles, vertices };
}

/** Reads a GLB back, for validation: what a loader will see. */
export async function readGarment(glb: Uint8Array) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  return io.readBinary(glb);
}

export { MAX_INFLUENCES };
