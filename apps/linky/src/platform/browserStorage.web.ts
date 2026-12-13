import {
  type KeyValueStoreService,
  LeaseId,
  parseMintUrl,
} from "@linky-fit/linkshu";
import { BankOfferId, decodeNpub, Pubkey } from "@linky-fit/linkstr";
import * as LWal from "@linky-fit/linky-core/lib/wallet";
import * as Plat from "@linky-fit/linky-core/platform";
import * as U from "@linky-fit/linky-core/utils";
import { Effect, Option, Schema } from "effect";
import { buildSpdRecord, makeStaggerStorage, tryOr } from "./platformShared";
export const safeLocalStorageGet = (k: string) =>
  tryOr(() => localStorage.getItem(k), null);
export const safeLocalStorageSet = (k: string, v: string) =>
  tryOr(() => localStorage.setItem(k, v), undefined);
export const tryLocalStorageSet = (k: string, v: string) =>
  tryOr(() => (localStorage.setItem(k, v), true), false);
const tryLocalStorageRemove = (k: string) =>
  tryOr(() => (localStorage.removeItem(k), true), false);
export const safeLocalStorageRemove = (k: string) =>
  tryOr(() => localStorage.removeItem(k), undefined);
export const safeLocalStorageClear = () =>
  tryOr(() => localStorage.clear(), undefined);
const safeSessionStorageGet = (k: string) =>
  tryOr(() => sessionStorage.getItem(k), null);
export const safeSessionStorageSet = (k: string, v: string) =>
  tryOr(() => sessionStorage.setItem(k, v), undefined);
const safeSessionStorageRemove = (k: string) =>
  tryOr(() => sessionStorage.removeItem(k), undefined);
export const safeSessionStorageClear = () =>
  tryOr(() => sessionStorage.clear(), undefined);
const safeLocalStorageKeys = () =>
  tryOr(
    () =>
      Array.from({ length: localStorage.length }, (_, i) =>
        localStorage.key(i),
      ).filter((k): k is string => k !== null),
    [],
  );
const canUseIndexedDb = () =>
  tryOr(() => typeof indexedDB !== "undefined", false);
export const inIdbStore = async <A>(
  dbName: string,
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => () => A,
  opts?: { keyPath?: string; durability?: IDBTransactionDurability },
): Promise<A> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(storeName))
        req.result.createObjectStore(
          storeName,
          opts?.keyPath ? { keyPath: opts.keyPath } : undefined,
        );
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () =>
      reject(req.error ?? new Error(`Failed to open ${dbName}`));
  });
  try {
    const tx = db.transaction(
      storeName,
      mode,
      opts?.durability ? { durability: opts.durability } : undefined,
    );
    const read = run(tx.objectStore(storeName));
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onabort = () => rej(tx.error ?? new Error("IDB aborted"));
      tx.onerror = () => rej(tx.error ?? new Error("IDB failed"));
    });
    return read();
  } finally {
    db.close();
  }
};
const idbReq = <A>(
  db: string,
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<A>,
  opts?: { keyPath?: string },
) =>
  inIdbStore(
    db,
    store,
    mode,
    (s) => {
      const req = fn(s);
      return () => req.result;
    },
    opts,
  );
const LeaseSchema = Schema.NullOr(
  Schema.Struct({ expiresAtMs: Schema.Number, owner: Schema.String }),
);
const readLease = (k: string) =>
  U.readKvJson(localStorageKv, k, LeaseSchema, null);
