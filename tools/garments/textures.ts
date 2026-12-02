import sharp from "sharp";
import type { FabricKind } from "../../src/lib/garments/fabrics";

/*
 * Tiling normal maps that give each fabric class its surface: knitted columns for jersey and
 * fleece (fleece softened, with a brushed fuzz), deep ribs for rib trim, diagonal wales for twill.
 * They are generated from height fields, so they tile exactly and carry no third-party texture.
 */

export type FabricSurface = { kind: FabricKind; /** Centimetres one tile covers on the garment. */ tileCm: number; strength: number; soft: boolean };

const SIZE = 256;

/** A deterministic value-noise in [0, 1), tiling with period `cells`. */
function noise(x: number, y: number, cells: number, seed: number): number {
  const hash = (i: number, j: number) => {
    const n = Math.sin((((i % cells) + cells) % cells) * 127.1 + (((j % cells) + cells) % cells) * 311.7 + seed * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi) + (hash(xi + 1, yi) - hash(xi, yi)) * sx;
  const b = hash(xi, yi + 1) + (hash(xi + 1, yi + 1) - hash(xi, yi + 1)) * sx;
  return a + (b - a) * sy;
}

/** Surface height at (u, v) in [0, 1) for a fabric class. */
function height(kind: FabricKind, u: number, v: number, soft: boolean): number {
  const TAU = Math.PI * 2;
  switch (kind) {
    case "knit": {
      // Columns of V-shaped stitches: 16 wales across the tile, 22 courses down it.
      const wales = 16;
      const courses = 22;
      const column = (u * wales) % 1;
      const leg = Math.abs(column - 0.5) * 2;
      const stitch = 0.5 + 0.5 * Math.cos(TAU * (v * courses + leg * 0.5));
      const base = (1 - leg ** 2) * (0.55 + 0.45 * stitch);
      const fuzz = noise(u * 64, v * 64, 64, 3) * 0.35 + noise(u * 128, v * 128, 128, 7) * 0.2;
      return soft ? base * 0.45 + fuzz : base + fuzz * 0.25;
    }
    case "rib": {
      const ribs = 12;
      const ridge = Math.abs(Math.sin(Math.PI * u * ribs));
      return ridge ** 0.7 + noise(u * 96, v * 96, 96, 11) * 0.12;
    }
    case "woven": {
      const wales = 24;
      const diagonal = 0.5 + 0.5 * Math.sin(TAU * (u + v) * wales);
      return diagonal * 0.7 + noise(u * 128, v * 128, 128, 5) * 0.15;
    }
  }
}

/** A PNG tangent-space normal map for the surface, SIZE × SIZE, tiling. */
export async function normalMap(surface: FabricSurface): Promise<Buffer> {
  const h = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) h[y * SIZE + x] = height(surface.kind, x / SIZE, y / SIZE, surface.soft);
  const at = (x: number, y: number) => h[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)]!;
  const pixels = Buffer.alloc(SIZE * SIZE * 3);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * surface.strength;
      // Image rows run down; texture v runs up, so the y slope flips.
      const dy = -(at(x, y + 1) - at(x, y - 1)) * surface.strength;
      const length = Math.hypot(dx, dy, 1);
      const index = (y * SIZE + x) * 3;
      pixels[index] = Math.round(((-dx / length) * 0.5 + 0.5) * 255);
      pixels[index + 1] = Math.round(((-dy / length) * 0.5 + 0.5) * 255);
      pixels[index + 2] = Math.round(((1 / length) * 0.5 + 0.5) * 255);
    }
  }
  return sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer();
}

/** The surface each fabric class gets. */
export function surfaceFor(kind: FabricKind, presetId: string): FabricSurface {
  if (kind === "rib") return { kind, tileCm: 2.4, strength: 2.2, soft: false };
  if (kind === "woven") return { kind, tileCm: 3, strength: 1.4, soft: false };
  const fleece = presetId.includes("fleece") || presetId.includes("terry");
  return { kind, tileCm: fleece ? 3.2 : 2.2, strength: fleece ? 1.1 : 1.6, soft: fleece };
}
