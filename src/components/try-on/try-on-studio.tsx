"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { copy } from "@/content/copy";
import { bodyFromLandmarks, LandmarkSmoother } from "@/lib/try-on/body";
import type { GarmentProfile, PlacementOptions, TrackingState } from "@/lib/try-on/geometry";
import { DEFAULT_PLACEMENT, garmentProfile, placeGarment } from "@/lib/try-on/geometry";
import type { LightEstimate } from "@/lib/try-on/light";
import { blendLight, cameraMatchFilter, estimateLight } from "@/lib/try-on/light";
import type { GarmentRig } from "@/lib/try-on/rig";
import { rigForCategory } from "@/lib/try-on/rig";
import { solvePose, WorldSmoother } from "@/lib/try-on/skeleton";
import type { Capsule } from "@/lib/try-on/warp";
import { fitGarment } from "@/lib/try-on/warp";
import type { TryOnResult } from "@/server/actions/try-on";
import { tryOnAction } from "@/server/actions/try-on";
import type { TryOnProduct } from "@/server/try-on/catalog";
import type { BodyMasker } from "./body-masker";
import type { Garment3D } from "./garment-3d";
import type { PreparedGarment } from "./garment-renderer";
import { drawGarment, drawWearer, prepareGarment } from "./garment-renderer";
import { checkGraphics, useGraphics } from "./graphics";
import type { PoseTracker } from "./pose-tracker";
import { useCamera } from "./use-camera";

const text = copy.tryOn;

type Tracking = "off" | "loading" | "failed" | TrackingState;
type Garment = { profile: GarmentProfile; prepared: PreparedGarment } | null;
type Selection = { handle: string; color: string };
/** The 3D garment's lifecycle for the selected product. */
type ModelState = "none" | "loading" | "ready" | "failed";
/**
 * How often the hair, face and skin mask is refreshed, in frames, from what a frame costs on this
 * device: every other frame when it keeps up, down to every fourth when it doesn't. The mask costs
 * about as much GPU time as the pose; on a slow device refreshing it less keeps the garment moving
 * at the camera's pace, and the cut-out still uses the current frame's pixels.
 */
const maskInterval = (frameMs: number) => (frameMs > 40 ? 4 : frameMs > 28 ? 3 : 2);
/** A 3D garment can be seen from the side, so it is placed on a body turned further than a flat packshot. */
const PLACEMENT_3D: PlacementOptions = { ...DEFAULT_PLACEMENT, maxYaw: 1.15 };
/** Frames between light estimates: the room's light changes slowly. */
const LIGHT_INTERVAL = 12;
/** Above this average frame cost the 3D garment drops its shadows and renders smaller. */
const SLOW_FRAME_MS = 45;
/** Shoulders below this share of the picture show only a strip of the garment: the visitor is asked to move back. */
const LOW_SHOULDERS = 0.9;
/** How long tracking may drop out before the garment fades and "lost" is shown. */
const LOST_GRACE_MS = 400;

/** The first colour with a cut-out, else the first colour. */
function defaultColor(product: TryOnProduct): string {
  return (product.colors.find((color) => color.overlay) ?? product.colors[0])?.slug ?? "";
}

/** Decodes the packshot, reads where the garment sits in it and splits off the sleeves. Null without a transparent background. */
async function loadGarment(url: string, rig: GarmentRig): Promise<Garment> {
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const profile = garmentProfile(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  return profile ? { profile, prepared: prepareGarment(image, profile, rig) } : null;
}

/**
 * The wearer's head as an ellipse from the face landmarks (ears, eyes, nose, mouth), filled with
 * the camera frame: a fallback for the first seconds, before segmentation gives the real outline.
 */
function drawHeadFromLandmarks(context: CanvasRenderingContext2D, video: HTMLVideoElement, landmarks: readonly { x: number; y: number; visibility?: number }[], width: number, height: number) {
  const face = [0, 2, 5, 7, 8, 9, 10].map((index) => landmarks[index]).filter((point): point is { x: number; y: number; visibility?: number } => Boolean(point) && (point!.visibility ?? 1) > 0.3);
  if (face.length < 3) return;
  const xs = face.map((point) => point.x * width);
  const ys = face.map((point) => point.y * height);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), 1);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  context.save();
  context.beginPath();
  // Ears to ears is about the head's width; the head reaches a little below the mouth and well above the eyes.
  context.ellipse(cx, cy - span * 0.15, span * 0.68, span * 0.95, 0, 0, Math.PI * 2);
  context.clip();
  context.drawImage(video, 0, 0, width, height);
  context.restore();
}

