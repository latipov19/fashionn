import { expect, test } from "@playwright/test";
import { copy } from "@/content/copy";
import { hydrated, pictureCamera, startCamera } from "./helpers";

/*
 * Chrome with its graphics turned off, as it leaves itself after its graphics process has crashed
 * three times: no page gets WebGL until it restarts. The camera works; nothing can be worn.
 */
test.use({ launchOptions: { args: ["--use-gl=disabled"], ignoreDefaultArgs: ["--enable-unsafe-swiftshader"] } });

const text = copy.tryOn;

test("Chrome with its graphics turned off says how to get them back, and fails at nothing", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /WebGL|pose|garment|kGpuService/i.test(message.text())) errors.push(message.text());
  });
  let tracking = 0;
  page.on("request", (request) => (tracking += request.url().includes("/vendor/mediapipe/") ? 1 : 0));

  await pictureCamera(page);
  await page.goto("/try-on");
  expect(await page.evaluate(() => document.createElement("canvas").getContext("webgl2"))).toBeNull();
  await hydrated(page, ".tryon-gate .btn-primary");
  await expect(page.locator(".tryon-gate")).toContainText(text.graphics.title);

  await startCamera(page);
  await expect(page.locator(".tryon-guide")).toContainText(text.graphics.restart);
  await page.waitForTimeout(2000);
  await expect(page.locator(".tryon-status")).not.toContainText(text.tracking.failed);
  await expect(page.locator(".tryon-wait")).toHaveCount(0);
  expect(tracking, "20 MB of tracking that cannot run is not downloaded").toBe(0);
  expect(errors).toEqual([]);
});
