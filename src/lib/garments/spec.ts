import { z } from "zod";

/*
 * The garment measurement specification: what a garment is, measured in centimetres, and where
 * every number came from. A spec is written by hand (garments/specs/<id>.json) and is the only
 * input of the build. Nothing downstream invents a measurement: a value that was not measured on
 * a real garment says so in `source`, and a garment with any such value can only be a prototype.
 */

export const GARMENT_TYPES = ["tshirt", "hoodie", "bomber"] as const;
export type GarmentType = (typeof GARMENT_TYPES)[number];

/** Garment types the pattern drafter can build today. The schema describes more than it builds. */
export const DRAFTABLE_TYPES: readonly GarmentType[] = ["tshirt", "hoodie"];

export const SIZES = ["S", "M", "L", "XL"] as const;
export type SizeLabel = (typeof SIZES)[number];

export const FITS = ["slim", "regular", "relaxed", "oversized"] as const;
export type Fit = (typeof FITS)[number];

/**
 * Where a number came from.
 * - `measured`: taken from a physical sample with a tape.
 * - `size-chart`: from the store's size chart for this product.
 * - `estimated`: a reasoned assumption (typical proportions), to be replaced by a measurement.
 */
export const SOURCES = ["measured", "size-chart", "estimated"] as const;
export type MeasurementSource = (typeof SOURCES)[number];

export type MeasurementKey =
  | "totalLength"
  | "chestCircumference"
  | "waistCircumference"
  | "hemCircumference"
  | "shoulderWidth"
  | "neckWidth"
  | "frontNeckDepth"
  | "backNeckDepth"
  | "armholeDepth"
  | "sleeveLength"
  | "upperArmCircumference"
  | "elbowCircumference"
  | "sleeveOpening"
  | "cuffCircumference"
  | "cuffHeight"
  | "neckbandHeight"
  | "waistbandCircumference"
  | "waistbandHeight"
  | "hoodHeight"
  | "hoodDepth"
  | "pocketWidth"
  | "pocketTopWidth"
  | "pocketHeight"
  | "pocketPosition"
  | "collarHeight"
  | "collarLength"
  | "zipperLength"
  | "liningLength";

export type MeasurementDefinition = {
  key: MeasurementKey;
  /** Uzbek name, as the admin and the docs show it. */
  label: string;
  /** How to take it on a garment laid flat, so two people get the same number. */
  howTo: string;
};

