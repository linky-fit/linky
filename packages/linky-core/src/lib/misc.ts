import {
  looksLikeSlip39Share,
  signLnurlAuthChallenge,
} from "@linky-fit/identity";
import type { LinkauthAssertion, LinkauthTemplate } from "@linky-fit/linkauth";
import * as LA from "@linky-fit/linkauth/signer";
import * as lnurl from "@linky-fit/linkshu";
import * as LSTR from "@linky-fit/linkstr";
import type { LinkstrConfig } from "@linky-fit/linkstr-react";
import * as Lsync from "@linky-fit/linksync";
import * as EV from "@linky-fit/linksync/evolu";
import { isBankPaymentPayload } from "@linky-fit/proxy-payment";
import { hexToBytes } from "@noble/hashes/utils.js";
import { Data, Effect as E, Layer, Schema as S } from "effect";
import { finalizeEvent } from "nostr-tools/pure";
import type { Lang } from "../i18n/index";
import { reportAppLog } from "../inspector";
import * as Plat from "../platform";
import type { ScanDestination } from "../react/wallet";
import * as U from "../utils";
import { NOTIFICATION_OPEN_HASH_PARAM } from "./chat";
import { deriveDefaultProfile } from "./contacts";
import { ContactId } from "./migrations";
import { extractCashuTokenFromText, lnurlProxyFallback } from "./wallet";
type KV = Plat.KeyValuePort;
type Arr<T> = readonly T[];
export const draftNewAccount = async (lang: Lang) => {
  const slip39Seed = await U.createSlip39Seed();
  const d = slip39Seed ? await U.deriveNostrKeysFromSlip39(slip39Seed) : null;
  const nsec = d?.nsec.trim();
  return slip39Seed && d && nsec
    ? { slip39Seed, nsec, npub: d.npub, ...deriveDefaultProfile(d.npub, lang) }
    : null;
};
export type NewAccountDraft = NonNullable<
  Awaited<ReturnType<typeof draftNewAccount>>
>;
export const identitySecretsFromSlip39 = async (
  nsec: string,
  slip39Seed: string,
  identitySource: Plat.IdentitySecretsWrite["identitySource"] = "derived",
  switchedAtSec: number | null = null,
): Promise<Plat.IdentitySecretsWrite | null> => {
  const seed = slip39Seed.trim();
  const key = nsec.trim();
  if (!seed || !key) return null;
  const appMnemonic = await U.deriveEvoluOwnerMnemonicFromSlip39(
    seed,
    "meta",
    0,
  );
  if (!appMnemonic || !Lsync.appOwnerFromMnemonic(appMnemonic)) return null;
  const cashuMnemonic = await U.deriveCashuBip85MnemonicFromSlip39(seed);
  return cashuMnemonic
    ? {
        appMnemonic,
        cashuMnemonic,
        identitySource,
        nsec: key,
        slip39Seed: seed,
        switchedAtSec,
      }
    : null;
};
export const parseRestoreInput = async (raw: string) => {
  const seed = U.normalizeSlip39Input(raw);
  if (!seed) return { _tag: "Empty" as const };
  if (!looksLikeSlip39Share(seed)) return { _tag: "Invalid" as const };
  const d = await U.deriveNostrKeysFromSlip39(seed);
  const secrets = d ? await identitySecretsFromSlip39(d.nsec, seed) : null;
  return secrets
    ? { _tag: "Valid" as const, secrets }
    : { _tag: "Invalid" as const };
};
export const newAccountProfile = (p: {
  readonly name: string;
  readonly lnAddress: string;
  readonly picture: string;
}) => {
  const n = p.name.trim();
  const ln = p.lnAddress.trim();
  const pic = p.picture.trim();
  return new LSTR.ProfileMetadata({
    ...(n ? { name: n, displayName: n } : {}),
    ...(ln ? { lud16: ln } : {}),
    ...(pic ? { picture: pic } : {}),
  });
};
export const adoptAccount = async (
  ports: Pick<Plat.PlatformPorts, "secrets" | "kv">,
  secrets: Plat.IdentitySecretsWrite,
  opts: { readonly restored: boolean },
) => {
  const held = await Plat.heldIdentity(ports);
  if (held === "held") return { _tag: "AlreadySignedIn" as const };
  if (held === "unknown") return { _tag: "SecretsUnavailable" as const };
  if (opts.restored) {
    EV.markAwaitingFirstHydration(ports.kv, secrets.appMnemonic);
    const owner = Lsync.appOwnerFromMnemonic(secrets.appMnemonic);
    if (!owner || !EV.isAwaitingFirstHydration(ports.kv, owner.id))
      throw new Error("The device's storage did not save the restore marker");
  }
  await ports.secrets.adoptIdentity(secrets);
  return { _tag: "Adopted" as const };
};
/// <reference path="./bcUr.d.ts" />
export const isAnimatedQrFrame = (v: string) =>
  /^ur:bytes\/[0-9]+-[0-9]+\//i.test(v.trim());
