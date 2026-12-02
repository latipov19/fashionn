import manifest from "@/content/garments.generated.json";
import type { Fit, GarmentType, MeasurementKey, MeasurementSource } from "./spec";

/*
 * The garment registry: what `npm run garments:build` produced, read by the shop. One entry per
 * built garment, written by the pipeline only; the spec in garments/specs is the source, this is
 * the record of the build. Adding a garment is adding a spec and running the build.
 */

export type RegistryEntry = {
  id: string;
  productHandle: string;
  name: string;
  type: GarmentType;
  status: "prototype" | "production";
  fit: Fit;
  baseSize: string;
  fabric: { preset: string; label: string; weightGsm: number; composition?: string };
  model: { url: string; bytes: number; triangles: number; vertices: number };
  pattern: { svg: string; pieces: number; seams: number };
  colors: { slug: string; hex: string }[];
  measurements: Partial<Record<MeasurementKey, { cm: number; source: MeasurementSource }>>;
  rig: { type: string; version: number; aPoseDegrees: number };
  validation: { errors: number; warnings: number; productionReady: boolean };
  builtAt: string;
};

export type Registry = { version: 1; garments: RegistryEntry[] };

export const registry = manifest as Registry;

/** The built garment for a catalogue product, if there is one. */
export function garmentForProduct(handle: string): RegistryEntry | null {
  return registry.garments.find((entry) => entry.productHandle === handle) ?? null;
}
