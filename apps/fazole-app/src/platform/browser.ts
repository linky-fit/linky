import * as LS from "@linky-fit/linkshu";
import { InboxCursorStore, OutboxStore, type Pubkey } from "@linky-fit/linkstr";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Clock, Effect, Layer } from "effect";
import { useSyncExternalStore } from "react";
import { parseRoute, routeHash, type Route } from "../routing";
import type { ImageFile } from "../services";

const safe = <A>(fn: () => A, fb: A) => {
  try {
    return fn();
  } catch {
    return fb;
  }
};
export const localStorageKv: KeyValueStorage = {
  getItem: (k) => safe(() => localStorage.getItem(k), null),
  setItem: (k, v) => safe(() => localStorage.setItem(k, v), undefined),
  removeItem: (k) => safe(() => localStorage.removeItem(k), undefined),
};
export const copyText = (text: string) =>
  navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
export const pasteText = () => navigator.clipboard.readText().catch(() => null);
const onWin = (ev: string, fn: () => void) => {
  window.addEventListener(ev, fn);
  return () => window.removeEventListener(ev, fn);
};
export const onOnline = (fn: () => void) => onWin("online", fn);
export const useRoute = (): Route =>
  useSyncExternalStore(
    (fn) => onWin("hashchange", fn),
    () => parseRoute(window.location.hash),
  );
export const navigateTo = (r: Route) => {
  window.location.hash = routeHash(r);
};
export const replaceRoute = (r: Route) => window.location.replace(routeHash(r));
export const LANGUAGES = ["cs", "en"] as const;
export type Language = (typeof LANGUAGES)[number];
export const LANGUAGE_NAMES: Record<Language, string> = {
  cs: "Čeština",
  en: "English",
};
const LANG_KEY = "linky.fazole.language";
const storedLang = localStorageKv.getItem(LANG_KEY);
export const language: Language =
  LANGUAGES.find((l) => l === storedLang) ??
  (navigator.language.toLowerCase().startsWith("cs") ? "cs" : "en");
