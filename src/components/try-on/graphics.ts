"use client";

import { useSyncExternalStore } from "react";

/*
 * Whether this browser can draw with WebGL right now. Both the garment and MediaPipe's body tracking
 * (on the CPU too) need it. It is not only a question of old browsers: after its graphics process has
 * crashed three times, Chrome turns WebGL off for every page until it is restarted.
 */

let available: boolean | null = null;
const listeners = new Set<() => void>();

function probe(): boolean {
  const context = document.createElement("canvas").getContext("webgl2");
  // Browsers allow only a few contexts at a time.
  context?.getExtension("WEBGL_lose_context")?.loseContext();
  return context !== null;
}

/** Tests again, and tells the page if the answer has changed. */
export function checkGraphics(): boolean {
  const now = probe();
  if (now !== available) {
    available = now;
    for (const listener of listeners) listener();
  }
  return now;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The server cannot know, so it says yes; the browser's own answer follows at once. */
export function useGraphics(): boolean {
  return useSyncExternalStore(subscribe, () => (available ??= probe()), () => true);
}