/** A small canvas the camera frame is shrunk into for the light estimate. */
let lightProbe: CanvasRenderingContext2D | null = null;
function sampleLight(video: HTMLVideoElement): LightEstimate | null {
  if (!lightProbe) {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 18;
    lightProbe = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!lightProbe) return null;
  lightProbe.drawImage(video, 0, 0, 32, 18);
  return estimateLight(lightProbe.getImageData(0, 0, 32, 18).data, 32, 18);
}

/**
 * The try-on studio: the live camera with the selected garment on the wearer, the catalogue
 * beside it, and an optional AI result for one photo the visitor chooses to send.
 *
 * A product with a built 3D garment (docs/GARMENTS.md) is worn in 3D: its skinned GLB is posed
 * from the wearer's world landmarks and drawn over the picture, with the wearer's face, hair,
 * neck and hands cut back in front of it. Any other product with a cut-out packshot uses the 2D
 * preview, which bends the packshot onto the body. Per-frame work lives in refs; React state
 * changes only when what the visitor reads changes.
 */
export function TryOnStudio({ products, initial, ai, exitHref }: { products: TryOnProduct[]; initial: Partial<Selection>; ai: { enabled: boolean; provider: string | null }; exitHref: string }) {
  const router = useRouter();
  const { video, state: cameraState, facing, cameras, start, stop, switchCamera } = useCamera();
  const stage = useRef<HTMLElement>(null);
  /** Without WebGL there is neither a garment nor body tracking: the visitor is told how to get it back. */
  const graphics = useGraphics();
  const canvas = useRef<HTMLCanvasElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);
  const tracker = useRef<PoseTracker | null>(null);
  const masker = useRef<BodyMasker | null>(null);
  const garment = useRef<Garment>(null);
  const garment3d = useRef<Garment3D | null>(null);
  const smoother = useRef(new LandmarkSmoother());
  const worldSmoother = useRef(new WorldSmoother());
  const shown = useRef<{ state: Tracking; confidence: number }>({ state: "off", confidence: 0 });
  /** Whether the 3D garment for the current selection is loaded and may be drawn. */
  const modelReady = useRef(false);
  const shortSleeves = useRef(false);

  const [tracking, setTracking] = useState<{ state: Tracking; confidence: number }>({ state: "off", confidence: 0 });
  const [lost, setLost] = useState(false);
  const [close, setClose] = useState(false);
  const [fps, setFps] = useState<number | null>(null);
  const startProduct = products.find((product) => product.handle === initial.handle) ?? products[0];
  const [selection, setSelection] = useState<Selection>(() =>
    startProduct ? { handle: startProduct.handle, color: startProduct.colors.some((color) => color.slug === initial.color) ? initial.color! : defaultColor(startProduct) } : { handle: "", color: "" },
  );
  /** The overlay URL whose cut-out is decoded and ready to draw. */
  const [loadedOverlay, setLoadedOverlay] = useState<string | null>(null);
  /** The GLB that finished loading, and one that failed: the model's state is derived from these. */
  const [readyUrl, setReadyUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  /** Set once the graphics card has dropped the tracker mid-session: it then runs on the processor. */
  const [cpuTracking, setCpuTracking] = useState(false);
  const [consent, setConsent] = useState(false);
  const [aiResult, setAiResult] = useState<TryOnResult | null>(null);
  const [aiPending, startAi] = useTransition();

  const product = products.find((item) => item.handle === selection.handle);
  const color = product?.colors.find((item) => item.slug === selection.color);
  const live = cameraState === "live";
  const overlayReady = loadedOverlay !== null && loadedOverlay === color?.overlay;
  const model = product?.model ?? null;
  const use3d = Boolean(model) && graphics && !webglFailed && failedUrl !== model?.url;
  const modelState: ModelState = !model ? "none" : failedUrl === model.url || webglFailed ? "failed" : readyUrl === model.url ? "ready" : "loading";

  const report = useCallback((state: Tracking, confidence = 0) => {
    const rounded = Math.round(confidence * 10) / 10;
    if (shown.current.state === state && shown.current.confidence === rounded) return;
    shown.current = { state, confidence: rounded };
    setTracking({ state, confidence: rounded });
  }, []);

  const resetFilters = useCallback(() => {
    smoother.current.reset();
    worldSmoother.current.reset();
  }, []);
  const category = product?.category ?? "";

  // The 2D cut-out for the selected colour, decoded and rigged once per selection.
  useEffect(() => {
    let current = true;
    const url = color?.overlay;
    garment.current = null;
    resetFilters();
    if (!url) return;
    loadGarment(url, rigForCategory(category))
      .then((loaded) => {
        if (!current) return;
        garment.current = loaded;
        setLoadedOverlay(loaded ? url : null);
      })
      .catch(() => current && setLoadedOverlay(null));
    return () => {
      current = false;
    };
  }, [color?.overlay, category, resetFilters]);

  // The 3D garment: three.js and the GLB load only for a product that has one.
  const modelUrl = use3d ? model!.url : null;
  const colorHex = color?.hex ?? "#808080";
  useEffect(() => {
    modelReady.current = false;
    shortSleeves.current = Boolean(model?.shortSleeves);
    if (!modelUrl) return;
    let current = true;
    (async () => {
      if (!garment3d.current) {
        const surface = glCanvas.current;
        if (!surface) return;
        const { createGarment3D } = await import("./garment-3d");
        // Another garment was chosen, or the page left, while the code downloaded: that run opens the renderer.
        if (!current) return;
        try {
          garment3d.current = createGarment3D(surface);
        } catch (error) {
          console.warn("WebGL unavailable, using the 2D preview", error);
          setWebglFailed(true);
          return;
        }
      }
      await garment3d.current.load(modelUrl, colorHex);
      if (!current) return;
      modelReady.current = true;
      setReadyUrl(modelUrl);
    })().catch((error: unknown) => {
      console.error("3D garment failed to load", error);
      if (current) setFailedUrl(modelUrl);
    });
    return () => {
      current = false;
    };
    // The colour is applied by the effect below, without reloading the model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelUrl]);

  useEffect(() => {
    if (modelReady.current) garment3d.current?.setColor(colorHex);
  }, [colorHex, modelState]);

  // A graphics driver that resets takes the 3D garment with it: the flat preview stands in until it is back.
  useEffect(() => {
    const surface = glCanvas.current;
    if (!surface) return;
    const onLost = () => {
      setWebglFailed(true);
      checkGraphics();
    };
    const onRestored = () => {
      garment3d.current?.dispose();
      garment3d.current = null;
      checkGraphics();
      setWebglFailed(false);
    };
    surface.addEventListener("webglcontextlost", onLost);
    surface.addEventListener("webglcontextrestored", onRestored);
    return () => {
      surface.removeEventListener("webglcontextlost", onLost);
      surface.removeEventListener("webglcontextrestored", onRestored);
    };
  }, []);

  // The stage takes the camera's shape and comes into view whole. Cropped to fit a low laptop
  // window, it used to cut off the shoulders and chest of someone sitting at the desk: the garment.
  useEffect(() => {
    const element = video.current;
    const box = stage.current;
    if (!live || !element || !box) return;
    const fit = () => {
      if (element.videoWidth) box.style.setProperty("--camera", `${element.videoWidth} / ${element.videoHeight}`);
    };
    fit();
    // Turning a phone changes the picture's shape.
    element.addEventListener("resize", fit);
    box.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    return () => element.removeEventListener("resize", fit);
  }, [live, video]);

  // Pose tracking: loaded the first time the camera goes live, kept while the page is open. It
  // reports "loading" until the frame loop's first detection, which can hold the page for seconds.
  useEffect(() => {
    if (!live || !graphics || (tracker.current && masker.current)) return;
    let cancelled = false;
    // The hair, face and skin mask comes second, once the pose runs (both fetch the same runtime).
    // Without it the garment still fits; it just covers the hands and face.
    const loadMasker = () => {
      if (masker.current) return;
      import("./body-masker")
        .then(({ createBodyMasker }) => createBodyMasker())
        .then((created) => {
          if (cancelled) return created.close();
          masker.current = created;
        })
        .catch((error: unknown) => console.warn("body mask unavailable, drawing without it", error));
    };
    // Development QA only: `?qa=synthetic&qaPose=…` swaps detection for known poses (synthetic-pose.ts).
    // The literal NODE_ENV test lets the production build drop this block and its chunk entirely.
    if (process.env.NODE_ENV !== "production") {
      const query = new URLSearchParams(window.location.search);
      if (query.get("qa") === "synthetic" && !tracker.current) {
        import("./synthetic-pose").then(({ createSyntheticTracker }) => {
          if (cancelled) return;
          tracker.current = createSyntheticTracker(query.get("qaPose") ?? "down");
        });
        return () => {
          cancelled = true;
        };
      }
    }
    if (tracker.current) loadMasker();
    else {
      report("loading");
      import("./pose-tracker")
        .then(({ createPoseTracker }) => createPoseTracker(cpuTracking ? "CPU" : "GPU"))
        .then((created) => {
          if (cancelled) return created.close();
          tracker.current = created;
          loadMasker();
        })
        .catch((error: unknown) => {
          if (!checkGraphics()) return report("off");
          console.error("pose tracking failed to load", error);
          if (!cancelled) report("failed");
        });
    }
    return () => {
      cancelled = true;
    };
  }, [live, report, cpuTracking, graphics]);

  useEffect(
    () => () => {
      tracker.current?.close();
      tracker.current = null;
      masker.current?.close();
      masker.current = null;
      garment3d.current?.dispose();
      garment3d.current = null;
    },
    [],
  );

  // The frame loop: detect, place, smooth, draw. Runs only while the camera is live.
  useEffect(() => {
    const surface3d = glCanvas.current;
    const hide3d = () => {
      if (surface3d) surface3d.dataset.visible = "false";
    };
    if (!live) {
      const context = canvas.current?.getContext("2d");
      if (context && canvas.current) context.clearRect(0, 0, canvas.current.width, canvas.current.height);
      hide3d();
      if (shown.current.state !== "loading" && shown.current.state !== "failed") report("off");
      return;
    }
    let frame = 0;
    let count = 0;
    /** Average cost of a fitted frame, ms. */
    let frameMs = 0;
    let lastVideoTime = -1;
    let light: LightEstimate | null = null;
    let quality: "high" | "low" = "high";
    let lastSeen = 0;
    let everTracked = false;
    // True to start with, so the first frame clears a "lost" left from an earlier session.
    let lostShown = true;
    let frames = 0;
    let fpsWindow = performance.now();
    const setLostOnce = (value: boolean) => {
      if (lostShown === value) return;
      lostShown = value;
      setLost(value);
    };

    const draw = () => {
      frame = requestAnimationFrame(draw);
      const element = video.current;
      const surface = canvas.current;
      const pose = tracker.current;
      if (!element || !surface || !pose || element.readyState < 2 || element.currentTime === lastVideoTime) return;
      lastVideoTime = element.currentTime;
      const now = performance.now();
      const started = now;
      const width = element.videoWidth;
      const height = element.videoHeight;
      if (surface.width !== width || surface.height !== height) {
        surface.width = width;
        surface.height = height;
      }
      const context = surface.getContext("2d");
      if (!context) return;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, width, height);
      if (lostShown && !everTracked) setLostOnce(false);

      frames += 1;
      if (now - fpsWindow >= 1000) {
        setFps(Math.round((frames * 1000) / (now - fpsWindow)));
        frames = 0;
        fpsWindow = now;
      }

      let detected;
      try {
        detected = pose.detect(element, now);
      } catch (error) {
        tracker.current = null;
        try {
          pose.close();
        } catch {
          // Already gone with the graphics driver.
        }
        hide3d();
        if (!checkGraphics()) return report("off");
        console.error("pose detection failed", error);
        // Once more without the graphics card; after that the visitor is told.
        if (cpuTracking) report("failed");
        else {
          report("loading");
          setCpuTracking(true);
        }
        return;
      }
      const landmarks = detected?.image;
      const threeD = modelReady.current && garment3d.current !== null;
      const current = garment.current;
      // Without a garment there is nothing to place, but the tracking status still reports honestly.
      const profile: GarmentProfile = current?.profile ?? { left: 0, right: 1, top: 0, bottom: 1, centerX: 0.5, shoulderY: 0, shoulderWidth: 1 };
      const placement = placeGarment(landmarks, { width, height }, profile, threeD ? PLACEMENT_3D : DEFAULT_PLACEMENT);
      report(placement.state, placement.confidence);
      if (placement.state !== "tracking" || !landmarks) {
        // A brief dropout keeps the last picture; a longer one fades the garment out and says so.
        if (now - lastSeen > LOST_GRACE_MS) {
          hide3d();
          resetFilters();
          if (everTracked) setLostOnce(true);
        }
        return;
      }
      lastSeen = now;
      everTracked = true;
      setLostOnce(false);
      const shoulderY = (landmarks[11]!.y + landmarks[12]!.y) / 2;
      // Two thresholds, so the advice does not flicker on and off at one of them.
      if (shoulderY > LOW_SHOULDERS) setClose(true);
      else if (shoulderY < LOW_SHOULDERS - 0.05) setClose(false);

      const mask = masker.current;
      if (mask && count++ % maskInterval(frameMs) === 0) {
        try {
          mask.update(element, now);
        } catch (error) {
          console.warn("body mask failed, drawing without it", error);
          masker.current = null;
          mask.close();
        }
      }
      const smoothed = smoother.current.smooth(landmarks, now / 1000);
      const body = bodyFromLandmarks(smoothed, { width, height });
      const masks = masker.current?.masks;
      const occluder = masks ? { video: element, ...masks } : null;

      if (threeD && detected?.world) {
        const solved = solvePose(worldSmoother.current.smooth(detected.world, now / 1000));
        if (solved) {
          if (!light || count % LIGHT_INTERVAL === 0) {
            const sample = sampleLight(element);
            if (sample) light = light ? blendLight(light, sample, 0.25) : sample;
            // The garment takes the picture's black and white points, and a webcam's softness.
            if (light && surface3d) surface3d.style.filter = `blur(0.5px) ${cameraMatchFilter(light)}`;
          }
          const hipsSeen = (landmarks[23]?.visibility ?? 0) > 0.5 && (landmarks[24]?.visibility ?? 0) > 0.5;
          const projected = garment3d.current!.render(
            { width, height },
            solved,
            {
              // Rig left is the wearer's left: landmark 11, on the image's right.
              shoulderL: [smoothed[11]!.x * width, smoothed[11]!.y * height],
              shoulderR: [smoothed[12]!.x * width, smoothed[12]!.y * height],
              hipMid: hipsSeen ? [((smoothed[23]!.x + smoothed[24]!.x) / 2) * width, ((smoothed[23]!.y + smoothed[24]!.y) / 2) * height] : null,
            },
            light,
          );
          if (projected && surface3d) surface3d.dataset.visible = "true";
          // The wearer in front of the garment: hair and face always; the neck above the collar;
          // the hands past the cuffs; bare forearms below short sleeves.
          if (projected && occluder) {
            const capsules: Capsule[] = [{ points: [{ x: projected.neckBase[0], y: projected.neckBase[1] - projected.scale * 0.03 }, { x: projected.chin[0], y: projected.chin[1] }], radius: projected.scale * 0.065, roundStart: false }];
            const hand = (wrist?: { x: number; y: number }, tip?: { x: number; y: number }) =>
              wrist && tip ? capsules.push({ points: [wrist, tip], radius: projected.scale * 0.05, roundStart: true }) : undefined;
            hand(body.wristLeft, body.handLeft);
            hand(body.wristRight, body.handRight);
            if (shortSleeves.current) {
              for (const [elbow, wrist] of [
                [body.elbowLeft, body.wristLeft],
                [body.elbowRight, body.wristRight],
              ] as const) {
                if (elbow && wrist) capsules.push({ points: [elbow, wrist], radius: projected.scale * 0.05, roundStart: true });
              }
            }
            drawWearer(context, occluder, capsules, true);
          } else if (projected) {
            // Until the hair and face mask is ready (it loads after the pose), the head is cut
            // back from the landmarks, so the hood never covers the face.
            drawHeadFromLandmarks(context, element, smoothed, width, height);
          }
        }
      } else if (current) {
        hide3d();
        // Bend the 2D packshot onto the smoothed body: torso to shoulders and hips, sleeves along the arms.
        drawGarment(context, current.prepared, fitGarment(body, current.prepared.rig), occluder);
      }

      const spent = performance.now() - started;
      frameMs = frameMs ? frameMs * 0.9 + spent * 0.1 : spent;
      // A device that cannot keep up gets a lighter 3D render instead of a stuttering one.
      const wanted = frameMs > SLOW_FRAME_MS ? "low" : frameMs < SLOW_FRAME_MS * 0.6 ? "high" : quality;
      if (wanted !== quality && threeD) {
        quality = wanted;
        garment3d.current?.setQuality(quality);
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [live, report, resetFilters, video, cpuTracking]);

  function choose(next: TryOnProduct, colorSlug?: string) {
    setSelection({ handle: next.handle, color: colorSlug ?? defaultColor(next) });
    setAiResult(null);
  }

  function reset() {
    resetFilters();
    setAiResult(null);
    setConsent(false);
    if (startProduct) setSelection({ handle: startProduct.handle, color: defaultColor(startProduct) });
  }

  function exit() {
    stop();
    router.push(exitHref);
  }

  /** One frame, unmirrored, as JPEG: the only image that ever leaves the device, and only with consent. */
  function captureAndSend() {
    const element = video.current;
    if (!element || !live || !product || !color) return;
    const frame = document.createElement("canvas");
    frame.width = element.videoWidth;
    frame.height = element.videoHeight;
    frame.getContext("2d")?.drawImage(element, 0, 0);
    frame.toBlob(
      (blob) => {
        if (!blob) return;
        const data = new FormData();
        data.set("photo", new File([blob], "photo.jpg", { type: "image/jpeg" }));
        data.set("product", product.handle);
        data.set("color", color.slug);
        data.set("consent", consent ? "yes" : "");
        startAi(async () => setAiResult(await tryOnAction(data)));
      },
      "image/jpeg",
      0.9,
    );
  }

  const cameraMessage = { denied: text.camera.denied, unavailable: text.camera.unavailable, busy: text.camera.busy, insecure: text.camera.insecure, error: text.camera.error } as const;
  const failure = cameraState in cameraMessage ? cameraMessage[cameraState as keyof typeof cameraMessage] : null;
  const showing3d = use3d && modelState === "ready";
  const trackingText =
    tracking.state === "off"
      ? null
      : tracking.state === "loading"
        ? text.tracking.loading
        : tracking.state === "failed"
          ? text.tracking.failed
          : tracking.state === "no_person"
            ? lost
              ? text.tracking.lost
              : text.tracking.detecting
            : tracking.state === "tracking"
              ? use3d && modelState === "loading"
                ? text.tracking.garmentLoading
                : showing3d
                  ? text.tracking.active3d
                  : text.tracking.tracking
              : text.tracking[tracking.state];
  const drawing = live && tracking.state === "tracking" && (showing3d || overlayReady);
  /** Whether there is anything to wear for this product: a 3D garment, or a cut-out to lay over the body. */
  const wearable = use3d || Boolean(color?.overlay);
  const alternative = products.find((item) => item.model) ?? products.find((item) => item.colors.some((entry) => entry.overlay));
  const started = tracking.state !== "off" && tracking.state !== "loading";
  const preparing = live && graphics && wearable && !drawing && (!started || (tracking.state === "tracking" && use3d && modelState === "loading"));
  const guide =
    !live || !wearable || !started || tracking.state === "failed" || (tracking.state === "tracking" && !close)
      ? null
      : tracking.state === "turned" || tracking.state === "back"
        ? text.tracking.guideTurn
        : tracking.state === "too_close" || tracking.state === "tracking"
          ? text.tracking.guideClose
          : text.tracking.guide;
  const note = !graphics
    ? text.graphics.title
    : showing3d
    ? `${text.model.note(model!.fabric)}${model!.status === "prototype" ? ` ${text.model.prototypeNote}` : ""}`
    : webglFailed && model
      ? text.model.webglFailed
      : modelState === "failed"
        ? text.model.loadFailed
        : color?.overlay
          ? text.ar.note
          : text.ar.noOverlay;

  const graphicsHelp = graphics ? null : (
    <>
      <strong>{text.graphics.title}</strong>
      <p>{text.graphics.why}</p>
      <ol>
        <li>{text.graphics.restart}</li>
        <li>{text.graphics.setting}</li>
      </ol>
    </>
  );

  if (!product) return <p className="t-lead text-muted">{text.catalog.empty}</p>;

  return (
    <div className="tryon">
      <section ref={stage} className="tryon-stage" aria-label={text.kicker} data-live={live} data-mirror={facing === "user"}>
        <video ref={video} className="tryon-video" playsInline muted aria-hidden="true" />
        <canvas ref={glCanvas} className="tryon-canvas tryon-gl" data-visible="false" aria-hidden="true" />
        <canvas ref={canvas} className="tryon-canvas" aria-hidden="true" />

        {!live ? (
          <div className="tryon-gate glass-2">
            {graphicsHelp ? (
              <div className="tryon-alert tryon-graphics" role="alert">
                {graphicsHelp}
              </div>
            ) : null}
            <p className="kicker">{text.privacy.title}</p>
            <ul className="tryon-privacy">
              <li>{text.privacy.why}</li>
              <li>{text.privacy.local}</li>
              <li>{ai.enabled && ai.provider ? text.privacy.ai(ai.provider) : text.privacy.aiOff}</li>
            </ul>
            {failure ? (
              <p className="tryon-alert" role="alert">
                {failure}
              </p>
            ) : null}
            <button type="button" className="btn btn-primary" onClick={() => (checkGraphics(), start())} disabled={cameraState === "starting"} aria-busy={cameraState === "starting" || undefined}>
              {cameraState === "starting" ? text.camera.starting : failure ? text.camera.retry : text.camera.start}
            </button>
            <p className="t-small text-muted">{text.camera.hint}</p>
          </div>
        ) : null}

        {live ? (
          <>
            <div className="tryon-status" aria-live="polite">
              <span className="tryon-chip" data-tone="ok">
                <i aria-hidden="true" />
                {text.camera.live}
              </span>
              {trackingText ? (
                <span className="tryon-chip" data-tone={tracking.state === "tracking" ? (use3d && modelState === "loading" ? "wait" : "ok") : tracking.state === "failed" || lost ? "danger" : "wait"}>
                  <i aria-hidden="true" />
                  {trackingText}
                  {tracking.state === "tracking" ? <span className="tryon-chip-note">{text.tracking.confidence(Math.round(tracking.confidence * 100))}</span> : null}
                  {tracking.state === "tracking" && fps !== null ? <span className="tryon-chip-note">{text.tracking.fps(fps)}</span> : null}
                </span>
              ) : null}
            </div>
            {guide ? (
              <p className="tryon-guide glass-2" data-top={drawing || undefined}>
                {guide}
              </p>
            ) : null}
            {preparing ? (
              <div className="tryon-wait glass-2" role="status">
                <i aria-hidden="true" />
                <p>{text.tracking.preparing}</p>
                <p className="t-small text-muted">{text.tracking.preparingNote}</p>
              </div>
            ) : null}
            {graphicsHelp ? (
              <div className="tryon-guide tryon-graphics glass-2" role="alert">
                {graphicsHelp}
              </div>
            ) : !wearable ? (
              <div className="tryon-guide glass-2" role="status">
                <p>{text.catalog.notWearable(product.name)}</p>
                {alternative ? (
                  <button type="button" className="btn btn-primary tryon-btn-sm" onClick={() => choose(alternative)}>
                    {text.catalog.wearInstead(alternative.name)}
                  </button>
                ) : null}
              </div>
            ) : null}
            {drawing ? (
              <span className="tryon-badge">
                {showing3d ? `${text.model.badge}${model!.status === "prototype" ? ` · ${text.model.prototype}` : ""}` : text.ar.badge}
              </span>
            ) : null}
            <div className="tryon-controls">
              {cameras > 1 ? (
                <button type="button" className="tryon-round" onClick={switchCamera} aria-label={text.camera.switch} title={text.camera.switch}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                    <path d="M4 8h3l1.5-2h7L17 8h3v11H4Z" />
                    <path d="M9 13.5a3 3 0 0 1 5.2-2M15 13.5a3 3 0 0 1-5.2 2M14.5 10v1.6h-1.6M9.5 17v-1.6h1.6" />
                  </svg>
                </button>
              ) : null}
              <button type="button" className="tryon-round" onClick={stop} aria-label={text.camera.stop} title={text.camera.stop}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <path d="M3.5 7.5h11v9h-11ZM14.5 10.5l6-3v9l-6-3M4 4l16 16" />
                </svg>
              </button>
            </div>
          </>
        ) : null}

        {aiResult?.ok ? (
          <figure className="tryon-result glass-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- a generated data URI, never stored */}
            <img src={aiResult.image} alt={`${product.name}, ${color?.name ?? ""}: ${text.ai.resultLabel}`} />
            <figcaption>
              <span className="tryon-badge tryon-badge-ai">{text.ai.resultLabel}</span>
              <button type="button" className="btn btn-secondary tryon-btn-sm" onClick={() => setAiResult(null)}>
                {text.ai.close}
              </button>
            </figcaption>
          </figure>
        ) : null}
      </section>

      <aside className="tryon-panel glass-2" aria-label={text.catalog.title}>
        <div className="tryon-panel-head">
          <h2 className="t-micro">{text.catalog.title}</h2>
          <p className="t-small text-muted">{text.catalog.note}</p>
        </div>
        <ul className="tryon-products">
          {products.map((item) => {
            const thumb = item.colors.find((entry) => entry.thumb)?.thumb;
            const ready = item.colors.some((entry) => entry.overlay);
            return (
              <li key={item.handle}>
                <button type="button" className="tryon-product" aria-pressed={item.handle === product.handle} onClick={() => choose(item)}>
                  <span className="tryon-thumb">
                    {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP from the media pipeline */}
                    {thumb ? <img src={thumb} alt="" width={64} height={80} loading="lazy" decoding="async" /> : null}
                  </span>
                  <span className="tryon-product-text">
                    <span className="tryon-product-name">{item.name}</span>
                    <span className="t-small text-muted">
                      {item.category} · {item.price}
                    </span>
                  </span>
                  <span className="tryon-product-tags">
                    {item.model ? <span className="tryon-tag tryon-tag-3d">{text.model.tag}</span> : ready ? <span className="tryon-tag">{text.catalog.arReady}</span> : null}
                    {item.isDemo ? <span className="demo-tag">{text.catalog.demo}</span> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="tryon-ai">
          <h2 className="t-micro">{text.ai.title}</h2>
          {ai.enabled && ai.provider ? (
            <>
              <label className="tryon-consent">
                <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                <span>{text.ai.consent(ai.provider)}</span>
              </label>
              <button type="button" className="btn btn-primary btn-full" disabled={!live || !consent || aiPending} aria-busy={aiPending || undefined} onClick={captureAndSend}>
                {aiPending ? text.ai.working : text.ai.capture}
              </button>
              {!live ? <p className="t-small text-muted">{text.ai.needCamera}</p> : null}
              {aiResult && !aiResult.ok ? (
                <p className="tryon-alert" role="alert">
                  {aiResult.message}
                </p>
              ) : null}
            </>
          ) : (
            <p className="t-small text-muted">{text.ai.off}</p>
          )}
        </div>
      </aside>

      <footer className="tryon-bar glass-2">
        <div className="tryon-selected">
          <span className="t-micro text-muted">{text.bar.selected}</span>
          <span className="tryon-selected-name">{product.name}</span>
          <span className="t-small text-muted">
            {product.category} · {product.price}
          </span>
        </div>
        <div className="tryon-colors" role="group" aria-label={text.catalog.color}>
          {product.colors.map((entry) => (
            <button
              key={entry.slug}
              type="button"
              className="tryon-swatch"
              style={{ background: entry.hex }}
              aria-pressed={entry.slug === selection.color}
              aria-label={`${text.catalog.color}: ${entry.name}`}
              title={entry.name}
              onClick={() => choose(product, entry.slug)}
            />
          ))}
          <span className="t-small">{color?.name}</span>
        </div>
        <p className="tryon-note t-small text-muted">{note}</p>
        <div className="tryon-bar-actions">
          <button type="button" className="btn btn-secondary tryon-btn-sm" onClick={reset}>
            {text.bar.reset}
          </button>
          <Link href={exitHref} className="btn btn-text tryon-btn-sm" onClick={(event) => (event.preventDefault(), exit())}>
            {text.bar.exit}
          </Link>
        </div>
      </footer>
    </div>
  );
}