export const locale = language === "cs" ? "cs-CZ" : "en";
const swListeners = new Set<(v: boolean) => void>();
const heldWork = new Set<Promise<void>>();
let needRefresh = false;
let applying = false;
let updateSw: ((reloadPage?: boolean) => Promise<void>) | null = null;
const setNeedRefresh = (v: boolean) => {
  if ((v && applying) || needRefresh === v) return;
  needRefresh = v;
  swListeners.forEach((fn) => fn(v));
};
export const subscribeNeedRefresh = (fn: (v: boolean) => void) => {
  swListeners.add(fn);
  fn(needRefresh);
  return () => void swListeners.delete(fn);
};
export const deferUpdateWhile = <A>(work: Promise<A>): Promise<A> => {
  const s: Promise<void> = work.then(
    () => void heldWork.delete(s),
    () => void heldWork.delete(s),
  );
  heldWork.add(s);
  return work;
};
const settled = async () => {
  while (heldWork.size > 0) await Promise.allSettled(heldWork);
};
export const applyUpdate = async () => {
  if (applying) return;
  applying = true;
  setNeedRefresh(false);
  await settled();
  if (!updateSw) return location.reload();
  try {
    await updateSw(true);
    setTimeout(() => location.reload(), 1_500);
  } catch (e) {
    console.warn("[fazole] service worker update failed", e);
    applying = false;
    setNeedRefresh(true);
  }
};
export const registerPwa = () => {
  void import("virtual:pwa-register").then(({ registerSW }) => {
    updateSw = registerSW({
      immediate: true,
      onNeedRefresh: () => setNeedRefresh(true),
      onRegisteredSW: (_u, reg) => {
        if (!reg) return;
        const check = () =>
          navigator.onLine &&
          reg
            .update()
            .catch((e: unknown) =>
              console.warn("[fazole] service worker update check failed", e),
            );
        setInterval(check, 30_000);
        onWin("focus", check);
        onWin("online", check);
        document.addEventListener(
          "visibilitychange",
          () => document.visibilityState === "visible" && check(),
        );
      },
    });
  });
  if (!("serviceWorker" in navigator)) return;
  const hadCtrl = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    setNeedRefresh(false);
    if (hadCtrl && !applying) void settled().then(() => location.reload());
  });
};
export const switchLanguage = async (next: Language) => {
  localStorageKv.setItem(LANG_KEY, next);
  await settled();
  location.reload();
};
export const linkstrStores = (pk: Pubkey) => ({
  outboxStore: OutboxStore.fromStringStorage(
    localStorage,
    `linky.fazole.outbox.${pk}`,
  ),
  inboxCursorStore: InboxCursorStore.fromStringStorage(
    localStorage,
    `linky.fazole.inboxCursor.${pk}`,
  ),
});
type PwCtor = new (d: {
  id: string;
  name: string;
  password: string;
}) => Credential;
export type PasswordManagerSaveResult = "saved" | "unsupported" | "failed";
const isPwCtor = (v: unknown): v is PwCtor => typeof v === "function";
export const saveRecoverySeedToPasswordManager = async (
  a: { readonly recoverySeed: string; readonly npub: string },
  shopName: string | null,
): Promise<PasswordManagerSaveResult> => {
  const Ctor: unknown = Reflect.get(globalThis, "PasswordCredential");
  if (!isPwCtor(Ctor) || !globalThis.isSecureContext) return "unsupported";
  try {
    await navigator.credentials.store(
      new Ctor({
        id: `fazole.fit:${a.npub}`,
        name: shopName ?? "Fazole",
        password: a.recoverySeed,
      }),
    );
    return "saved";
  } catch {
    return "failed";
  }
};
const WIPE_KEY = "linky.fazole.wipePending";
export const reloadApp = () => window.location.replace("/");
export const resetDevice = () => {
  localStorageKv.setItem(WIPE_KEY, "1");
  reloadApp();
};
export const finishPendingWipe = async () => {
  if (localStorageKv.getItem(WIPE_KEY) !== "1") return;
  const deadline = Date.now() + 10_000;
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
          "Close other Fazole tabs and reload to finish resetting.",
          { cause },
        );
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  await Promise.all(
    ((await indexedDB.databases?.()) ?? []).flatMap(({ name }) =>
      name
        ? [
            new Promise<void>((r) => {
              const req = indexedDB.deleteDatabase(name);
              req.onsuccess = req.onerror = req.onblocked = () => r();
            }),
          ]
        : [],
    ),
  );
  safe(() => localStorage.clear(), undefined);
};
const VAL_PRE = "linky.linkshu.value.";
const LEASE_PRE = "linky.linkshu.lease.";
const readLease = (k: string) =>
  safe(() => {
    const p: unknown = JSON.parse(localStorage.getItem(k) ?? "");
    if (typeof p !== "object" || p === null) return null;
    const lease: unknown = Reflect.get(p, "lease");
    const exp: unknown = Reflect.get(p, "expiresAtMs");
    return typeof lease === "string" && typeof exp === "number"
      ? { lease, exp }
      : null;
  }, null);
const makeLeases = (): Pick<
  LS.KeyValueStoreService,
  "tryAcquireLease" | "renewLease" | "releaseLease"
> => {
  if (globalThis.isSecureContext && "locks" in navigator) {
    const held = new Map<
      LS.LeaseId,
      { key: string; release: () => void; released: Promise<void> }
    >();
    return {
      tryAcquireLease: (key) =>
        Effect.callback<LS.LeaseId | null>((resume) => {
          const lease = LS.LeaseId.make(crypto.randomUUID());
          const req = navigator.locks.request(
            LEASE_PRE + key,
            { ifAvailable: true },
            (lock) => {
              if (lock === null) return resume(Effect.succeed(null));
              return new Promise<void>((release) => {
                held.set(lease, { key, release, released: req });
                resume(Effect.succeed(lease));
              });
            },
          );
          req.then(
            () => held.delete(lease),
            () => {
              held.delete(lease);
              resume(Effect.succeed(null));
            },
          );
        }),
      renewLease: () => Effect.void,
      releaseLease: (key, lease) =>
        Effect.suspend(() => {
          const e = held.get(lease);
          if (e?.key !== key) return Effect.void;
          e.release();
          return Effect.promise(() => e.released);
        }),
    };
  }
  const write = (k: string, lease: string, expiresAtMs: number) =>
    localStorage.setItem(k, JSON.stringify({ expiresAtMs, lease }));
  return {
    tryAcquireLease: (key, ttl) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const k = LEASE_PRE + key;
        const h = readLease(k);
        if (h && h.exp > now) return null;
        const lease = LS.LeaseId.make(crypto.randomUUID());
        write(k, lease, now + ttl);
        return readLease(k)?.lease === lease ? lease : null;
      }),
    renewLease: (key, lease, ttl) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const k = LEASE_PRE + key;
        if (readLease(k)?.lease === lease) write(k, lease, now + ttl);
      }),
    releaseLease: (key, lease) =>
      Effect.sync(() => {
        const k = LEASE_PRE + key;
        if (readLease(k)?.lease === lease) localStorage.removeItem(k);
      }),
  };
};
export const localStorageKeyValueStore: Layer.Layer<LS.KeyValueStore> =
  Layer.sync(
    LS.KeyValueStore,
    (): LS.KeyValueStoreService => ({
      get: (k) => Effect.sync(() => localStorage.getItem(VAL_PRE + k)),
      set: (k, v) => Effect.sync(() => localStorage.setItem(VAL_PRE + k, v)),
      remove: (k) => Effect.sync(() => localStorage.removeItem(VAL_PRE + k)),
      listKeys: (prefix) =>
        Effect.sync(() =>
          Array.from({ length: localStorage.length }, (_, i) =>
            localStorage.key(i),
          )
            .filter(
              (k): k is string => k?.startsWith(VAL_PRE + prefix) ?? false,
            )
            .map((k) => k.slice(VAL_PRE.length)),
        ),
      ...makeLeases(),
    }),
  );
