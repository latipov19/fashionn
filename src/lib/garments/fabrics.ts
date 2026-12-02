/*
 * Fabric presets for the cloth solver and the material. The weights and thicknesses are typical
 * catalogue values for each fabric class; the solver values (compliance, damping, friction) are
 * tuned for this project's XPBD solver at 2 cm mesh resolution, not measured on a tester. Every
 * preset is therefore marked approximate, and a garment built from one is a prototype of its drape.
 *
 * Compliance is XPBD's inverse stiffness, metres per newton for a distance constraint: lower is
 * stiffer. Stretch acts along every mesh edge (warp, weft and bias at once); bending acts across
 * every pair of neighbouring triangles.
 *
 * maxStretch is the strain the validator accepts on a draped garment: knits give 10 to 20 % under
 * their own weight and the shoulders' load, wovens a few per cent, ribs are made to stretch.
 */

export type FabricKind = "knit" | "woven" | "rib";

export type FabricPreset = {
  id: string;
  /** Uzbek name. */
  label: string;
  kind: FabricKind;
  weightGsm: number;
  thicknessMm: number;
  stretchCompliance: number;
  bendCompliance: number;
  /** How far an edge may stretch under its own weight before the validator calls it overstretched. */
  maxStretch: number;
  /** Share of velocity lost per second. */
  damping: number;
  /** Coulomb friction against the body. */
  friction: number;
  /** How fully it springs back after stretching, 0 to 1. Documented, not simulated. */
  recovery: number;
  /** PBR roughness of the face side. */
  roughness: number;
  /** Fuzz on the surface (glTF KHR_materials_sheen), 0 to 1. */
  sheen: number;
  source: "approximate";
};

export const FABRICS: Record<string, FabricPreset> = {
  "cotton-jersey": {
    id: "cotton-jersey",
    label: "Paxta trikotaj (jersey)",
    kind: "knit",
    weightGsm: 180,
    thicknessMm: 0.6,
    stretchCompliance: 6e-5,
    bendCompliance: 0.25,
    maxStretch: 0.1,
    damping: 0.25,
    friction: 0.45,
    recovery: 0.7,
    roughness: 0.88,
    sheen: 0.35,
    source: "approximate",
  },
  "heavy-cotton-jersey": {
    id: "heavy-cotton-jersey",
    label: "Qalin paxta trikotaj",
    kind: "knit",
    weightGsm: 240,
    thicknessMm: 0.8,
    stretchCompliance: 4e-5,
    bendCompliance: 0.12,
    maxStretch: 0.1,
    damping: 0.25,
    friction: 0.45,
    recovery: 0.75,
    roughness: 0.9,
    sheen: 0.3,
    source: "approximate",
  },
  "french-terry": {
    id: "french-terry",
    label: "Frantsuz terri",
    kind: "knit",
    weightGsm: 300,
    thicknessMm: 1.2,
    stretchCompliance: 3.5e-5,
    bendCompliance: 0.06,
    maxStretch: 0.1,
    damping: 0.28,
    friction: 0.5,
    recovery: 0.7,
    roughness: 0.92,
    sheen: 0.4,
    source: "approximate",
  },
  "heavy-cotton-fleece": {
    id: "heavy-cotton-fleece",
    label: "Qalin paxta flis",
    kind: "knit",
    weightGsm: 420,
    thicknessMm: 1.8,
    stretchCompliance: 2.5e-5,
    bendCompliance: 0.03,
    maxStretch: 0.1,
    damping: 0.3,
    friction: 0.55,
    recovery: 0.65,
    roughness: 0.95,
    sheen: 0.5,
    source: "approximate",
  },
  denim: {
    id: "denim",
    label: "Denim",
    kind: "woven",
    weightGsm: 400,
    thicknessMm: 0.8,
    stretchCompliance: 4e-6,
    bendCompliance: 0.008,
    maxStretch: 0.03,
    damping: 0.3,
    friction: 0.6,
    recovery: 0.4,
    roughness: 0.8,
    sheen: 0.1,
    source: "approximate",
  },
  polyester: {
    id: "polyester",
    label: "Poliester",
    kind: "woven",
    weightGsm: 120,
    thicknessMm: 0.3,
    stretchCompliance: 8e-6,
    bendCompliance: 0.4,
    maxStretch: 0.02,
    damping: 0.2,
    friction: 0.3,
    recovery: 0.5,
    roughness: 0.6,
    sheen: 0.05,
    source: "approximate",
  },
  nylon: {
    id: "nylon",
    label: "Neylon",
    kind: "woven",
    weightGsm: 80,
    thicknessMm: 0.2,
    stretchCompliance: 6e-6,
    bendCompliance: 0.6,
    maxStretch: 0.02,
    damping: 0.2,
    friction: 0.25,
    recovery: 0.5,
    roughness: 0.45,
    sheen: 0,
    source: "approximate",
  },
  "bomber-twill": {
    id: "bomber-twill",
    label: "Bomber matosi (neylon twill)",
    kind: "woven",
    weightGsm: 150,
    thicknessMm: 0.4,
    stretchCompliance: 6e-6,
    bendCompliance: 0.08,
    maxStretch: 0.02,
    damping: 0.25,
    friction: 0.3,
    recovery: 0.5,
    roughness: 0.5,
    sheen: 0,
    source: "approximate",
  },
  "rib-knit": {
    id: "rib-knit",
    label: "Rezinka (1×1 rib)",
    kind: "rib",
    weightGsm: 280,
    thicknessMm: 1.2,
    stretchCompliance: 9e-4,
    bendCompliance: 0.05,
    maxStretch: 0.5,
    damping: 0.3,
    friction: 0.6,
    recovery: 0.9,
    roughness: 0.92,
    sheen: 0.25,
    source: "approximate",
  },
};

export function fabricPreset(id: string): FabricPreset {
  const preset = FABRICS[id];
  if (!preset) throw new Error(`Unknown fabric preset "${id}". Known: ${Object.keys(FABRICS).join(", ")}`);
  return preset;
}
