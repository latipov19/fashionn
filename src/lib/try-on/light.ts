/*
 * A coarse light estimate from the camera frame, so the virtual garment is lit like the room it
 * is seen in: how bright the scene is, what colour its light is, and which side it comes from.
 * Read from a thumbnail of the frame a few times a second, smoothed over time. Pure.
 */

export type LightEstimate = {
  /** Mean relative luminance, 0 (black) to 1 (white). */
  luminance: number;
  /** The light's colour, scaled so its largest channel is 1. */
  tint: [number, number, number];
  /** -1 when the left of the image is brighter, +1 when the right is. */
  balance: number;
};

export const NEUTRAL_LIGHT: LightEstimate = { luminance: 0.45, tint: [1, 1, 1], balance: 0 };

const toLinear = (channel: number) => {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/** The estimate for one RGBA thumbnail. Very dark and very bright pixels (lamps, windows, shadows) are left out of the tint. */
export function estimateLight(rgba: Uint8ClampedArray, width: number, height: number): LightEstimate {
  let sum = 0;
  let left = 0;
  let right = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  let counted = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const lr = toLinear(rgba[i]!);
      const lg = toLinear(rgba[i + 1]!);
      const lb = toLinear(rgba[i + 2]!);
      const luminance = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
      sum += luminance;
      if (x < width / 2) left += luminance;
      else right += luminance;
      if (luminance > 0.02 && luminance < 0.9) {
        r += lr;
        g += lg;
        b += lb;
        counted += 1;
      }
    }
  }
  const pixels = width * height || 1;
  const max = Math.max(r, g, b) || 1;
  const halves = left + right || 1;
  return {
    luminance: sum / pixels,
    tint: counted ? [r / max, g / max, b / max] : [1, 1, 1],
    balance: (right - left) / halves,
  };
}

/** Moves `current` toward `next` by `rate` (0 to 1), so lighting never flickers. */
export function blendLight(current: LightEstimate, next: LightEstimate, rate: number): LightEstimate {
  const mix = (a: number, b: number) => a + (b - a) * rate;
  return {
    luminance: mix(current.luminance, next.luminance),
    tint: [mix(current.tint[0], next.tint[0]), mix(current.tint[1], next.tint[1]), mix(current.tint[2], next.tint[2])],
    balance: mix(current.balance, next.balance),
  };
}

/**
 * Renderer settings for an estimate: exposure follows the room's brightness within a range that
 * keeps the garment readable, the light takes the room's colour softened toward white, and the
 * key light leans toward the brighter side.
 */
export function lightingFor(estimate: LightEstimate) {
  const exposure = Math.min(1.35, Math.max(0.55, 0.6 + estimate.luminance * 1.1));
  const soften = (channel: number) => 0.55 + channel * 0.45;
  return {
    exposure,
    color: [soften(estimate.tint[0]), soften(estimate.tint[1]), soften(estimate.tint[2])] as [number, number, number],
    keyX: Math.max(-1, Math.min(1, estimate.balance * 4)),
  };
}