/** Every measurement the system knows, with one way of taking it. */
export const MEASUREMENTS: Record<MeasurementKey, MeasurementDefinition> = {
  totalLength: { key: "totalLength", label: "Umumiy uzunlik", howTo: "Yelka chokining yoqa tomonidagi nuqtasidan (HPS) pastki chetgacha, belbogʻ bilan birga, tik." },
  chestCircumference: { key: "chestCircumference", label: "Koʻkrak aylanasi", howTo: "Qoʻltiq ostidan 2,5 sm pastda, chetdan chetgacha oʻlchab, ikkiga koʻpaytiriladi." },
  waistCircumference: { key: "waistCircumference", label: "Bel aylanasi", howTo: "HPS dan 42 sm pastda, chetdan chetgacha × 2." },
  hemCircumference: { key: "hemCircumference", label: "Etak aylanasi", howTo: "Asosiy matoning pastki chetida (belbogʻ tikilgan joyda), chetdan chetgacha × 2." },
  shoulderWidth: { key: "shoulderWidth", label: "Yelka kengligi", howTo: "Orqa tomondan, bir yelka chokidan ikkinchisigacha, toʻgʻri chiziq." },
  neckWidth: { key: "neckWidth", label: "Yoqa kengligi", howTo: "Ikki HPS nuqtasi orasi, choklar ichki chetidan." },
  frontNeckDepth: { key: "frontNeckDepth", label: "Old yoqa chuqurligi", howTo: "HPS chizigʻidan old markazdagi yoqa chokigacha, tik." },
  backNeckDepth: { key: "backNeckDepth", label: "Orqa yoqa chuqurligi", howTo: "HPS chizigʻidan orqa markazdagi yoqa chokigacha, tik." },
  armholeDepth: { key: "armholeDepth", label: "Yeng oʻmizi chuqurligi", howTo: "Yelka chokining uchidan qoʻltiq nuqtasigacha, tik." },
  sleeveLength: { key: "sleeveLength", label: "Yeng uzunligi", howTo: "Yelka chokining uchidan yeng chetigacha, manjet bilan birga." },
  upperArmCircumference: { key: "upperArmCircumference", label: "Yengning yuqori aylanasi", howTo: "Qoʻltiqdan 2,5 sm pastda, yeng kengligi × 2." },
  elbowCircumference: { key: "elbowCircumference", label: "Tirsak aylanasi", howTo: "Yeng uzunligining oʻrtasida, kenglik × 2." },
  sleeveOpening: { key: "sleeveOpening", label: "Yeng ogʻzi aylanasi", howTo: "Yeng chetida, kenglik × 2 (manjetsiz yeng uchun)." },
  cuffCircumference: { key: "cuffCircumference", label: "Manjet aylanasi", howTo: "Manjet choʻzilmagan holatda, kenglik × 2." },
  cuffHeight: { key: "cuffHeight", label: "Manjet balandligi", howTo: "Yeng chokidan manjet chetigacha." },
  neckbandHeight: { key: "neckbandHeight", label: "Yoqa tasmasi balandligi", howTo: "Yoqa chokidan tasma chetigacha." },
  waistbandCircumference: { key: "waistbandCircumference", label: "Belbogʻ aylanasi", howTo: "Belbogʻ choʻzilmagan holatda, kenglik × 2." },
  waistbandHeight: { key: "waistbandHeight", label: "Belbogʻ balandligi", howTo: "Etak chokidan pastki chetgacha." },
  hoodHeight: { key: "hoodHeight", label: "Kapyushon balandligi", howTo: "Kapyushon tekis yotganda, yelka chokidagi yoqa nuqtasidan tepasigacha, tik." },
  hoodDepth: { key: "hoodDepth", label: "Kapyushon chuqurligi", howTo: "Kapyushon tekis yotganda, yuz chetidan orqa chokigacha, eng keng joyida." },
  pocketWidth: { key: "pocketWidth", label: "Choʻntak kengligi (pastda)", howTo: "Kenguru choʻntakning pastki choki uzunligi." },
  pocketTopWidth: { key: "pocketTopWidth", label: "Choʻntak kengligi (tepada)", howTo: "Kenguru choʻntakning yuqori choki uzunligi." },
  pocketHeight: { key: "pocketHeight", label: "Choʻntak balandligi", howTo: "Pastki chokdan yuqori chokigacha, tik." },
  pocketPosition: { key: "pocketPosition", label: "Choʻntak joylashuvi", howTo: "Asosiy matoning pastki chetidan choʻntakning pastki chokigacha." },
  collarHeight: { key: "collarHeight", label: "Yoqa balandligi", howTo: "Yoqa chokidan yoqa chetigacha, orqa markazda." },
  collarLength: { key: "collarLength", label: "Yoqa uzunligi", howTo: "Yoqa chokining uzunligi, uchidan uchigacha." },
  zipperLength: { key: "zipperLength", label: "Zamok uzunligi", howTo: "Zamok tishlarining uzunligi." },
  liningLength: { key: "liningLength", label: "Astar uzunligi", howTo: "Astar HPS dan pastki chetigacha." },
};

/** What each garment type needs before its pattern can be drafted. Optional keys are reported when present. */
export const REQUIRED_MEASUREMENTS: Record<GarmentType, readonly MeasurementKey[]> = {
  tshirt: [
    "totalLength",
    "chestCircumference",
    "waistCircumference",
    "hemCircumference",
    "shoulderWidth",
    "neckWidth",
    "frontNeckDepth",
    "backNeckDepth",
    "armholeDepth",
    "sleeveLength",
    "upperArmCircumference",
    "sleeveOpening",
    "neckbandHeight",
  ],
  hoodie: [
    "totalLength",
    "chestCircumference",
    "waistCircumference",
    "hemCircumference",
    "shoulderWidth",
    "neckWidth",
    "frontNeckDepth",
    "backNeckDepth",
    "armholeDepth",
    "sleeveLength",
    "upperArmCircumference",
    "elbowCircumference",
    "cuffCircumference",
    "cuffHeight",
    "waistbandCircumference",
    "waistbandHeight",
    "hoodHeight",
    "hoodDepth",
    "pocketWidth",
    "pocketTopWidth",
    "pocketHeight",
    "pocketPosition",
  ],
  bomber: [
    "totalLength",
    "chestCircumference",
    "shoulderWidth",
    "neckWidth",
    "frontNeckDepth",
    "backNeckDepth",
    "armholeDepth",
    "sleeveLength",
    "upperArmCircumference",
    "elbowCircumference",
    "cuffCircumference",
    "cuffHeight",
    "waistbandCircumference",
    "waistbandHeight",
    "collarHeight",
    "collarLength",
    "zipperLength",
    "pocketWidth",
    "pocketHeight",
    "pocketPosition",
    "liningLength",
  ],
};

