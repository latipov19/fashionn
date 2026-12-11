import { expect, test, type Page } from "@playwright/test";

/*
 * The camera on /try-on, with the browser's fake camera. Reaching the page through a link is the
 * case that once broke: the browser keeps the Permissions-Policy of the page the visitor landed on.
 */
test.use({
  permissions: ["camera"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

// About once in fifty starts Chrome drops its own fake camera, for every page, until it is restarted.
// A retry gets a new browser. A camera the page may not use fails both times.
test.describe.configure({ retries: 1 });

/** Waits until React runs the page: before that a link loads a new document and the button does nothing. */
async function hydrated(page: Page, selector: string): Promise<void> {
  await page.waitForFunction((query) => {
    const element = document.querySelector(query);
    return element !== null && Object.keys(element).some((key) => key.startsWith("__reactProps"));
  }, selector);
}

async function startCamera(page: Page): Promise<void> {
  await page.locator(".tryon-gate .btn-primary").click();
  await expect(page.locator(".tryon-stage")).toHaveAttribute("data-live", "true", { timeout: 15_000 });
}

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
