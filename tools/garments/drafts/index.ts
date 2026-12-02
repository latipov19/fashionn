import type { GarmentType } from "../../../src/lib/garments/spec";
import type { Draft } from "../pattern";
import { draftHoodie } from "./hoodie";
import { draftTshirt } from "./tshirt";

const notYet =
  (type: GarmentType): Draft =>
  () => {
    throw new Error(`No pattern draft for "${type}" yet. Its measurement schema exists; the draft (pieces, seams, lining) is the next step for this type.`);
  };

/** The drafter for each garment type. A type without one fails loudly instead of borrowing another's shape. */
export const DRAFTS: Record<GarmentType, Draft> = {
  tshirt: draftTshirt,
  hoodie: draftHoodie,
  bomber: notYet("bomber"),
};