export const startQrScanner = async (
  video: HTMLVideoElement,
  onText: (text: string) => boolean,
): Promise<() => void> => {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: "environment" },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
  });
  const { default: jsQR } = await import("jsqr");
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    stream.getTracks().forEach((tr) => tr.stop());
    video.srcObject = null;
  };
  video.srcObject = stream;
  await video.play().catch(() => undefined);
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const scan = () => {
    if (stopped) return;
    const { videoWidth: w, videoHeight: h } = video;
    if (ctx && w > 0 && h > 0) {
      const s = Math.min(1, 640 / Math.max(w, h));
      c.width = Math.round(w * s);
      c.height = Math.round(h * s);
      ctx.drawImage(video, 0, 0, c.width, c.height);
      const txt = jsQR(
        ctx.getImageData(0, 0, c.width, c.height).data,
        c.width,
        c.height,
      )?.data.trim();
      if (txt && onText(txt)) return stop();
    }
    timer = setTimeout(scan, 200);
  };
  scan();
  return stop;
};
export interface PickedImage {
  readonly file: File;
  readonly url: string;
  readonly width: number;
  readonly height: number;
}
interface Crop {
  readonly center: { readonly x: number; readonly y: number };
  readonly zoom: number;
}
export const cropSquare = (w: number, h: number, { center, zoom }: Crop) => {
  const side = Math.min(w, h) / Math.max(1, zoom);
  const half = side / 2;
  const clamp = (v: number, ext: number) =>
    Math.min(ext - half, Math.max(half, v));
  return { x: clamp(center.x, w) - half, y: clamp(center.y, h) - half, side };
};
const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("image did not load"));
    img.src = url;
  });
export const pickImage = async (): Promise<PickedImage | null> => {
  const file = await new Promise<File | null>((res) => {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = "image/*";
    inp.style.cssText =
      "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
    const done = (f: File | null) => {
      inp.remove();
      res(f);
    };
    inp.addEventListener("change", () => done(inp.files?.[0] ?? null));
    inp.addEventListener("cancel", () => done(null));
    document.body.append(inp);
    inp.click();
  });
  if (!file) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    return { file, url, width: img.naturalWidth, height: img.naturalHeight };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
};
export const releaseImage = (img: PickedImage) => URL.revokeObjectURL(img.url);
const encode = (c: HTMLCanvasElement, t: string) =>
  new Promise<Blob | null>((r) => c.toBlob(r, t, 0.85));
export const renderSquare = async (
  picked: PickedImage,
  crop: Crop,
): Promise<ImageFile> => {
  const img = await loadImage(picked.url);
  const { x, y, side } = cropSquare(picked.width, picked.height, crop);
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, x, y, side, side, 0, 0, 512, 512);
  const webp = await encode(c, "image/webp");
  const blob =
    webp?.type === "image/webp" ? webp : await encode(c, "image/jpeg");
  if (!blob) throw new Error("image not encoded");
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type };
};
