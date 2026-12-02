import type { Fit, GarmentType } from "./spec";

/*
 * Ease: how much bigger the garment is than the body, at the chest. The ranges are common
 * menswear drafting practice for each fit, in centimetres of full circumference, approximate.
 * The validator compares a spec's declared fit with the ease its own numbers give on the base body.
 */

type Range = readonly [min: number, max: number];

export const CHEST_EASE: Record<GarmentType, Record<Fit, Range>> = {
  tshirt: { slim: [2, 8], regular: [8, 14], relaxed: [14, 22], oversized: [22, 60] },
  hoodie: { slim: [6, 12], regular: [12, 18], relaxed: [18, 26], oversized: [26, 70] },
  bomber: { slim: [8, 14], regular: [14, 20], relaxed: [20, 28], oversized: [28, 70] },
};

/** The fit a chest ease falls in for a garment type. */
export function fitForEase(type: GarmentType, ease: number): Fit {
  const ranges = CHEST_EASE[type];
  if (ease < ranges.regular[0]) return "slim";
  if (ease < ranges.relaxed[0]) return "regular";
  if (ease < ranges.oversized[0]) return "relaxed";
  return "oversized";
}

export const FIT_LABELS: Record<Fit, string> = {
  slim: "Tor (slim)",
  regular: "Oddiy (regular)",
  relaxed: "Erkin (relaxed)",
  oversized: "Oversize",
};
