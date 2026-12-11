import { expect, type Page } from "@playwright/test";
import sharp from "sharp";

/** Chrome with its own fake camera: a green picture with a moving shape, and no permission prompt. */
export const FAKE_CAMERA = {
  permissions: ["camera"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
};

/**
 * A camera drawn by the test, for pages opened after this call. Unlike Chrome's fake camera it never
 * drops out, and its picture reads as neutral light: green behind the wearer, balanced by magenta at
 * the sides, with a true black and a true white.
 */
export async function pictureCamera(page: Page): Promise<void> {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 1280, height: 720 });
      const context = canvas.getContext("2d")!;
      let frame = 0;
      const fill = (color: string, x: number, y: number, width: number, height: number) => {
        context.fillStyle = color;
        context.fillRect(x * 1280, y * 720, width * 1280, height * 720);
      };
      const draw = () => {
        fill("rgb(0, 160, 0)", 0, 0, 1, 1);
        for (const side of [0, 0.85]) fill("rgb(231, 0, 231)", side, 0, 0.15, 1);
        fill("white", 0, 0, 1, 0.06);
        fill("black", 0, 0.92, 1, 0.08);
        // A stream sends a frame only when the picture changes.
        fill("rgb(0, 150, 0)", 0.2 + (frame++ % 100) / 200, 0.88, 0.02, 0.02);
      };
      draw();
      setInterval(draw, 33);
      return canvas.captureStream(30);
    };
  });
}

/** Waits until React runs the page: before that a link loads a new document and the button does nothing. */
export async function hydrated(page: Page, selector: string): Promise<void> {
  await page.waitForFunction((query) => {
    const element = document.querySelector(query);
    return element !== null && Object.keys(element).some((key) => key.startsWith("__reactProps"));
  }, selector);
}

export async function startCamera(page: Page): Promise<void> {
  const button = page.locator(".tryon-gate .btn-primary");
  await hydrated(page, ".tryon-gate .btn-primary");
  await button.click();
  await expect(page.locator(".tryon-stage")).toHaveAttribute("data-live", "true", { timeout: 15_000 });
}

/** Left, top, right, bottom, as parts of the stage. */
export type Region = readonly [number, number, number, number];

/**
 * What the visitor sees in a part of the stage: the share of it that is not the camera's green,
 * which is the share a garment covers, and how bright that is (0 to 255).
 */
export async function look(page: Page, [left, top, right, bottom]: Region): Promise<{ covered: number; brightness: number }> {
  const shot = await page.locator(".tryon-stage").screenshot();
  const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let all = 0;
  let garment = 0;
  let light = 0;
  for (let y = Math.round(top * info.height); y < Math.round(bottom * info.height); y += 1) {
    for (let x = Math.round(left * info.width); x < Math.round(right * info.width); x += 1) {
      const [r, g, b] = [0, 1, 2].map((channel) => data[(y * info.width + x) * info.channels + channel]!) as [number, number, number];
      all += 1;
      if (g - Math.max(r, b) > 40) continue;
      garment += 1;
      light += (r + g + b) / 3;
    }
  }
  return { covered: garment / all, brightness: garment ? light / garment : 0 };
}
