import { OnchainTransferId } from "@linky-fit/domain";
import * as LSH from "@linky-fit/linkshu";
import { InboxCursorStore, OutboxStore, Pubkey } from "@linky-fit/linkstr";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Effect, Layer, Schema } from "effect";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { AppConfig } from "../config";
import { createDevice, type ImageFile } from "../services";
import { openBrowserStore } from "../storage/evolu.web";
export type Section = "transfers" | "chats" | "wallet" | "stats" | "settings";
type Route =
  | { section: "transfers"; transferId: OnchainTransferId | null }
  | { section: "chats"; peer: Pubkey | null }
  | { section: "wallet" | "stats" | "settings" };
const isPk = Schema.is(Pubkey);
const parseRoute = (hash: string): Route => {
  const [name = "", p = ""] = hash.replace(/^#\/?/u, "").split("/");
  if (name === "chats") return { section: "chats", peer: isPk(p) ? p : null };
  if (name === "wallet" || name === "stats" || name === "settings")
    return { section: name };
  return {
    section: "transfers",
    transferId: OnchainTransferId.is(p) ? p : null,
  };
};
const routeHash = (r: Route) =>
  r.section === "transfers" && r.transferId
    ? `#transfers/${r.transferId}`
    : r.section === "chats" && r.peer
      ? `#chats/${r.peer}`
      : `#${r.section}`;
export const sectionRoute = (s: Section): Route =>
  s === "transfers"
    ? { section: s, transferId: null }
    : s === "chats"
      ? { section: s, peer: null }
      : { section: s };
const WIPE_KEY = "linky.onchainOperator.wipePending";
const VAL_PFX = "linky.linkshu.value.";
const LEASE_PFX = "linky.linkshu.lease.";
const safe = <T>(fn: () => T, fb: T): T => {
  try {
    return fn();
  } catch {
    return fb;
  }
};
const ls = () => localStorage;
export const localStorageKv: KeyValueStorage = {
  getItem: (k) => safe(() => ls().getItem(k), null),
  setItem: (k, v) => safe(() => ls().setItem(k, v), undefined),
  removeItem: (k) => safe(() => ls().removeItem(k), undefined),
};
export const copyText = (s: string) =>
  navigator.clipboard.writeText(s).then(
    () => true,
    () => false,
  );
export const pasteText = () => navigator.clipboard.readText().catch(() => null);
const onEv = (ev: "hashchange" | "focus") => (cb: () => void) => {
  window.addEventListener(ev, cb);
  return () => window.removeEventListener(ev, cb);
};
export const useRoute = () =>
  parseRoute(
    useSyncExternalStore(onEv("hashchange"), () => window.location.hash),
  );
export const navigateTo = (r: Route) =>
  void (window.location.hash = routeHash(r));
export const useCzkPerBtc = () => {
  const fk = LSH.FIAT_RATES_CACHE_STORAGE_KEY;
  const [rates, setRates] = useState(() =>
    LSH.decodeFiatRates(localStorageKv.getItem(fk)),
  );
  useEffect(() => {
    if (!LSH.isFiatRatesStale(rates)) return;
    const ac = new AbortController();
    void LSH.fetchFiatRates(ac.signal).then(
      (f) => f && (setRates(f), localStorageKv.setItem(fk, JSON.stringify(f))),
      () => undefined,
    );
    return () => ac.abort();
  }, [rates, fk]);
  return rates?.czkPerBtc ?? null;
};
export const reloadApp = () => window.location.replace("/");
export const resetDevice = () => (
  localStorageKv.setItem(WIPE_KEY, "1"),
  reloadApp()
);
export const finishPendingWipe = async () => {
  if (localStorageKv.getItem(WIPE_KEY) !== "1") return;
  const deadline = Date.now() + 10_000;
  // Previous page's worker can hold OPFS files open briefly.
  for (;;) {
    try {
      const root = await navigator.storage?.getDirectory?.();
      if (root)
        for await (const n of root.keys())
          await root.removeEntry(n, { recursive: true });
      break;
    } catch (cause) {
      if (Date.now() >= deadline)
        throw new Error(
          "Close other operator console tabs and reload to finish resetting.",
          { cause },
        );
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  const dbs = (await indexedDB.databases?.()) ?? [];
  const del = (n: string) =>
    new Promise<void>((r) => {
      const q = indexedDB.deleteDatabase(n);
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  await Promise.all(dbs.flatMap(({ name }) => (name ? [del(name)] : [])));
  safe(() => ls().clear(), undefined);
};
const readLease = (k: string) =>
  safe(() => {
    const p: unknown = JSON.parse(ls().getItem(k) ?? "");
    if (typeof p !== "object" || p === null) return null;
    const lease: unknown = Reflect.get(p, "lease");
    const exp: unknown = Reflect.get(p, "expiresAtMs");
    return typeof lease === "string" && typeof exp === "number"
      ? { lease, exp }
      : null;
  }, null);
const writeLease = (k: string, lease: string, expiresAtMs: number) =>
  ls().setItem(k, JSON.stringify({ lease, expiresAtMs }));
const linkshuKvLayer = Layer.sync(
  LSH.KeyValueStore,
  (): LSH.KeyValueStoreService => {
    const locks =
      globalThis.isSecureContext && "locks" in navigator
        ? navigator.locks
        : null;
    const held = new Map<
      LSH.LeaseId,
      { key: string; rel: () => void; done: Promise<void> }
    >();
    const lk = (k: string) => LEASE_PFX + k;
    const webLocks = locks && {
      tryAcquireLease: (key: string) =>
        Effect.callback<LSH.LeaseId | null>((resume) => {
          const lease = LSH.LeaseId.make(crypto.randomUUID());
          const req = locks.request(lk(key), { ifAvailable: true }, (l) =>
            l
              ? new Promise<void>((rel) => {
                  held.set(lease, { key, rel, done: req });
                  resume(Effect.succeed(lease));
                })
              : (resume(Effect.succeed(null)), undefined),
          );
          req.then(
            () => held.delete(lease),
            () => (held.delete(lease), resume(Effect.succeed(null))),
          );
        }),
      renewLease: () => Effect.void,
      releaseLease: (key: string, lease: LSH.LeaseId) =>
        Effect.suspend(() => {
          const e = held.get(lease);
          if (e?.key !== key) return Effect.void;
          return (e.rel(), Effect.promise(() => e.done));
        }),
    };
    const fallbackLocks = {
      tryAcquireLease: (key: string, ttl: number) =>
        Effect.sync(() => {
          const [k, now] = [lk(key), Date.now()];
          const cur = readLease(k);
          if (cur && cur.exp > now) return null;
          const lease = LSH.LeaseId.make(crypto.randomUUID());
          writeLease(k, lease, now + ttl);
          return readLease(k)?.lease === lease ? lease : null;
        }),
      renewLease: (key: string, lease: LSH.LeaseId, ttl: number) =>
        Effect.sync(() => {
          const k = lk(key);
          if (readLease(k)?.lease === lease)
            writeLease(k, lease, Date.now() + ttl);
        }),
      releaseLease: (key: string, lease: LSH.LeaseId) =>
        Effect.sync(() => {
          const k = lk(key);
          if (readLease(k)?.lease === lease) ls().removeItem(k);
        }),
    };
    return {
      get: (k) => Effect.sync(() => ls().getItem(VAL_PFX + k)),
      set: (k, v) => Effect.sync(() => ls().setItem(VAL_PFX + k, v)),
      remove: (k) => Effect.sync(() => ls().removeItem(VAL_PFX + k)),
      listKeys: (pfx) =>
        Effect.sync(() =>
          Array.from({ length: ls().length }, (_, i) => ls().key(i)).flatMap(
            (k) =>
              k?.startsWith(VAL_PFX + pfx) ? [k.slice(VAL_PFX.length)] : [],
          ),
        ),
      ...(webLocks ?? fallbackLocks),
    };
  },
);
export interface PickedImage {
  file: File;
  url: string;
  width: number;
  height: number;
}
interface Crop {
  center: { x: number; y: number };
  zoom: number;
}
export const cropSquare = (w: number, h: number, crop: Crop) => {
  const side = Math.min(w, h) / Math.max(1, crop.zoom);
  const half = side / 2;
  const clamp = (v: number, max: number) =>
    Math.min(max - half, Math.max(half, v));
  return {
    x: clamp(crop.center.x, w) - half,
    y: clamp(crop.center.y, h) - half,
    side,
  };
};
const loadImg = (url: string) =>
  new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("image did not load"));
    img.src = url;
  });
export const pickImage = async (): Promise<PickedImage | null> => {
  const file = await new Promise<File | null>((res) => {
    const el = document.createElement("input");
    el.type = "file";
    el.accept = "image/*";
    el.style.cssText =
      "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
    const done = (f: File | null) => (el.remove(), res(f));
    el.addEventListener("change", () => done(el.files?.[0] ?? null));
    el.addEventListener("cancel", () => done(null));
    document.body.append(el);
    el.click();
  });
  if (!file) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImg(url);
    return { file, url, width: img.naturalWidth, height: img.naturalHeight };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
};
export const releaseImage = (img: PickedImage) => URL.revokeObjectURL(img.url);
export const renderSquare = async (
  picked: PickedImage,
  crop: Crop,
): Promise<ImageFile> => {
  const img = await loadImg(picked.url);
  const { x, y, side } = cropSquare(picked.width, picked.height, crop);
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, x, y, side, side, 0, 0, 512, 512);
  const enc = (t: string) =>
    new Promise<Blob | null>((r) => c.toBlob(r, t, 0.85));
  const webp = await enc("image/webp");
  const blob = webp?.type === "image/webp" ? webp : await enc("image/jpeg");
  if (!blob) throw new Error("image not encoded");
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type };
};
export const createBrowserDevice = (config: AppConfig) =>
  createDevice(config, {
    kv: localStorageKv,
    openStore: (a) => openBrowserStore(a, config),
    servicePorts: (a) => ({
      outboxStore: OutboxStore.fromStringStorage(
        ls(),
        `linky.onchainOperator.outbox.${a.pubkey}`,
      ),
      inboxCursorStore: InboxCursorStore.fromStringStorage(
        ls(),
        `linky.onchainOperator.inboxCursor.${a.pubkey}`,
      ),
      keyValueStore: linkshuKvLayer,
      fetch: (i, init) => fetch(i, init),
      onFocus: onEv("focus"),
    }),
    reload: reloadApp,
    resetDevice,
  });
