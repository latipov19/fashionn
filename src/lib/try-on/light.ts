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
  /** The picture's black and white points, display values 0 to 1 (5th and 97th percentile). A webcam lifts its blacks. */
  black: number;
  white: number;
};

export const NEUTRAL_LIGHT: LightEstimate = { luminance: 0.45, tint: [1, 1, 1], balance: 0, black: 0.04, white: 0.94 };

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
  // Display-space levels, read the way the eye compares the garment with the picture around it.
  const display: number[] = [];
  for (let i = 0; i < rgba.length; i += 4) display.push((0.2126 * rgba[i]! + 0.7152 * rgba[i + 1]! + 0.0722 * rgba[i + 2]!) / 255);
  display.sort((a, b) => a - b);
  const at = (share: number) => display[Math.min(display.length - 1, Math.floor(share * display.length))] ?? 0;
  return {
    luminance: sum / pixels,
    tint: counted ? [r / max, g / max, b / max] : [1, 1, 1],
    balance: (right - left) / halves,
    black: at(0.05),
    white: at(0.97),
  };
}

/** Moves `current` toward `next` by `rate` (0 to 1), so lighting never flickers. */
export function blendLight(current: LightEstimate, next: LightEstimate, rate: number): LightEstimate {
  const mix = (a: number, b: number) => a + (b - a) * rate;
  return {
    luminance: mix(current.luminance, next.luminance),
    tint: [mix(current.tint[0], next.tint[0]), mix(current.tint[1], next.tint[1]), mix(current.tint[2], next.tint[2])],
    balance: mix(current.balance, next.balance),
    black: mix(current.black, next.black),
    white: mix(current.white, next.white),
  };
}

/**
 * A CSS filter that gives the rendered garment the picture's tonal range: `brightness(b)
 * contrast(c)` maps the render's black to the picture's black point and its white to the
 * picture's white point. A clean render on a webcam picture otherwise reads as pasted on: its
 * blacks are deeper and its contrast harder than anything the camera recorded.
 */
export function cameraMatchFilter(estimate: LightEstimate): string {
  const black = Math.min(0.2, Math.max(0, estimate.black));
  const white = Math.min(1, Math.max(black + 0.3, estimate.white));
  // contrast(c): x → (x - 0.5)c + 0.5, then brightness(b): × b. Solve f(0) = black, f(1) = white.
  const brightness = Math.min(1.25, Math.max(0.75, black + white));
  const contrast = Math.min(1, Math.max(0.7, (white - black) / (white + black)));
  return `contrast(${contrast.toFixed(3)}) brightness(${brightness.toFixed(3)})`;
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
