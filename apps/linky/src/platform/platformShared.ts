import type { BankOfferId, Pubkey } from "@linky-fit/linkstr";
import type { PickedFile } from "@linky-fit/linky-core/lib/chat";
import * as LWal from "@linky-fit/linky-core/lib/wallet";
import * as Plat from "@linky-fit/linky-core/platform";
import * as U from "@linky-fit/linky-core/utils";
import * as Proxy from "@linky-fit/proxy-payment";
import { Option, Schema } from "effect";
export const tryOr = <A>(fn: () => A, fb: A): A => {
  try {
    return fn();
  } catch {
    return fb;
  }
};
export const AVATAR_SIZE_PX = 512;
export interface AvatarCrop {
  readonly centerX: number;
  readonly centerY: number;
  readonly zoom: number;
}
export const squareAvatarCrop = (sw: number, sh: number, crop?: AvatarCrop) => {
  const side = Math.min(sw, sh) / Math.max(1, crop?.zoom ?? 1);
  const h = side / 2;
  const cx = clamp(crop?.centerX ?? sw / 2, h, sw - h);
  const cy = clamp(crop?.centerY ?? sh / 2, h, sh - h);
  return { sx: cx - h, sy: cy - h, side };
};
const stripUrl = (v: string) =>
  tryOr(() => {
    const u = new URL(v);
    return `${u.origin}${u.pathname}`;
  }, "[redacted URL]");
export const redactDiagnosticText = (value: string): string =>
  value
    .replace(/https?:\/\/[^\s)]+/gi, stripUrl)
    .replace(/(?:%[0-9a-f]{2})+/gi, (e) =>
      tryOr(() => decodeURIComponent(e), "[redacted encoded value]"),
    )
    .replace(
      /\b(?:[a-z]+(?:[\s,;+"']|\\[nrt"])+){11,}[a-z]+\b/gi,
      "[redacted recovery phrase]",
    )
    .replace(
      /\b(?:nsec|ncryptsec)1[023456789acdefghjklmnpqrstuvwxyz]+\b/gi,
      "[redacted secret key]",
    )
    .replace(/\bcashu[ab][a-z0-9_-]{20,}\b/gi, "[redacted cashu token]")
    .replace(/\b[0-9a-f]{64}\b/gi, "[redacted 32-byte value]");
export const stringifyDiagnosticValue = (value: unknown): string =>
  JSON.stringify(
    value,
    (_k, item: unknown) => {
      if (typeof item === "string") return redactDiagnosticText(item);
      if (
        Array.isArray(item) &&
        item.length >= 12 &&
        item.every(
          (w: unknown) => typeof w === "string" && /^[a-z]+$/i.test(w.trim()),
        )
      )
        return "[redacted recovery phrase]";
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const es = Object.entries(item);
        if (es.some(([k]) => redactDiagnosticText(k) !== k))
          return Object.fromEntries(
            es.map(([k, v]) => [redactDiagnosticText(k), v]),
          );
      }
      return item;
    },
    2,
  ) ?? "null";
