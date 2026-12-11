import { expect, test, type Page } from "@playwright/test";
import { copy } from "@/content/copy";
import { look, pictureCamera, startCamera, type Region } from "./helpers";

/*
 * The garment on the wearer, and what happens when a part of it fails. Nobody stands in front of
 * the test's camera, so these run the page's development-only known poses (synthetic-pose.ts). That
 * tests everything after detection; detection itself needs a real person.
 */
test.use({ viewport: { width: 1440, height: 1000 } });
test.skip(({ isMobile }) => Boolean(isMobile), "the regions below are measured on the desktop stage");
test.skip(Boolean(process.env.E2E_PRODUCTION), "known poses exist only in the development build");

const text = copy.tryOn;
const HOODIE = "noir-oversize-hudi";
const TEE = "cut-line-futbolka";

/** Where the poses put the body on the stage, as the page shows it: mirrored. */
const TORSO: Region = [0.452, 0.37, 0.548, 0.62];
const CUFF_OF_A_LOWERED_ARM: Region = [0.396, 0.62, 0.412, 0.69];
const SLEEVE_OF_A_RAISED_ARM: Region = [0.31, 0.2, 0.326, 0.33];
/** The white strip along the top of the test camera's picture, and the black one along its bottom. */
const EDGES: readonly Region[] = [
  [0.4, 0.01, 0.6, 0.05],
  [0.4, 0.95, 0.6, 0.99],
];

test.beforeEach(({ page }) => pictureCamera(page));

async function wear(page: Page, product: string, pose = "down"): Promise<void> {
  await page.goto(`/try-on?product=${product}&qa=synthetic&qaPose=${pose}`);
  await startCamera(page);
}

async function expect3d(page: Page): Promise<void> {
  await expect(page.locator(".tryon-status")).toContainText(text.tracking.active3d, { timeout: 45_000 });
  await expect(page.locator(".tryon-gl")).toHaveAttribute("data-visible", "true");
  await expect(page.locator(".tryon-badge")).toContainText(text.model.badge);
}

async function expectFlatPreview(page: Page): Promise<void> {
  await expect(page.locator(".tryon-badge")).toHaveText(text.ar.badge, { timeout: 45_000 });
  await expect(page.locator(".tryon-gl")).toHaveAttribute("data-visible", "false");
  await expect.poll(async () => (await look(page, TORSO)).covered).toBeGreaterThan(0.8);
}

const covered = (page: Page, region: Region) => expect.poll(async () => (await look(page, region)).covered, { timeout: 15_000 });

for (const [product, pose] of [
  [HOODIE, "down"],
  [HOODIE, "raise"],
  [HOODIE, "reach"],
  [HOODIE, "turn"],
  [TEE, "down"],
  [TEE, "raise"],
] as const) {
  test(`${product} is worn in 3D, arms ${pose}`, async ({ page }) => {
    await wear(page, product, pose);
    await expect3d(page);
    await covered(page, TORSO).toBeGreaterThan(0.95);
  });
}

test("a sleeve follows the arm", async ({ page }) => {
  await wear(page, HOODIE, "down");
  await expect3d(page);
  await covered(page, CUFF_OF_A_LOWERED_ARM).toBeGreaterThan(0.8);
  await covered(page, SLEEVE_OF_A_RAISED_ARM).toBeLessThan(0.05);

  await wear(page, HOODIE, "raise");
  await expect3d(page);
  await covered(page, SLEEVE_OF_A_RAISED_ARM).toBeGreaterThan(0.8);
  await covered(page, CUFF_OF_A_LOWERED_ARM).toBeLessThan(0.05);
});

test("a colour changes the garment without loading it again", async ({ page }) => {
  let downloads = 0;
  page.on("request", (request) => (downloads += request.url().endsWith(".glb") ? 1 : 0));
  await wear(page, `${TEE}&color=qora`);
  await expect3d(page);
  await covered(page, TORSO).toBeGreaterThan(0.95);
  const dark = (await look(page, TORSO)).brightness;
  const before = downloads;

  await page.locator('.tryon-swatch[aria-pressed="false"]').first().click();
  await expect.poll(async () => (await look(page, TORSO)).brightness).toBeGreaterThan(dark + 60);
  expect(downloads).toBe(before);
});

