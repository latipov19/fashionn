import { expect, test } from "@playwright/test";
import { copy } from "@/content/copy";
import { FAKE_CAMERA, hydrated, startCamera } from "./helpers";

/*
 * The camera on /try-on, with the browser's fake camera. Reaching the page through a link is the
 * case that once broke: the browser keeps the Permissions-Policy of the page the visitor landed on.
 */
test.use(FAKE_CAMERA);

// About once in fifty starts Chrome drops its own fake camera, for every page, until it is restarted.
// A retry gets a new browser. A camera the page may not use fails both times.
test.describe.configure({ retries: 1 });

for (const from of ["/", "/shop", "/products/noir-oversize-hudi", "/showroom"]) {
  test(`the camera starts on /try-on reached by a link from ${from}`, async ({ page }) => {
    await page.goto(from);
    await hydrated(page, 'a[href="/try-on"]');
    await page.evaluate(() => Object.assign(window, { sameDocument: true }));
    // A DOM click works for the desktop bar and for a menu that is still closed on a phone.
    await page.locator('a[href="/try-on"]').first().evaluate((link: HTMLElement) => link.click());
    await page.waitForURL("**/try-on");
    expect(await page.evaluate(() => "sameDocument" in window), "the link navigates without reloading the document").toBe(true);

    await startCamera(page);
  });
}

test("the camera stays off until the button is pressed, and goes off on leaving", async ({ page }) => {
  await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    const original = devices.getUserMedia.bind(devices);
    const streams: MediaStream[] = [];
    Object.assign(window, { cameraStreams: streams });
    devices.getUserMedia = async (constraints) => {
      const stream = await original(constraints);
      streams.push(stream);
      return stream;
    };
  });
  const tracks = () => page.evaluate(() => (window as unknown as { cameraStreams: MediaStream[] }).cameraStreams.flatMap((stream) => stream.getTracks().map((track) => track.readyState)));

  await page.goto("/try-on");
  await hydrated(page, ".tryon-gate .btn-primary");
  expect(await tracks()).toEqual([]);

  await startCamera(page);
  expect(await tracks()).toEqual(["live"]);

  await page.locator('a[href="/about"]').first().evaluate((link: HTMLElement) => link.click());
  await page.waitForURL("**/about");
  await expect.poll(tracks).toEqual(["ended"]);
});

test("a refused camera says what to do, and can be tried again", async ({ page }) => {
  await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    const original = devices.getUserMedia.bind(devices);
    let refusals = 0;
    devices.getUserMedia = (constraints) => (refusals++ === 0 ? Promise.reject(new DOMException("refused", "NotAllowedError")) : original(constraints));
  });
  await page.goto("/try-on");
  const button = page.locator(".tryon-gate .btn-primary");
  await hydrated(page, ".tryon-gate .btn-primary");
  await button.click();
  await expect(page.locator(".tryon-gate .tryon-alert")).toHaveText(copy.tryOn.camera.denied);
  await expect(button).toHaveText(copy.tryOn.camera.retry);
  await startCamera(page);
});

test("body tracking that fails to load is reported, and the camera stays on", async ({ page }) => {
  await page.route("**/vendor/mediapipe/**", (route) => route.abort());
  await page.goto("/try-on");
  await startCamera(page);
  await expect(page.locator(".tryon-status")).toContainText(copy.tryOn.tracking.failed, { timeout: 20_000 });
  await expect(page.locator(".tryon-stage")).toHaveAttribute("data-live", "true");
});

test("nothing from the camera leaves the browser", async ({ page, baseURL }) => {
  await page.goto("/try-on");
  await hydrated(page, ".tryon-gate .btn-primary");
  const suspicious: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!["http:", "https:"].includes(url.protocol)) return;
    const ours = url.origin === new URL(baseURL!).origin;
    // The development server's own messages aside, live try-on only ever reads.
    if (!ours || (request.method() !== "GET" && !url.pathname.startsWith("/__nextjs"))) suspicious.push(`${request.method()} ${request.url()}`);
  });
  await startCamera(page);
  await expect(page.locator(".tryon-status")).toContainText(copy.tryOn.tracking.detecting, { timeout: 20_000 });
  await page.waitForTimeout(3000);
  expect(suspicious).toEqual([]);
});