const withLocalStorageLeaseLock = async <T>({
  key,
  ttlMs = 15_000,
  timeoutMs = 15_000,
  waitMs = 50,
  fn,
}: {
  key: string;
  ttlMs?: number;
  timeoutMs?: number;
  waitMs?: number;
  fn: () => Promise<T>;
}): Promise<T> => {
  const ttl = ttlMs > 0 ? Math.floor(ttlMs) : 15_000;
  const timeout = timeoutMs >= 0 ? Math.floor(timeoutMs) : 15_000;
  const wait = waitMs > 0 ? Math.floor(waitMs) : 50;
  const owner =
    globalThis.crypto?.randomUUID?.().trim() ||
    `${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const t0 = Date.now();
  for (;;) {
    const now = Date.now();
    const cur = readLease(key);
    if (!cur || cur.expiresAtMs <= now || cur.owner === owner) {
      U.writeKvJson(localStorageKv, key, { owner, expiresAtMs: now + ttl });
      if (readLease(key)?.owner === owner) break;
    }
    if (now - t0 >= timeout)
      throw new Error(`Timed out waiting for lock: ${key}`);
    await U.sleep(wait);
  }
  const hb = globalThis.setInterval(
    () => {
      if (readLease(key)?.owner === owner)
        U.writeKvJson(localStorageKv, key, {
          owner,
          expiresAtMs: Date.now() + ttl,
        });
    },
    Math.max(250, Math.floor(ttl / 3)),
  );
  try {
    return await fn();
  } finally {
    globalThis.clearInterval(hb);
    if (readLease(key)?.owner === owner) safeLocalStorageRemove(key);
  }
};
export const canLockAcrossTabs = () =>
  typeof navigator.locks?.query === "function";
export const withTabLock = <T>(k: string, fn: () => Promise<T>) =>
  canLockAcrossTabs() ? navigator.locks.request(k, fn) : fn();
export const withTabLockIfFree = <T>(args: {
  key: string;
  ttlMs: number;
  fn: () => Promise<T>;
}): Promise<T | undefined> =>
  canLockAcrossTabs()
    ? navigator.locks.request(args.key, { ifAvailable: true }, (l) =>
        l === null ? undefined : args.fn(),
      )
    : withLocalStorageLeaseLock({ ...args, timeoutMs: 0 });
const onStorageKeyChangedInAnotherTab = (k: string, cb: () => void) => {
  const fn = (e: StorageEvent) => e.key === k && cb();
  window.addEventListener("storage", fn);
  return () => window.removeEventListener("storage", fn);
};
export const localStorageKv: Plat.KeyValuePort = {
  getItem: safeLocalStorageGet,
  setItem: safeLocalStorageSet,
  removeItem: safeLocalStorageRemove,
  keys: safeLocalStorageKeys,
  trySetItem: tryLocalStorageSet,
  onChangedElsewhere: onStorageKeyChangedInAnotherTab,
};
const isBankOfferId = Schema.is(BankOfferId);
const isPubkey = Schema.is(Pubkey);
const LEGACY_SPD_PREFIX = "linky.bank_payment_offer_spd.v1";
const minKey = (c: string, o: string) =>
  `linky.bank_payment_offer_minimized.v1.${encodeURIComponent(c)}.${encodeURIComponent(o)}`;
const decodeSpd = Schema.decodeUnknownOption(LWal.BankPaymentOfferSpdRecord);
const decodeLegacy = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      createdAtSec: U.PositiveFiniteNumber,
      ownerPubkey: Schema.String,
      sentCandidateKeys: Schema.Array(Schema.String),
      detailsSent: Schema.optional(Schema.Boolean),
      singleTabRiskAccepted: Schema.optional(Schema.Literal(true)),
      spdPayload: U.NonBlankString,
    }),
  ),
);
const inSpdStore = <A>(
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => () => A,
) =>
  inIdbStore("linky.bank_payment_offer_spd", "offers", mode, run, {
    keyPath: "offerId",
    durability: "strict",
  });
const fromLegacyKey = (key: string): LWal.BankPaymentOfferSpdRecord | null => {
  const offerId = decodeURIComponent(key.slice(LEGACY_SPD_PREFIX.length + 1));
  const legacy = Option.getOrNull(decodeLegacy(safeLocalStorageGet(key)));
  if (!legacy || !isBankOfferId(offerId)) return null;
  const { detailsSent, sentCandidateKeys, ...fields } = legacy;
  const [cand] = sentCandidateKeys;
  if (cand === undefined) return { ...fields, offerId };
  const peer = cand.slice(offerId.length + 1);
  return isPubkey(peer)
    ? { ...fields, offerId, pin: { delivered: detailsSent !== false, peer } }
    : null;
};
const readSpdRecords = async (ownerPubkey: string) => {
  const legacy = safeLocalStorageKeys()
    .filter((k) => k.startsWith(`${LEGACY_SPD_PREFIX}.`))
    .map((key) => ({ key, record: fromLegacyKey(key) }));
  const nowSec = U.nowSeconds();
  const records = await inSpdStore("readwrite", (s) => {
    for (const { record } of legacy) if (record) s.put(record);
    const live: LWal.BankPaymentOfferSpdRecord[] = [];
    const req = s.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      const rec = Option.getOrNull(decodeSpd(c.value));
      if (rec && LWal.isLiveSpdRecord(rec, nowSec)) live.push(rec);
      else c.delete();
      c.continue();
    };
    return () => live;
  });
  for (const { key } of legacy) safeLocalStorageRemove(key);
  return records.filter((r) => r.ownerPubkey === ownerPubkey);
};
export const rememberBankPaymentOfferSpdPayload = async (args: {
  offerId: BankOfferId;
  ownerPubkey: string;
  singleTabRiskAccepted?: boolean;
  spdPayload: string;
}): Promise<void> => {
  const rec = buildSpdRecord(args);
  if (rec) await inSpdStore("readwrite", (s) => (s.put(rec), () => undefined));
};
export const readBankPaymentOfferSpdRecord = async (args: {
  offerId: BankOfferId;
  ownerPubkey: string;
}): Promise<LWal.BankPaymentOfferSpdRecord | null> =>
  (await readSpdRecords(args.ownerPubkey)).find(
    (r) => r.offerId === args.offerId,
  ) ?? null;
export const readBankPaymentOfferIdsForSpdPayload = async (args: {
  ownerPubkey: string;
  spdPayload: string;
}): Promise<BankOfferId[]> =>
  (await readSpdRecords(args.ownerPubkey)).flatMap((r) =>
    r.spdPayload === args.spdPayload ? [r.offerId] : [],
  );
export const reserveBankPaymentOfferBankDetails = async (args: {
  offerId: BankOfferId;
  ownerPubkey: string;
  peer: Pubkey;
}): Promise<boolean> => {
  const reserve = () =>
    inSpdStore("readwrite", (s) => {
      let pinned: Pubkey | null = null;
      const req = s.get(args.offerId);
      req.onsuccess = () => {
        const rec = Option.getOrNull(decodeSpd(req.result));
        if (
          !rec ||
          rec.ownerPubkey !== args.ownerPubkey ||
          !LWal.isLiveSpdRecord(rec, U.nowSeconds())
        )
          return;
        if (!rec.pin)
          s.put({ ...rec, pin: { delivered: false, peer: args.peer } });
        pinned = rec.pin?.peer ?? args.peer;
      };
      return () => pinned === args.peer;
    });
  if (canLockAcrossTabs())
    return navigator.locks.request(
      `${LWal.BANK_PAYMENT_OFFER_DETAILS_LOCK_KEY_PREFIX}.recipient.${args.offerId}`,
      reserve,
    );
  return (
    (await readBankPaymentOfferSpdRecord(args))?.singleTabRiskAccepted ===
      true && reserve()
  );
};
export const markBankPaymentOfferBankDetailsDelivered = (args: {
  offerId: BankOfferId;
  peer: Pubkey;
}): Promise<void> =>
  inSpdStore("readwrite", (s) => {
    const req = s.get(args.offerId);
    req.onsuccess = () => {
      const rec = Option.getOrNull(decodeSpd(req.result));
      if (rec?.pin?.peer === args.peer)
        s.put({ ...rec, pin: { delivered: true, peer: args.peer } });
    };
    return () => undefined;
  });
export const forgetBankPaymentOfferSpdPayloads = async (
  offerIds: readonly BankOfferId[],
): Promise<void> => {
  if (offerIds.length > 0)
    await inSpdStore("readwrite", (s) => {
      for (const id of offerIds) s.delete(id);
      return () => undefined;
    });
};
export const webBankPaymentOfferStorage: LWal.BankPaymentOfferStorage = {
  ...makeStaggerStorage(localStorageKv),
  canLockAcrossTabs,
  withLeaseLock: withLocalStorageLeaseLock,
  rememberBankPaymentOfferSpdPayload,
  readBankPaymentOfferSpdRecord,
  readBankPaymentOfferIdsForSpdPayload,
  reserveBankPaymentOfferBankDetails,
  markBankPaymentOfferBankDetailsDelivered,
  forgetBankPaymentOfferSpdPayloads,
  isBankPaymentOfferMinimized: (c, o) =>
    safeSessionStorageGet(minKey(c, o)) === "1",
  setBankPaymentOfferMinimized: (c, o, min) =>
    min
      ? safeSessionStorageSet(minKey(c, o), "1")
      : safeSessionStorageRemove(minKey(c, o)),
};
export const getPrimaryBrowserLanguage = (): string => {
  if (typeof navigator === "undefined") return "";
  for (const l of Array.isArray(navigator.languages)
    ? navigator.languages
    : []) {
    const n = String(l ?? "")
      .trim()
      .toLowerCase();
    if (n) return n;
  }
  return navigator.language.trim().toLowerCase();
};
export const getPageOrBrowserLanguage = (): string => {
  const docLang =
    typeof document !== "undefined"
      ? (document.documentElement?.lang ?? "").trim()
      : "";
  return (
    docLang ||
    (typeof navigator !== "undefined" ? navigator.language.trim() : "")
  );
};
export type DevicePlatform =
  | "android"
  | "iphone"
  | "ipad"
  | "linux"
  | "mac"
  | "windows"
  | "unknown";
export const requiresDeviceMotionPermission = (): boolean =>
  typeof DeviceMotionEvent !== "undefined" &&
  typeof Reflect.get(DeviceMotionEvent, "requestPermission") === "function";
export const browserDevicePlatform = (): DevicePlatform => {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("android")) return "android";
  if (ua.includes("iphone") || ua.includes("ipod")) return "iphone";
  // iPadOS Safari reports a desktop Macintosh user agent; touch support tells it apart.
  if (
    ua.includes("ipad") ||
    (ua.includes("macintosh") && navigator.maxTouchPoints > 1)
  )
    return "ipad";
  if (ua.includes("macintosh") || ua.includes("mac os x")) return "mac";
  if (ua.includes("windows")) return "windows";
  return ua.includes("linux") || ua.includes("x11") ? "linux" : "unknown";
};
const IN_MEM_KEY = "linky.in_memory_session.v1";
export type OpfsProbeIssue = "unavailable" | "stalled";
let inMemory = false;
export const enableInMemoryEvoluStorageForSession = (): void => {
  inMemory = true;
  safeSessionStorageSet(IN_MEM_KEY, "1");
};
export const shouldUseInMemoryEvoluStorage = (): boolean => inMemory;
export const prepareEvoluWebStorage = async ({
  requestInMemoryConsent,
}: {
  requestInMemoryConsent: (issue: OpfsProbeIssue) => Promise<void>;
}): Promise<void> => {
  inMemory = safeSessionStorageGet(IN_MEM_KEY) === "1";
  if (inMemory) return;
  const probe =
    typeof navigator === "undefined"
      ? Promise.resolve(true)
      : navigator.storage?.getDirectory
        ? navigator.storage.getDirectory().then(
            () => true,
            () => false,
          )
        : Promise.resolve(false);
  let t: ReturnType<typeof globalThis.setTimeout> | null = null;
  const issue = await Promise.race([
    probe.then((ok): OpfsProbeIssue | null => (ok ? null : "unavailable")),
    new Promise<OpfsProbeIssue>(
      (r) => (t = globalThis.setTimeout(() => r("stalled"), 3_000)),
    ),
  ]);
  if (t !== null) globalThis.clearTimeout(t);
  if (!issue) return;
  if (
    await Promise.race([
      requestInMemoryConsent(issue).then(() => true),
      new Promise<boolean>((r) => void probe.then((ok) => ok && r(false))),
    ])
  )
    enableInMemoryEvoluStorageForSession();
};
export const hasEvolu7Database = (name: string): Promise<boolean> =>
  navigator.storage
    .getDirectory()
    .then((d) => d.getDirectoryHandle(`.${name}`))
    .then(
      () => true,
      () => false,
    );
const MIG_DONE = "linky.linkshu_storage_migration_v1";
const L_CTR = "linky.cashu.detCounter.v1:";
const L_CUR = "linky.cashu.restoreCursor.v1:";
const L_SEEN = "linky.cashu.seenMints.v1.";
const L_TOP = "linky.local.pendingTopupQuote.v1";
const L_AUTO = "linky.local.pendingAutoswapClaim.v1";
const DEL = [
  "linky.cashu.detCounterLock.v1",
  "linky.topup.claimed.v1",
  "linky.autoswap.claimed.v1",
  "linky.topup.claimLock.v1",
];
const LS = "linky.linkshu.value.linkshu.";
const segs = (k: string, p: string): [string, string, string] | null => {
  const s = k.slice(p.length).split(":");
  return s.length === 3 &&
    s[0] !== undefined &&
    s[1] !== undefined &&
    s[2] !== undefined
    ? [s[0], s[1], s[2]]
    : null;
};
const parseJson = (raw: string | null): unknown =>
  tryOr(() => (raw === null ? undefined : JSON.parse(raw)), undefined);
export const migrateLegacyCashuLocalState = (): void => {
  try {
    if (localStorage.getItem(MIG_DONE) === "1") return;
    const keys = safeLocalStorageKeys();
    const best = new Map<string, { ctr: boolean; val: number; ks: string }>();
    for (const k of keys) {
      const ctr = k.startsWith(L_CTR);
      const s = ctr
        ? segs(k, L_CTR)
        : k.startsWith(L_CUR)
          ? segs(k, L_CUR)
          : null;
      if (!s) continue;
      const scope = `${s[0]}.${s[1]}`;
      const val = Number(localStorage.getItem(k)) || 0;
      const cur = best.get(scope);
      if (!cur || (cur.ctr !== ctr ? ctr : val > cur.val))
        best.set(scope, { ctr, val, ks: decodeURIComponent(s[2]) });
    }
    const writePending = (
      v: unknown,
      suffix: string,
      extra: (m: string) => Record<string, unknown>,
    ) => {
      const mint = parseMintUrl(
        U.asNonEmptyString(U.readField(v, "mintUrl")) ?? "",
      );
      const quoteId = U.asNonEmptyString(U.readField(v, "quote"));
      const invoice = U.asNonEmptyString(U.readField(v, "invoice"));
      const amount = U.readField(v, "amount");
      const ms = U.readField(v, "createdAtMs");
      const createdAt =
        typeof ms === "number" && Number.isFinite(ms)
          ? Math.floor(ms / 1000)
          : 0;
      if (
        !mint ||
        !quoteId ||
        !invoice?.toLowerCase().startsWith("ln") ||
        typeof amount !== "number" ||
        !Number.isInteger(amount) ||
        amount <= 0 ||
        createdAt <= 0
      )
        return;
      const unit = U.asNonEmptyString(U.readField(v, "unit")) ?? "sat";
      const target = `${LS}${suffix}${encodeURIComponent(mint)}.${encodeURIComponent(quoteId)}`;
      if (localStorage.getItem(target) !== null) return;
      const keysetId =
        best.get(`${encodeURIComponent(mint)}.${encodeURIComponent(unit)}`)
          ?.ks ?? "00";
      localStorage.setItem(
        target,
        JSON.stringify({
          quoteId,
          mint,
          unit,
          keysetId,
          amount,
          invoice,
          ...extra(mint),
          createdAt,
          mintCounter: null,
        }),
      );
    };
    const copyScoped = (k: string, from: string, to: string) => {
      const s = segs(k, from);
      const v = s ? localStorage.getItem(k) : null;
      if (s && v !== null) {
        const target = `${LS}${to}${s.join(".")}`;
        if (localStorage.getItem(target) === null)
          localStorage.setItem(target, v);
      }
      localStorage.removeItem(k);
    };
    for (const k of keys) {
      if (k.startsWith(L_CTR)) copyScoped(k, L_CTR, "detCounter.");
      else if (k.startsWith(L_CUR)) copyScoped(k, L_CUR, "restoreCursor.");
      else if (k.startsWith(L_SEEN)) {
        const arr = parseJson(localStorage.getItem(k));
        if (Array.isArray(arr))
          for (const e of arr) {
            const m = typeof e === "string" ? parseMintUrl(e) : null;
            const target = m ? `${LS}seenMints.${encodeURIComponent(m)}` : null;
            if (m && target && localStorage.getItem(target) === null)
              localStorage.setItem(target, m);
          }
      } else if (k.startsWith(L_TOP)) {
        writePending(
          parseJson(localStorage.getItem(k)),
          "pendingTopup.",
          () => ({ expiresAt: null }),
        );
        localStorage.removeItem(k);
      } else if (k.startsWith(L_AUTO)) {
        const arr = parseJson(localStorage.getItem(k));
        if (Array.isArray(arr))
          for (const e of arr)
            writePending(e, "pendingAutoswapClaim.", (m) => ({
              sourceMint: m,
            }));
        localStorage.removeItem(k);
      } else if (DEL.some((p) => k.startsWith(p))) localStorage.removeItem(k);
    }
    localStorage.setItem(MIG_DONE, "1");
  } catch {
    // Retry next launch.
  }
};
export interface LeaseLocks {
  readonly request: (
    name: string,
    options: { readonly ifAvailable: true },
    callback: (lock: Lock | null) => Promise<void> | undefined,
  ) => Promise<void>;
}
const webLockLeases = (locks: LeaseLocks): Plat.Leases => {
  const held = new Map<
    LeaseId,
    { key: string; release: () => void; released: Promise<void> }
  >();
  return {
    tryAcquireLease: (key) =>
      Effect.callback<LeaseId | null>((resume) => {
        const lease = LeaseId.make(crypto.randomUUID());
        const req = locks.request(
          `linky.linkshu.lease.${key}`,
          { ifAvailable: true },
          (lock) =>
            lock === null
              ? (resume(Effect.succeed(null)), undefined)
              : new Promise<void>((release) => {
                  held.set(lease, { key, release, released: req });
                  resume(Effect.succeed(lease));
                }),
        );
        req.then(
          () => held.delete(lease),
          () => (held.delete(lease), resume(Effect.succeed(null))),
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
};
const localStorageSync: Plat.SyncStorage = {
  getItem: (k) => localStorage.getItem(k),
  setItem: (k, v) => localStorage.setItem(k, v),
  removeItem: (k) => localStorage.removeItem(k),
  keys: safeLocalStorageKeys,
};
export const browserLeaseLocks = (): LeaseLocks | null =>
  canLockAcrossTabs() ? navigator.locks : null;
export const makeLocalStorageKeyValueStore = (
  locks: LeaseLocks | null,
  acquireGuard: Plat.AcquireWalletWorkGuard,
): KeyValueStoreService =>
  Plat.makeStorageKeyValueStore({
    storage: localStorageSync,
    leases: locks ? webLockLeases(locks) : Plat.storageLeases(localStorageSync),
    acquireGuard,
  });
const CONTACTS_DB = "linky-push-contact-names-v1";
const CONTACTS_STORE = "contacts";
const Stored = Schema.Struct({
  name: Schema.String,
  nameSetByUser: Schema.optional(Schema.Boolean),
  npub: Schema.String,
  pubkey: Schema.String,
  updatedAt: Schema.Number,
});
const isStored = Schema.is(Stored);
export const storePushContactNamesOf = async (
  contacts: ReadonlyArray<{
    readonly name?: string | null | undefined;
    readonly npub?: string | null | undefined;
    readonly nameSetByUser?: boolean | null | undefined;
  }>,
): Promise<void> => {
  if (!canUseIndexedDb()) return;
  const seen = new Set<string>();
  const updatedAt = Date.now();
  const records: Array<typeof Stored.Type> = [];
  for (const c of contacts) {
    const npub = U.normalizeNpubIdentifier(c.npub ?? "");
    const name = U.getContactName({
      name: (c.name ?? "").trim(),
      npub: npub ?? "",
    });
    const pubkey = npub ? decodeNpub(npub) : null;
    if (!pubkey || !npub || !name || seen.has(pubkey)) continue;
    seen.add(pubkey);
    records.push({
      name,
      npub,
      pubkey,
      updatedAt,
      nameSetByUser: c.nameSetByUser === true,
    });
  }
  await inIdbStore(
    CONTACTS_DB,
    CONTACTS_STORE,
    "readwrite",
    (s) => {
      s.clear();
      for (const r of records) s.put(r);
      return () => undefined;
    },
    { keyPath: "pubkey" },
  );
};
export const getStoredPushContactName = async (
  pubkey: string,
): Promise<string | null> => {
  const norm = U.asNonEmptyString(pubkey);
  if (!norm || !canUseIndexedDb()) return null;
  const val: unknown = await idbReq(
    CONTACTS_DB,
    CONTACTS_STORE,
    "readonly",
    (s) => s.getAll(),
    { keyPath: "pubkey" },
  );
  const records = Schema.is(Schema.Array(Schema.Unknown))(val)
    ? val.filter(isStored)
    : [];
  const contact = records.find((r) => r.pubkey === norm);
  return contact
    ? U.createContactNameFormatter(records)(contact) || null
    : null;
};
const PUSH_SECRETS_DB = "linky-push-secrets-v1";
const PUSH_NSEC_KEY = "nostr_nsec";
export const setStoredPushNsec = async (nsec: string): Promise<void> => {
  const normalized = U.asNonEmptyString(nsec);
  if (normalized && canUseIndexedDb())
    await idbReq(PUSH_SECRETS_DB, "kv", "readwrite", (s) =>
      s.put(normalized, PUSH_NSEC_KEY),
    );
};
export const getStoredPushNsec = async (): Promise<string | null> => {
  if (!canUseIndexedDb()) return null;
  const val: unknown = await idbReq(PUSH_SECRETS_DB, "kv", "readonly", (s) =>
    s.get(PUSH_NSEC_KEY),
  );
  return typeof val === "string" ? U.asNonEmptyString(val) : null;
};
export const clearStoredPushNsec = async (): Promise<void> => {
  if (canUseIndexedDb())
    await idbReq(PUSH_SECRETS_DB, "kv", "readwrite", (s) =>
      s.delete(PUSH_NSEC_KEY),
    );
};
const REMINDERS_DB = "linky.recurringReminderNotes";
const isNotes = Schema.is(Schema.Array(Schema.NullOr(Schema.String)));
export type RecurringReminderNotes = ReadonlyMap<
  number,
  ReadonlyArray<string | null>
>;
export const storeRecurringReminderNotes = (
  notes: RecurringReminderNotes,
): Promise<void> =>
  inIdbStore(REMINDERS_DB, "notes", "readwrite", (s) => {
    s.clear();
    for (const [at, list] of notes) s.put(list, at);
    return () => undefined;
  });
export const readRecurringReminderNotes = async (
  notifyAtSec: number,
): Promise<ReadonlyArray<string | null> | null> => {
  const val: unknown = await idbReq(REMINDERS_DB, "notes", "readonly", (s) =>
    s.get(notifyAtSec),
  );
  return isNotes(val) ? val : null;
};
export const readBrowserSecretOrFailure = (key: string): Plat.SecretRead => {
  try {
    const secret = U.asNonEmptyString(localStorage.getItem(key));
    return secret === null
      ? { _tag: "Missing" }
      : { _tag: "Found", value: secret };
  } catch (error) {
    return {
      _tag: "Unavailable",
      cause: U.getUnknownErrorMessage(error, "localStorage read failed"),
    };
  }
};
export const strictBrowserSecretStore: Plat.SecretStore = {
  read: (key) => {
    const read = readBrowserSecretOrFailure(key);
    return read._tag === "Unavailable"
      ? Promise.reject(new Error(read.cause))
      : Promise.resolve(read._tag === "Found" ? read.value : null);
  },
  writeSet: async (entries) => {
    const refused = Object.entries(entries)
      .filter(([k, v]) => {
        const n = U.asNonEmptyString(v);
        return n === null
          ? !tryLocalStorageRemove(k)
          : !tryLocalStorageSet(k, n);
      })
      .map(([k]) => k);
    if (refused.length > 0) throw new Plat.SecretsNotSaved(refused);
  },
  remove: async (key) => {
    if (!tryLocalStorageRemove(key))
      throw new Error(`The browser's storage did not remove ${key}`);
  },
};