test("a garment that downloads late does not replace the one chosen after it", async ({ page }) => {
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(`**/${HOODIE}.glb`, async (route) => {
    await held;
    await route.continue();
  });
  await wear(page, HOODIE);
  await page.locator(".tryon-product", { hasText: "Cut Line" }).click();
  await expect3d(page);
  await covered(page, TORSO).toBeGreaterThan(0.95);
  // Short sleeves: nothing at the wrist. The hoodie's cuff would be there.
  await covered(page, CUFF_OF_A_LOWERED_ARM).toBeLessThan(0.05);

  const late = page.waitForEvent("requestfinished", (request) => request.url().endsWith(`${HOODIE}.glb`));
  arrive();
  await late;
  await page.waitForTimeout(1500);
  expect((await look(page, CUFF_OF_A_LOWERED_ARM)).covered).toBeLessThan(0.05);
});

test("choosing another garment while the 3D code loads still opens one WebGL context", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    Object.assign(window, { garmentContexts: 0 });
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      if (this.classList.contains("tryon-gl")) (window as unknown as { garmentContexts: number }).garmentContexts += 1;
      return (original as (...rest: unknown[]) => RenderingContext | null).apply(this, args);
    } as typeof original;
  });
  await wear(page, HOODIE);
  await page.locator(".tryon-product", { hasText: "Cut Line" }).click();
  await expect3d(page);
  expect(await page.evaluate(() => (window as unknown as { garmentContexts: number }).garmentContexts)).toBe(1);
});

test("a product with no 3D garment uses the flat preview", async ({ page }) => {
  await wear(page, HOODIE);
  await expect3d(page);
  await page.locator(".tryon-product", { hasText: "Blackout Bomber" }).click();
  await expectFlatPreview(page);
  await expect(page.locator(".tryon-note")).toHaveText(text.ar.note);
});

test("a garment that fails to download falls back to the flat preview and says so", async ({ page }) => {
  await page.route("**/*.glb", (route) => route.abort());
  await wear(page, HOODIE);
  await expectFlatPreview(page);
  await expect(page.locator(".tryon-note")).toHaveText(text.model.loadFailed);
});

test("a browser without WebGL falls back to the flat preview and says so", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      if (this.classList.contains("tryon-gl")) return null;
      return (original as (...rest: unknown[]) => RenderingContext | null).apply(this, args);
    } as typeof original;
  });
  await wear(page, HOODIE);
  await expectFlatPreview(page);
  await expect(page.locator(".tryon-note")).toHaveText(text.model.webglFailed);
});

test("a garment lost with the graphics driver comes back with it", async ({ page }) => {
  await wear(page, HOODIE);
  await expect3d(page);
  const driver = await page.locator(".tryon-gl").evaluateHandle((canvas) => (canvas as HTMLCanvasElement).getContext("webgl2")!.getExtension("WEBGL_lose_context")!);
  await driver.evaluate((context) => context.loseContext());
  await expectFlatPreview(page);
  await driver.evaluate((context) => context.restoreContext());
  await expect3d(page);
  await covered(page, TORSO).toBeGreaterThan(0.95);
});

test("a product nothing can be worn of says so, and offers one that can", async ({ page }) => {
  await wear(page, HOODIE);
  await expect3d(page);
  await page.locator(".tryon-product", { hasText: "Quiet Uzun Palto" }).click();
  await expect(page.locator(".tryon-guide")).toContainText(text.catalog.notWearable("Quiet Uzun Palto"));
  await page.locator(".tryon-guide button").click();
  await expect3d(page);
});

for (const [width, height] of [
  [1536, 730],
  [1280, 600],
] as const) {
  test(`a ${width} by ${height} window shows the whole camera picture, garment and all`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await wear(page, HOODIE);
    await expect3d(page);
    await covered(page, TORSO).toBeGreaterThan(0.95);
    for (const edge of EDGES) await covered(page, edge).toBeGreaterThan(0.95);
    // On screen without scrolling, clear of the header.
    const box = (await page.locator(".tryon-stage").boundingBox())!;
    expect(box.y).toBeGreaterThan(60);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
  });
}

test("with nobody in the picture nothing is worn, and the page says where to stand", async ({ page }) => {
  await wear(page, HOODIE, "lost");
  await expect(page.locator(".tryon-status")).toContainText(text.tracking.detecting);
  await expect(page.locator(".tryon-guide")).toHaveText(text.tracking.guide);
  await expect(page.locator(".tryon-gl")).toHaveAttribute("data-visible", "false");
  await covered(page, TORSO).toBeLessThan(0.05);
});
