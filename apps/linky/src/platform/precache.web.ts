/// <reference lib="es2020" />
/// <reference lib="dom" />
/// <reference lib="webworker" />

import {
  PrecacheController,
  PrecacheRoute,
  type PrecacheEntry,
} from "workbox-precaching";
import { registerRoute } from "workbox-routing";

declare const self: ServiceWorkerGlobalScope;

const PARALLEL_PRECACHE_DOWNLOADS = 4;

/**
 * Workbox's own install downloads one file at a time, so a slow connection
 * mostly waits for round trips. One failed file rejects, and with it the install.
 */
async function downloadPrecache(
  controller: PrecacheController,
  event: ExtendableEvent,
): Promise<void> {
  const remaining = [...controller.getURLsToCacheKeys()];
  const downloadRemaining = async () => {
    for (
      let file = remaining.shift();
      file !== undefined;
      file = remaining.shift()
    ) {
      const [url, cacheKey] = file;
      // `no-cache` reuses what the page just loaded once the server confirms it is current.
      const request = new Request(url, {
        cache: "no-cache",
        credentials: "same-origin",
      });
      await Promise.all(
        controller.strategy.handleAll({ event, params: { cacheKey }, request }),
      );
    }
  };
  try {
    await Promise.all(
      Array.from({ length: PARALLEL_PRECACHE_DOWNLOADS }, downloadRemaining),
    );
  } finally {
    remaining.length = 0;
  }
}

/** Installs the build's files as one version, serves them, and drops the previous version's once this worker takes over. */
export function servePrecache(
  precacheManifest: Array<PrecacheEntry | string>,
): PrecacheController {
  const controller = new PrecacheController();
  controller.addToCacheList(precacheManifest);
  self.addEventListener("install", (event) => {
    event.waitUntil(downloadPrecache(controller, event));
  });
  self.addEventListener("activate", (event) => {
    void controller.activate(event);
  });
  registerRoute(new PrecacheRoute(controller));
  return controller;
}