type QrProg =
  | { status: "collecting"; received: number; expected: number | null }
  | { status: "done"; payload: string }
  | { status: "rejected"; reason: string };
type QrReader = { receive: (frame: string) => QrProg };
export const createAnimatedQrReader = async (): Promise<QrReader> => {
  const { URDecoder } = await import("@gandlaf21/bc-ur/dist/lib/es6/index.js");
  let dec = new URDecoder();
  const reset = (reason: string): QrProg => {
    dec = new URDecoder();
    return { status: "rejected", reason };
  };
  return {
    receive: (frame) => {
      try {
        if (!dec.receivePart(frame.trim().toLowerCase()))
          return { status: "rejected", reason: "part refused" };
      } catch (e) {
        return {
          status: "rejected",
          reason: e instanceof Error ? e.message : "part threw",
        };
      }
      if (dec.isError()) return reset("decode failed");
      if (!dec.isComplete()) {
        const exp = dec.expectedPartCount();
        return {
          status: "collecting",
          received: dec.receivedPartIndexes().length,
          expected: exp > 0 ? exp : null,
        };
      }
      try {
        return {
          status: "done",
          payload: new TextDecoder().decode(dec.resultUR().decodeCBOR()),
        };
      } catch {
        return reset("not a byte string");
      }
    },
  };
};
type Locale = "en-US" | "cs-CZ";
type Release = {
  readonly version: string | null;
  readonly date: string | null;
  readonly notes: Readonly<Partial<Record<Locale, Arr<string>>>>;
};
export const parseChangelog = (md: string): Release[] => {
  const out: Release[] = [];
  let notes: Partial<Record<Locale, string[]>> | null = null;
  let items: string[] | null = null;
  for (const line of md.split("\n")) {
    const rel = /^## \[([^\]]+)\](?:\s*-\s*(\d{4}-\d{2}-\d{2}))?/.exec(line);
    if (rel) {
      notes = {};
      items = null;
      const v = rel[1] ?? "";
      out.push({
        version: v === "Unreleased" ? null : v,
        date: rel[2] ?? null,
        notes,
      });
      continue;
    }
    const loc = /^### (\S+)\s*$/.exec(line)?.[1];
    if (loc !== undefined && notes) {
      items = loc === "en-US" || loc === "cs-CZ" ? (notes[loc] = []) : null;
      continue;
    }
    if (!items) continue;
    if (line.startsWith("- ")) items.push(line.slice(2).trim());
    else if (/^\s+\S/.test(line) && items.length)
      items[items.length - 1] = `${items[items.length - 1]} ${line.trim()}`;
  }
  return out;
};
export const changelogNotesFor = (r: Release, lang: Lang): Arr<string> =>
  (lang === "cs" || lang === "sk" ? r.notes["cs-CZ"] : undefined) ??
  r.notes["en-US"] ??
  [];
export const resolveDisplayCurrencies = (
  synced: Arr<string> | null,
  dev: U.DisplayCurrency[],
) =>
  synced === null
    ? dev
    : U.normalizeAllowedDisplayCurrencies(synced, dev[0] ?? "sat");
export const toggleDisplayCurrency = (
  cur: U.DisplayCurrency[],
  c: U.DisplayCurrency,
) =>
  !cur.includes(c)
    ? U.normalizeAllowedDisplayCurrencies(cur.concat(c), c)
    : cur.length <= 1
      ? cur
      : cur.filter((x) => x !== c);
export type SiteLoginRequest =
  | { channel: "relay"; request: LSTR.NostrConnectRequest }
  | { channel: "linkauth"; login: LA.LinkauthLogin };