export const readDiagnosticAttempt = (key: string): unknown => {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return null;
    const clean = stringifyDiagnosticValue(JSON.parse(raw));
    sessionStorage.setItem(key, clean);
    return JSON.parse(clean);
  } catch {
    tryOr(() => sessionStorage.removeItem(key), undefined);
    return null;
  }
};
export const collectBootEnvironment = () => ({
  displayModeStandalone:
    typeof matchMedia === "function" &&
    matchMedia("(display-mode: standalone)").matches,
  documentVisibility: document.visibilityState,
  features: {
    broadcastChannel: typeof BroadcastChannel !== "undefined",
    cacheStorage: typeof caches !== "undefined",
    indexedDb: typeof indexedDB !== "undefined",
    locks: Boolean(navigator.locks),
    opfs: typeof navigator.storage?.getDirectory === "function",
    serviceWorker: "serviceWorker" in navigator,
    worker: typeof Worker !== "undefined",
  },
  language: redactDiagnosticText(navigator.language),
  online: typeof navigator.onLine === "boolean" ? navigator.onLine : null,
  page: {
    origin: location.origin,
    pathname: redactDiagnosticText(location.pathname),
  },
  screen: {
    devicePixelRatio,
    height: screen.height,
    viewportHeight: innerHeight,
    viewportWidth: innerWidth,
    width: screen.width,
  },
  secureContext: typeof isSecureContext === "boolean" ? isSecureContext : null,
  userAgent: redactDiagnosticText(navigator.userAgent),
});
export const downloadBlobInBrowser = (blob: Blob, download: string): void => {
  const href = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), {
    href,
    download,
    rel: "noopener",
  });
  document.body.appendChild(a);
  a.click();
  a.remove();
  globalThis.setTimeout(() => URL.revokeObjectURL(href), 1_000);
};
export const downloadDiagnosticJson = (report: unknown): void =>
  downloadBlobInBrowser(
    new Blob([stringifyDiagnosticValue(report)], {
      type: "application/json;charset=utf-8",
    }),
    `linky-boot-diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  );
export const MIN_SCALE = 1;
export const MAX_SCALE = 6;
export const DOUBLE_TAP_SCALE = 2.5;
export const DOUBLE_TAP_MS = 300;
export const TAP_MOVE_THRESHOLD_PX = 6;
export const WHEEL_ZOOM_SENSITIVITY = 0.01;
export interface Point {
  x: number;
  y: number;
}
export interface ImageZoomTransform {
  scale: number;
  x: number;
  y: number;
}
export interface GestureStart {
  center: Point;
  distance: number;
  transform: ImageZoomTransform;
}
export interface StageGeometry {
  center: Point;
  half: Point;
}
export const IDENTITY: ImageZoomTransform = { scale: 1, x: 0, y: 0 };
export const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));
export const relativeTo = (p: Point, o: Point): Point => ({
  x: p.x - o.x,
  y: p.y - o.y,
});
export const summarizePointers = (pointers: readonly Point[]) => {
  const [a, b] = pointers;
  if (!a) return { center: { x: 0, y: 0 }, distance: 0 };
  if (!b) return { center: a, distance: 0 };
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(b.x - a.x, b.y - a.y),
  };
};
export const transformAround = (
  start: GestureStart,
  center: Point,
  scale: number,
  half: Point,
): ImageZoomTransform => {
  const r = scale / start.transform.scale;
  const [lx, ly] = [(scale - 1) * half.x, (scale - 1) * half.y];
  return {
    scale,
    x: clamp(center.x - (start.center.x - start.transform.x) * r, -lx, lx),
    y: clamp(center.y - (start.center.y - start.transform.y) * r, -ly, ly),
  };
};
const SPD_PFX = "linky.bank_payment_offer_spd_record.v1";
const STAG_PFX = "linky.bank_payment_offer_stagger.v1";
const keyOf = (p: string, id: BankOfferId) => `${p}.${encodeURIComponent(id)}`;
const decSpd = Schema.decodeUnknownOption(
  Schema.fromJsonString(LWal.BankPaymentOfferSpdRecord),
);
const decStag = Schema.decodeUnknownOption(
  Schema.fromJsonString(Proxy.BankPaymentOfferStaggerRecord),
);
const encStag = Schema.encodeSync(
  Schema.fromJsonString(Proxy.BankPaymentOfferStaggerRecord),
);
export const buildSpdRecord = (a: {
  offerId: BankOfferId;
  ownerPubkey: string;
  singleTabRiskAccepted?: boolean;
  spdPayload: string;
}): LWal.BankPaymentOfferSpdRecord | null => {
  const spdPayload = a.spdPayload.trim();
  return spdPayload
    ? {
        offerId: a.offerId,
        createdAtSec: U.nowSeconds(),
        ownerPubkey: a.ownerPubkey,
        ...(a.singleTabRiskAccepted ? { singleTabRiskAccepted: true } : {}),
        spdPayload,
      }
    : null;
};
export const makeStaggerStorage = (
  s: Pick<Plat.SyncStorage, "getItem" | "setItem" | "removeItem" | "keys">,
) => {
  const read = (k: string) =>
    tryOr(() => Option.getOrNull(decStag(s.getItem(k))), null);
  const remember = (r: Proxy.BankPaymentOfferStaggerRecord) =>
    r.pending.length > 0 &&
    tryOr(() => s.setItem(keyOf(STAG_PFX, r.offerId), encStag(r)), undefined);
  const forget = (id: BankOfferId) =>
    tryOr(() => s.removeItem(keyOf(STAG_PFX, id)), undefined);
  return {
    readBankPaymentOfferStaggerRecords: (owner: Pubkey) => {
      const now = U.nowSeconds();
      return tryOr(() => s.keys(), []).flatMap((k) => {
        if (!k.startsWith(`${STAG_PFX}.`)) return [];
        const r = read(k);
        if (!r || Proxy.isBankPaymentOfferStaggerRecordExpired(r, now)) {
          tryOr(() => s.removeItem(k), undefined);
          return [];
        }
        return r.ownerPubkey === owner ? [r] : [];
      });
    },
    rememberBankPaymentOfferStaggerQueue: (
      r: Proxy.BankPaymentOfferStaggerRecord,
    ) => void remember(r),
    forgetBankPaymentOfferStaggerQueue: (id: BankOfferId) => void forget(id),
    removeBankPaymentOfferStaggerRecipients: (
      id: BankOfferId,
      peers: readonly Pubkey[],
    ) => {
      const r = read(keyOf(STAG_PFX, id));
      if (!r) return;
      const pending = r.pending.filter((x) => !peers.includes(x.peer));
      if (pending.length === 0) forget(id);
      else remember({ ...r, pending });
    },
  };
};
export const makeKvBankPaymentOfferStorage = (
  storage: Plat.SyncStorage,
): LWal.BankPaymentOfferStorage => {
  const held = new Set<string>();
  const min = new Set<string>();
  const readSpd = (k: string) => Option.getOrNull(decSpd(storage.getItem(k)));
  const readLive = (owner: string) => {
    const now = U.nowSeconds();
    return storage.keys().flatMap((k) => {
      if (!k.startsWith(`${SPD_PFX}.`)) return [];
      const r = readSpd(k);
      if (!r || !LWal.isLiveSpdRecord(r, now)) {
        storage.removeItem(k);
        return [];
      }
      return r.ownerPubkey === owner ? [r] : [];
    });
  };
  return {
    ...makeStaggerStorage(storage),
    canLockAcrossTabs: () => true,
    withLeaseLock: async ({ key, fn }) => {
      if (held.has(key)) throw new Error(`Lock is held: ${key}`);
      held.add(key);
      try {
        return await fn();
      } finally {
        held.delete(key);
      }
    },
    rememberBankPaymentOfferSpdPayload: async (a) => {
      const r = buildSpdRecord(a);
      if (r) storage.setItem(keyOf(SPD_PFX, a.offerId), JSON.stringify(r));
    },
    readBankPaymentOfferSpdRecord: async (a) =>
      readLive(a.ownerPubkey).find((r) => r.offerId === a.offerId) ?? null,
    readBankPaymentOfferIdsForSpdPayload: async (a) =>
      readLive(a.ownerPubkey).flatMap((r) =>
        r.spdPayload === a.spdPayload ? [r.offerId] : [],
      ),
    reserveBankPaymentOfferBankDetails: async (a) => {
      const r = readSpd(keyOf(SPD_PFX, a.offerId));
      if (
        !r ||
        r.ownerPubkey !== a.ownerPubkey ||
        !LWal.isLiveSpdRecord(r, U.nowSeconds())
      )
        return false;
      if (r.pin) return r.pin.peer === a.peer;
      storage.setItem(
        keyOf(SPD_PFX, a.offerId),
        JSON.stringify({ ...r, pin: { delivered: false, peer: a.peer } }),
      );
      return true;
    },
    markBankPaymentOfferBankDetailsDelivered: async (a) => {
      const r = readSpd(keyOf(SPD_PFX, a.offerId));
      if (r?.pin?.peer === a.peer)
        storage.setItem(
          keyOf(SPD_PFX, a.offerId),
          JSON.stringify({ ...r, pin: { delivered: true, peer: a.peer } }),
        );
    },
    forgetBankPaymentOfferSpdPayloads: async (ids) => {
      for (const id of ids) storage.removeItem(keyOf(SPD_PFX, id));
    },
    isBankPaymentOfferMinimized: (c, o) => min.has(`${c}\n${o}`),
    setBankPaymentOfferMinimized: (c, o, m) =>
      void min[m ? "add" : "delete"](`${c}\n${o}`),
  };
};
export interface SecureStoreApi {
  readonly getItemAsync: (key: string) => Promise<string | null>;
  readonly setItemAsync: (key: string, value: string) => Promise<void>;
  readonly deleteItemAsync: (key: string) => Promise<void>;
}
export const makeNativeSecrets = (api: SecureStoreApi) => {
  const read = async (key: string): Promise<Plat.SecretRead> => {
    try {
      const value = U.asNonEmptyString(await api.getItemAsync(key));
      return value === null ? { _tag: "Missing" } : { _tag: "Found", value };
    } catch (e) {
      return {
        _tag: "Unavailable",
        cause: U.getUnknownErrorMessage(e, "secure storage read failed"),
      };
    }
  };
  const write = async (key: string, value: string): Promise<boolean> => {
    const norm = U.asNonEmptyString(value);
    try {
      if (norm === null) await api.deleteItemAsync(key);
      else await api.setItemAsync(key, norm);
      const stored = await read(key);
      return norm === null
        ? stored._tag === "Missing"
        : stored._tag === "Found" && stored.value === norm;
    } catch {
      return false;
    }
  };
  const store: Plat.SecretStore = {
    read: async (key) => {
      const s = await read(key);
      return s._tag === "Found" ? s.value : null;
    },
    writeSet: async (entries) => {
      const keys = Object.keys(entries);
      for (const k of keys) {
        if (await write(k, entries[k] ?? "")) continue;
        if (keys.length > 1)
          await Promise.allSettled(keys.map((x) => api.deleteItemAsync(x)));
        throw new Plat.SecretsNotSaved([k]);
      }
    },
    remove: (key) => api.deleteItemAsync(key),
  };
  return { read, store };
};
export const SPAYD_FILENAME = "platba.spayd";
export const SPD_QR_JPEG_FILENAME = "platba.jpg";
export const SPAYD_MIME_TYPE = "application/x-shortpaymentdescriptor";
export const SPD_QR_JPEG_MIME_TYPE = "image/jpeg";
export const SPD_SHARE_TITLE = "QR platba";
export interface StagedFile extends PickedFile {
  readonly id: string;
  readonly previewUri: string | null;
  readonly blob: Blob | null;
  readonly uri: string | null;
}
export type PickSource = "library" | "camera" | "files";
export type PickResult =
  | { readonly _tag: "Picked"; readonly files: readonly StagedFile[] }
  | { readonly _tag: "CameraDenied" };
export interface PickOptions {
  readonly source: PickSource;
  readonly multiple: boolean;
  readonly accept: "images" | "imagesAndPdf";
}
let picks = 0;
export const nextStagedFileId = (): string => `staged-${Date.now()}-${++picks}`;
export const stageBrowserFile = (file: File): StagedFile => ({
  id: nextStagedFileId(),
  name: file.name,
  type: file.type,
  size: file.size,
  arrayBuffer: () => file.arrayBuffer(),
  previewUri: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
  blob: file,
  uri: null,
});
export const SIGN_OUT_WALLET_WORK_WAIT_MS = 30_000;
export const walletWorkSettlesWithin = (
  lifecycle: Pick<Plat.LifecyclePort, "walletWorkSettled">,
  ms: number,
): Promise<boolean> =>
  Promise.race([
    (lifecycle.walletWorkSettled?.() ?? Promise.resolve()).then(() => true),
    U.sleep(ms).then(() => false),
  ]);
export const makeWalletWork = (
  restart: () => void,
  holdBack: (work: Promise<void>) => void = () => {},
  lockAcrossTabs?: () => Promise<() => void>,
): Required<
  Pick<
    Plat.LifecyclePort,
    | "reload"
    | "deferUpdateWhile"
    | "acquireWalletWorkGuard"
    | "walletWorkSettled"
  >
> => {
  const running = new Set<Promise<void>>();
  let restarting = false;
  const track = (work: Promise<void>) => {
    holdBack(work);
    running.add(work);
    const done = () => void running.delete(work);
    void work.then(done, done);
  };
  const settled = async () => {
    while (running.size > 0) await Promise.allSettled(running);
  };
  const trackWork = () => {
    let rel = () => {};
    track(new Promise<void>((r) => (rel = r)));
    return rel;
  };
  return {
    deferUpdateWhile: track,
    acquireWalletWorkGuard: () => {
      if (restarting) return Promise.reject(new Error("The app is restarting"));
      if (!lockAcrossTabs) return Promise.resolve(trackWork());
      return lockAcrossTabs().then((unlock) => {
        if (restarting) {
          unlock();
          throw new Error("The app is restarting");
        }
        const rel = trackWork();
        return () => {
          rel();
          unlock();
        };
      });
    },
    walletWorkSettled: settled,
    reload: () => {
      if (restarting) return;
      restarting = true;
      void settled().then(restart);
    },
  };
};
export const makeTabLock = (): Plat.LifecyclePort["withTabLockIfFree"] => {
  const held = new Set<string>();
  return async ({ key, fn }) => {
    if (held.has(key)) return undefined;
    held.add(key);
    try {
      return await fn();
    } finally {
      held.delete(key);
    }
  };
};