const measurementSchema = z.object({
  cm: z.number().positive().max(400),
  source: z.enum(SOURCES),
  /** Why an estimate is what it is, or who measured and when. */
  note: z.string().max(300).optional(),
});
export type Measurement = z.infer<typeof measurementSchema>;

const measurementKeys = Object.keys(MEASUREMENTS) as [MeasurementKey, ...MeasurementKey[]];

export const garmentSpecSchema = z
  .object({
    /** The garment's id, also its file name and its GLB name. */
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    /** The catalogue product this garment is for. */
    productHandle: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    name: z.string().min(1).max(120),
    type: z.enum(GARMENT_TYPES),
    /**
     * `prototype`: some numbers are not measured on a real sample; the garment shows a shape, not a
     * fit. `production`: every required number is measured or from a confirmed size chart. The
     * validator refuses a production claim that the numbers do not support.
     */
    status: z.enum(["prototype", "production"]),
    fit: z.enum(FITS),
    baseSize: z.enum(SIZES),
    fabric: z.object({
      preset: z.string().min(1),
      /** The product's own weight, when known, overrides the preset's. */
      weightGsm: z.number().positive().max(1500).optional(),
      composition: z.string().max(200).optional(),
    }),
    /** The rib or trim fabric for cuffs, waistband and neckband. */
    trimFabric: z.object({ preset: z.string().min(1) }).optional(),
    measurements: z.partialRecord(z.enum(measurementKeys), measurementSchema),
    /** Centimetres per size step from the base size, for each measurement that changes. */
    grading: z.object({
      source: z.enum(SOURCES),
      perStep: z.partialRecord(z.enum(measurementKeys), z.number().min(-20).max(20)),
    }),
    construction: z.object({
      seamAllowanceCm: z.number().min(0.3).max(3),
      hemAllowanceCm: z.number().min(0).max(6),
      /** Rib length as a share of the edge it is sewn to: below 1, the rib is stretched while sewing. */
      ribRatio: z.number().min(0.6).max(1),
    }),
    colors: z.array(z.object({ slug: z.string().min(1), hex: z.string().regex(/^#[0-9a-fA-F]{6}$/) })).min(1),
  })
  .strict();

export type GarmentSpec = z.infer<typeof garmentSpecSchema>;

/** A spec's measurements resolved to one size: plain centimetres, keyed by measurement. */
export type SizedMeasurements = Partial<Record<MeasurementKey, number>>;

const sizeStep = (size: SizeLabel, base: SizeLabel) => SIZES.indexOf(size) - SIZES.indexOf(base);

/** The measurements for `size`, graded from the base size by the spec's rules. */
export function measurementsFor(spec: GarmentSpec, size: SizeLabel = spec.baseSize): SizedMeasurements {
  const step = sizeStep(size, spec.baseSize);
  const result: SizedMeasurements = {};
  for (const [key, value] of Object.entries(spec.measurements) as [MeasurementKey, Measurement][]) {
    result[key] = value.cm + step * (spec.grading.perStep[key] ?? 0);
  }
  return result;
}

/** Required measurements that are missing from a spec. */
export function missingMeasurements(spec: GarmentSpec): MeasurementKey[] {
  return REQUIRED_MEASUREMENTS[spec.type].filter((key) => spec.measurements[key] === undefined);
}

/** Required measurements that were not taken from a real garment or its size chart. */
export function estimatedMeasurements(spec: GarmentSpec): MeasurementKey[] {
  return REQUIRED_MEASUREMENTS[spec.type].filter((key) => spec.measurements[key]?.source === "estimated");
}