export type SiteLoginRefusal =
  | Exclude<
      Extract<LA.ResolveLinkauthResult, { ok: false }>["reason"],
      "not-a-linkauth-link"
    >
  | "linkauth-available";
export type PendingSiteLogin =
  | SiteLoginRequest
  | { channel: "checking"; origin: string }
  | { channel: "refused"; origin: string | null; reason: SiteLoginRefusal };
export const describeSiteLogin = (l: SiteLoginRequest) =>
  l.channel === "linkauth"
    ? {
        audience: l.login.audience,
        name: l.login.domain.name,
        image: l.login.domain.icon,
        verified: true,
        linksDevice: false,
        fromOtherScreen: l.login.delivery.kind === "nostr",
      }
    : {
        audience: LSTR.linkauthAudience(l.request),
        name: l.request.name?.trim() || null,
        image: l.request.image,
        verified: false,
        linksDevice: LSTR.requestsDeviceAuthorization(l.request),
        fromOtherScreen: true,
      };
const readNostrConnectHash = (hash: string) => {
  const v = hash.replace(/^#/, "").trim();
  if (/^nostrconnect:/i.test(v)) return v;
  if (!/^nostrconnect%3a/i.test(v)) return null;
  const d = U.safeDecodeURIComponent(v);
  return /^nostrconnect:/i.test(d) ? d : null;
};
export type InboundLink =
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "SharedProfile"; readonly npub: string }
  | { readonly _tag: "Destination"; readonly destination: ScanDestination }
  | { readonly _tag: "Route"; readonly route: string }
  | { readonly _tag: "NotificationOpen"; readonly detail: unknown };
const dec = (v: string) => {
  try {
    return decodeURIComponent(v).trim() || null;
  } catch {
    return null;
  }
};
const seg = (h: string, p: string) =>
  h.startsWith(p) ? dec(h.slice(p.length)) : null;
const pos = (t: string | null) => {
  const n = Number(t ?? "");
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const dest = (raw: string): ScanDestination | null => {
  if (raw.startsWith("#wallet/onchain/send?")) {
    const q = new URLSearchParams(raw.slice(21));
    const amount = pos(q.get("amount"));
    return {
      route: "onchainSend",
      payoutAddress: q.get("address")?.trim() ?? "",
      ...(amount === null ? {} : { amount }),
    };
  }
  if (raw.startsWith("#wallet/recurring/new?")) {
    const q = new URLSearchParams(raw.slice(22));
    const cid = q.get("contact")?.trim();
    if (ContactId.is(cid))
      return {
        route: "recurringPaymentNew",
        contactId: cid,
        amountSat: pos(q.get("amount")),
      };
  }
  const h = raw.split("?")[0] ?? raw;
  const inv = seg(h, "#payinvoice/");
  if (inv) return { route: "lnInvoicePay", invoice: inv };
  const ln = seg(h, "#payln/");
  if (ln) return { route: "lnAddressPay", lnAddress: ln };
  const bp = "#wallet/bank-payment/";
  if (h.startsWith(bp) && h !== `${bp}new`) {
    const p = h.slice(bp.length);
    const spd = dec(p.endsWith("/edit") ? p.slice(0, -5) : p);
    if (spd) return { route: "bankPayment", spdPayload: spd };
  }
  return null;
};
export const readInboundFragment = (hash: string): InboundLink | null => {
  if (!hash.startsWith("#")) return null;
  const qi = hash.indexOf("?");
  const notif =
    qi < 0
      ? null
      : new URLSearchParams(hash.slice(qi + 1)).get(
          NOTIFICATION_OPEN_HASH_PARAM,
        );
  if (notif) return { _tag: "NotificationOpen", detail: notif };
  const login =
    readNostrConnectHash(hash) ??
    (/^#linkauth\?/.test(hash) ? hash.slice(1) : null);
  if (login) return { _tag: "Text", text: login };
  const npub = /^#add\/(npub1[a-z0-9]+)$/i.exec(hash)?.[1]?.toLowerCase();
  if (npub && LSTR.decodeNpub(npub)) return { _tag: "SharedProfile", npub };
  const tok = extractCashuTokenFromText(hash);
  if (tok) return { _tag: "Text", text: `cashu:${tok}` };
  const d = dest(hash);
  return d
    ? { _tag: "Destination", destination: d }
    : { _tag: "Route", route: hash.slice(1).split("?")[0] ?? "" };
};
export const readInboundUrl = (url: string): InboundLink | null => {
  const t = url.trim();
  if (/^linky:\/*/i.test(t)) {
    const r = t.replace(/^linky:\/*/i, "");
    return readInboundFragment(r.startsWith("#") ? r : `#${r}`);
  }
  const scan = U.parseNativeDeepLinkUrl(t);
  return scan ? { _tag: "Text", text: scan.text } : null;
};
export interface LinkPreview {
  description: string | null;
  faviconUrl: string | null;
  imageUrl: string | null;
  siteName: string;
  title: string;
  url: string;
}
const cache = new Map<string, { at: number; preview: LinkPreview | null }>();
const pending = new Map<string, Promise<LinkPreview | null>>();
const parsePreview = (v: unknown): LinkPreview | null => {
  if (!U.isRecord(v)) return null;
  const title = U.asNonEmptyString(v.title);
  const siteName = U.asNonEmptyString(v.siteName);
  const url = U.asNonEmptyString(v.url);
  return title && siteName && url
    ? {
        description: U.asNonEmptyString(v.description),
        faviconUrl: U.asNonEmptyString(v.faviconUrl),
        imageUrl: U.asNonEmptyString(v.imageUrl),
        siteName,
        title,
        url,
      }
    : null;
};
export const getCachedPreview = (url: string) => {
  const e = cache.get(url);
  if (!e) return undefined;
  if (e.preview === null && Date.now() - e.at >= 60_000) {
    cache.delete(url);
    return undefined;
  }
  cache.delete(url);
  cache.set(url, e);
  return e.preview;
};
export const loadLinkPreview = (
  url: string,
  origin: string,
): Promise<LinkPreview | null> => {
  const hit = getCachedPreview(url);
  if (hit !== undefined) return Promise.resolve(hit);
  const ex = pending.get(url);
  if (ex) return ex;
  const req = fetch(
    `${origin}/api/link-preview?url=${encodeURIComponent(url)}`,
    {
      headers: { Accept: "application/json" },
    },
  )
    .then(async (r) => (r.ok ? parsePreview(await r.json()) : null))
    .catch(() => null)
    .then((preview) => {
      cache.delete(url);
      cache.set(url, { at: Date.now(), preview });
      if (cache.size > 200) cache.delete(cache.keys().next().value!);
      pending.delete(url);
      return preview;
    });
  pending.set(url, req);
  return req;
};
export const OUTBOX_STORAGE_KEY = "linky.outbox";
export const HANDLED_WRAPS_FLUSH_DELAY_MS = 1_000;
export const localInboxCursorKey = (pk: LSTR.Pubkey) =>
  `linky.inbox_cursor.${pk}`;
export const handledWrapsKeyPrefix = (pk: LSTR.Pubkey) =>
  `linky.inbox_handled_wraps.${pk}.`;
const DAY = 86_400;
const isWrap = S.is(LSTR.WrapId);
const inboxLog = (
  tag: string,
  summary: string,
  pubkey: LSTR.Pubkey,
  payload: unknown,
) => reportAppLog({ tag, summary, links: { pubkey }, payload });
export const kvHandledWrapStore = (kv: KV, pk: LSTR.Pubkey) =>
  Layer.sync(LSTR.HandledWrapStore, (): LSTR.HandledWrapStoreService => {
    const pfx = handledWrapsKeyPrefix(pk);
    const kof = (d: number) => `${pfx}${d}`;
    const read = (d: number) =>
      (kv.getItem(kof(d)) ?? "").split(" ").filter(isWrap);
    const buckets = new Map<number, Set<LSTR.WrapId>>();
    const dayBy = new Map<LSTR.WrapId, number>();
    const put = (id: LSTR.WrapId, d: number) => {
      buckets.set(d, (buckets.get(d) ?? new Set<LSTR.WrapId>()).add(id));
      dayBy.set(id, d);
    };
    for (const k of kv.keys()) {
      if (!k.startsWith(pfx)) continue;
      const d = Number(k.slice(pfx.length));
      if (Number.isInteger(d)) for (const id of read(d)) put(id, d);
    }
    const dirty = new Set<number>();
    let sched = false;
    const flush = () => {
      sched = false;
      for (const d of dirty) {
        const b = buckets.get(d);
        if (!b) continue;
        const m = new Set([...read(d), ...b]);
        if (!kv.trySetItem(kof(d), [...m].join(" ")))
          inboxLog(
            "inbox.handledWrapsWriteFailed",
            "Storing handled gift wraps failed; they will be unwrapped again",
            pk,
            { day: d, wraps: m.size },
          );
      }
      dirty.clear();
    };
    return {
      has: (id) => E.sync(() => dayBy.has(id)),
      record: (id, at: LSTR.UnixSeconds) =>
        E.sync(() => {
          const d = Math.floor(at / DAY);
          put(id, d);
          dirty.add(d);
          if (!sched) {
            sched = true;
            void U.sleep(HANDLED_WRAPS_FLUSH_DELAY_MS).then(flush);
          }
        }),
      forgetBefore: (since) =>
        E.sync(() => {
          for (const [d, b] of buckets) {
            if ((d + 1) * DAY > since) continue;
            for (const id of b) dayBy.delete(id);
            buckets.delete(d);
            dirty.delete(d);
            kv.removeItem(kof(d));
          }
        }),
    };
  });
export const syncedInboxCursorStore = (p: {
  readonly pubkey: LSTR.Pubkey;
  readonly storage: LSTR.StringStorage;
  readonly cursors: Lsync.InboxCursorsRepository;
}) =>
  Layer.effect(
    LSTR.InboxCursorStore,
    E.gen(function* () {
      const local = yield* LSTR.InboxCursorStore;
      const write = (c: LSTR.UnixSeconds) =>
        E.gen(function* () {
          const synced = yield* p.cursors.get(p.pubkey);
          if (synced !== null && c < synced + 43_200) return;
          yield* p.cursors.set(p.pubkey, c);
          inboxLog(
            "inbox.syncedCursorWritten",
            `Synced the inbox cursor ${c} (was ${synced ?? "none"})`,
            p.pubkey,
            { cursor: c, previous: synced },
          );
        }).pipe(
          E.catch((e) =>
            E.sync(() =>
              inboxLog(
                "inbox.syncedCursorWriteFailed",
                "Writing the synced inbox cursor failed",
                p.pubkey,
                { cursor: c, error: U.getUnknownErrorMessage(e, "") },
              ),
            ),
          ),
        );
      return {
        load: E.gen(function* () {
          const lc = yield* local.load;
          const sc = yield* p.cursors.get(p.pubkey);
          const start = lc === null || (sc !== null && sc > lc) ? sc : lc;
          const src =
            start === null
              ? "fallback window"
              : start === lc
                ? "local cursor"
                : "synced cursor";
          inboxLog(
            "inbox.cursorLoaded",
            `Inbox starts from the ${src}`,
            p.pubkey,
            {
              local: lc,
              synced: sc,
              start,
            },
          );
          return start;
        }),
        save: (c) => E.andThen(local.save(c), write(c)),
      };
    }),
  ).pipe(
    Layer.provide(
      LSTR.InboxCursorStore.fromStringStorage(
        p.storage,
        localInboxCursorKey(p.pubkey),
      ),
    ),
  );
export const buildLinkstrConfig = (p: {
  readonly nsec: string | null;
  readonly fetchRelays: Arr<string>;
  readonly inboxCursors: Lsync.InboxCursorsRepository | null;
  readonly storage: LSTR.StringStorage;
  readonly nostrRelays: U.NostrRelayConfig;
  readonly inspector: boolean;
  readonly handledWraps?: KV;
}): LinkstrConfig | null => {
  const id = p.nsec ? LSTR.identityFromNsec(p.nsec.trim()) : null;
  if (!id) return null;
  const relays = p.fetchRelays.filter(
    U.makeNostrRelays(p.nostrRelays).isRelayUrl,
  );
  return {
    secretKey: id.secretKey,
    allowInsecureLocalhost: p.nostrRelays.allowInsecureLocalhostRelays,
    readRelays: relays,
    writeRelays: relays,
    outboxStore: LSTR.OutboxStore.fromStringStorage(
      p.storage,
      OUTBOX_STORAGE_KEY,
    ),
    inboxCursorStore:
      p.inboxCursors === null
        ? LSTR.InboxCursorStore.fromStringStorage(
            p.storage,
            localInboxCursorKey(id.pubkey),
          )
        : syncedInboxCursorStore({
            pubkey: id.pubkey,
            storage: p.storage,
            cursors: p.inboxCursors,
          }),
    inspector: p.inspector,
    ...(p.handledWraps
      ? { handledWrapStore: kvHandledWrapStore(p.handledWraps, id.pubkey) }
      : {}),
  };
};
export {
  parseLnurlAuthTarget,
  type LnurlAuthAction,
  type LnurlAuthPreview,
} from "@linky-fit/linkshu";
export const submitLnurlAuth = async ({
  nsec,
  preview,
  proxyOrigin,
}: {
  nsec: string;
  preview: lnurl.LnurlAuthPreview;
  proxyOrigin: () => string | null;
}) => {
  const id = LSTR.identityFromNsec(nsec);
  if (!id) throw new Error("LNURL-auth needs an unlocked identity");
  await lnurl.submitLnurlAuth(
    {
      preview,
      sign: ({ challengeHex, domain }) =>
        signLnurlAuthChallenge({
          challenge: hexToBytes(challengeHex),
          domain,
          nostrSecretKey: id.secretKey,
        }),
    },
    (url) => lnurlProxyFallback(proxyOrigin())(url),
  );
};
export type PaidOverlayPhase = "sending" | "done";
export interface PaidOverlayContact {
  name: string | null;
  npub: string | null;
}
export interface PaidOverlayDetails {
  direction: "in" | "out";
  amountSat?: number | null;
  contact?: PaidOverlayContact | null;
}
export const paidOverlayContact = (
  c: { name?: unknown; npub?: unknown } | null | undefined,
): PaidOverlayContact | null => {
  if (!c) return null;
  const name = String(c.name ?? "").trim() || null;
  const npub = String(c.npub ?? "").trim() || null;
  return name === null && npub === null ? null : { name, npub };
};
type Outcome =
  | { readonly _tag: "Ignored" }
  | {
      readonly _tag: "Collecting";
      readonly received: number;
      readonly expected: number | null;
    }
  | { readonly _tag: "Rejected"; readonly reason: string }
  | { readonly _tag: "Payload"; readonly payload: string };
export interface ScanSession {
  readonly receive: (v: string) => Promise<Outcome>;
  readonly close: () => void;
}
const IGNORED: Outcome = { _tag: "Ignored" };
export const createScanSession = (): ScanSession => {
  let done = false;
  let reader: Promise<QrReader> | null = null;
  return {
    receive: async (raw) => {
      const v = raw.trim();
      if (done || !v) return IGNORED;
      if (!isAnimatedQrFrame(v)) {
        done = true;
        return { _tag: "Payload", payload: v };
      }
      const p = (await (reader ??= createAnimatedQrReader())).receive(v);
      if (done) return IGNORED;
      if (p.status === "collecting")
        return {
          _tag: "Collecting",
          received: p.received,
          expected: p.expected,
        };
      if (p.status === "rejected")
        return { _tag: "Rejected", reason: p.reason };
      done = true;
      return { _tag: "Payload", payload: p.payload };
    },
    close: () => {
      done = true;
    },
  };
};
export const scannedTextKind = (rawText: string) => {
  const raw = rawText.trim();
  const text = (U.parseNativeDeepLinkUrl(raw)?.text ?? raw).trim();
  if (LSTR.parseNostrConnectUri(text)) return "nostrConnectLogin" as const;
  if (LA.isLinkauthLink(text)) return "linkauthLogin" as const;
  if (/^bitcoin:/i.test(text)) return "bitcoinUri" as const;
  if (isBankPaymentPayload(text)) return "bankPayment" as const;
  const bare = text.replace(/^(nostr|lightning|cashu):(\/\/)?/i, "").trim();
  if (/^creq/i.test(bare)) return "paymentRequest" as const;
  if (extractCashuTokenFromText(text)) return "token" as const;
  if (LSTR.decodeNpub(bare)) return "npub" as const;
  if (lnurl.isLightningAddress(bare)) return "lightningAddress" as const;
  if (/^lnurl/i.test(bare)) return "lnurl" as const;
  return /^(lnbc|lntb|lnbcrt)/i.test(bare)
    ? ("invoice" as const)
    : ("unsupported" as const);
};
export const inboundLinkKind = (l: InboundLink) =>
  l._tag === "Text"
    ? scannedTextKind(l.text)
    : l._tag === "SharedProfile"
      ? "sharedProfile"
      : l._tag === "Destination"
        ? l.destination.route
        : l._tag === "Route"
          ? "route"
          : "notification";
export const signSiteLogin = (
  tpl: LinkauthTemplate,
  sk: LSTR.NostrSecretKey,
): LinkauthAssertion =>
  finalizeEvent({ ...tpl, created_at: U.nowSeconds() }, sk);
export const signSiteLoginAsIdentity = (tpl: LinkauthTemplate) =>
  E.map(LSTR.LinkstrIdentity, ({ secretKey }) => signSiteLogin(tpl, secretKey));
export class SiteLoginNotDelivered extends Data.TaggedError(
  "SiteLoginNotDelivered",
)<{ results: Arr<LSTR.RelayPublishResult> }> {}
export const deliverSiteLogin = (p: {
  assertion: LinkauthAssertion;
  pubkey: string;
  relays: Arr<string>;
  isRelayUrl: (url: string) => url is LSTR.RelayUrl;
}) =>
  E.gen(function* () {
    const tr = yield* LSTR.NostrTransport;
    const wrap = yield* S.decodeUnknownEffect(LSTR.SignedPlainEvent)(
      LA.wrapAssertion(p.assertion, p.pubkey),
    );
    const results = yield* tr.publish(p.relays.filter(p.isRelayUrl), wrap);
    if (!results.some((r) => r.accepted))
      return yield* new SiteLoginNotDelivered({ results });
    return { wrapId: wrap.id, results };
  });
export type WriteOutcome =
  | { ok: true; forNow?: true }
  | { ok: false; error: string };
export const NO_WRITE: Promise<WriteOutcome> = Promise.resolve({ ok: true });
export const FOR_NOW: Promise<WriteOutcome> = Promise.resolve({
  ok: true,
  forNow: true,
});
const failed = (e: unknown): WriteOutcome => ({
  ok: false,
  error: U.getUnknownErrorMessage(e, "write failed"),
});
export const runWrite = (w: E.Effect<void, unknown>): Promise<WriteOutcome> =>
  E.runPromise(
    E.match(w, {
      onSuccess: (): WriteOutcome => ({ ok: true }),
      onFailure: failed,
    }),
  ).catch(failed);
export const allWrites = (
  ws: Arr<Promise<WriteOutcome>>,
): Promise<WriteOutcome> =>
  Promise.all(ws).then(
    (os) =>
      os.find((o) => !o.ok) ?? os.find((o) => o.ok && o.forNow) ?? { ok: true },
  );
export interface SyncedNostrIdentity {
  nsec: string;
  npub: string | null;
  source: "custom" | "derived";
  switchedAtSec: number | null;
}
export const toSyncedNostrIdentity = (
  r: Lsync.NostrIdentityRecord,
): SyncedNostrIdentity | null => {
  const nsec = U.trimString(r.nsec);
  if (!nsec) return null;
  return {
    nsec,
    npub: U.asNonEmptyString(r.npub),
    // Pre-source custom rows lack `source`, so missing means custom.
    source: U.trimString(r.source) === "derived" ? "derived" : "custom",
    switchedAtSec:
      r.switchedAtSec !== null && r.switchedAtSec > 0
        ? Math.trunc(r.switchedAtSec)
        : null,
  };
};
export const syncedNostrIdentityMatchesLocal = (
  s: SyncedNostrIdentity,
  l: {
    readonly nsec: string;
    readonly source: "custom" | "derived";
    readonly switchedAtSec: number | null;
  },
) =>
  l.nsec.trim() === s.nsec &&
  l.source === s.source &&
  (l.switchedAtSec === s.switchedAtSec ||
    (!l.switchedAtSec && !s.switchedAtSec));
export const STANDARD_GRAVITY = 9.81;
export const gravityYToElevationDeg = (gY: number) =>
  (Math.asin(Math.min(1, Math.max(-1, gY / STANDARD_GRAVITY))) * 180) / Math.PI;
// Hysteresis: enter at -35 deg so jostles don't trigger, exit at -15 deg so upright always resets.
export const nextTopDownState = (was: boolean, deg: number) =>
  deg <= (was ? -15 : -35);
export type SubscribeGravityY = (
  listener: (gravityY: number) => void,
) => () => void;
