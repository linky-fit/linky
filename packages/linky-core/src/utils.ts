import * as Ident from "@linky-fit/identity";
import * as Lsh from "@linky-fit/linkshu";
import { decodePaymentRequestPayload } from "@linky-fit/linkshu/payment-request";
import * as Lstr from "@linky-fit/linkstr";
import type { TransactionId } from "@linky-fit/linksync";
import type { KeyValueStorage as KV } from "@linky-fit/linksync/evolu";
import {
  onchainTransferChannel,
  type OnchainTransferUpdate,
} from "@linky-fit/onchain-transfer";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import {
  Effect as E,
  Layer,
  Option as O,
  Schema as S,
  SchemaIssue,
} from "effect";
import type * as Index from "./i18n/index";
import type { ContactWithChatState } from "./lib/chat";
import type { ProfileStatusCurrency } from "./lib/contacts";
import type { ContactId } from "./lib/migrations";
import type { WriteOutcome } from "./lib/misc";
import type { KeyValuePort as KVP } from "./platform";
import type { PendingOwnAddressClaim } from "./state/contacts";
import type { LightningInvoicePayment } from "./state/wallet";
type Arr<T> = readonly T[];
type OptStr = string | null | undefined;
type Rec = Record<string, unknown>;
type OptB = boolean | string | number | null | undefined;
// Re-wrapped so a realm-foreign view (Node Buffer under jsdom) passes @scure/base's instanceof check.
export const encodeBase64Url = (b: Uint8Array) =>
  base64urlnopad.encode(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
export const decodeBase64Url = (v: string) => {
  try {
    return base64urlnopad.decode(
      v.trim().replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
    );
  } catch {
    return null;
  }
};
export const boundedMemo = <A>(
  fn: (s: string) => A,
  cap: number,
): ((s: string) => A) => {
  const m = new Map<string, A>();
  return (x) => {
    if (m.has(x)) return m.get(x)!;
    const v = fn(x);
    if (m.size >= cap) m.delete(m.keys().next().value!);
    m.set(x, v);
    return v;
  };
};
const defLang = (l: string): Lang =>
  (["cs", "de", "pt", "sk"] as const).find((p) => l.startsWith(p)) ?? "en";
const DEF_CUR: Arr<readonly [string, DisplayCurrency]> = [
  ["cs", "czk"],
  ["sk", "eur"],
  ["en", "usd"],
  ["pt-br", "brl"],
];
const defCur = (l: string): DisplayCurrency =>
  DEF_CUR.find(([p]) => l.startsWith(p))?.[1] ?? "sat";
const defAllowed = (l: string): DisplayCurrency[] => {
  const c = defCur(l);
  return c === "sat" ? ["sat"] : [c, "sat"];
};
// Read by name because the package compiles without DOM types; neither global exists on native.
const gField = (g: string, f: string): unknown => {
  const v: unknown = Reflect.get(globalThis, g);
  return typeof v === "object" && v !== null ? Reflect.get(v, f) : undefined;
};
export const browserReportsOffline = () =>
  gField("navigator", "onLine") === false;
export const documentIsVisible = () => {
  if (Reflect.get(globalThis, "document") === undefined)
    throw new ReferenceError("document is not defined");
  return gField("document", "visibilityState") === "visible";
};
type StatusStyle = {
  tone: "accent" | "warning" | "danger" | "neutral";
  labelKey: Index.I18nKey;
};
export type ConnectionState = "connected" | "checking" | "disconnected";
export const connectionStatus = {
  connected: { tone: "accent", labelKey: "relayStateConnected" },
  checking: { tone: "warning", labelKey: "relayStateConnecting" },
  disconnected: { tone: "danger", labelKey: "relayStateUnreachable" },
} as const satisfies Record<ConnectionState, StatusStyle>;
export type EvoluSyncState =
  | "synced"
  | "syncing"
  | "notSynced"
  | "unreachable"
  | "offline";
export const evoluSyncStatus = {
  synced: { tone: "accent", labelKey: "evoluSyncOk" },
  syncing: { tone: "warning", labelKey: "evoluSyncing" },
  notSynced: { tone: "warning", labelKey: "evoluNotSynced" },
  unreachable: { tone: "danger", labelKey: "evoluNotSynced" },
  offline: { tone: "neutral", labelKey: "evoluServerOfflineStatus" },
} as const satisfies Record<EvoluSyncState, StatusStyle>;
const K_UNIT = "linky_use_btc_symbol";
const K_CUR = "linky.display_currency.v1";
const K_ALW = "linky.display_allowed_currencies.v1";
const K_DEC = "linky.decimal_amount_input.v1";
const K_SEEN = "linky.seen_receipts_enabled_at_sec.v1";
const K_SRC = "linky.nostr_identity_source.v1";
const K_SW = "linky.nostr_identity_switched_at_sec.v1";
const K_PAY = "linky.pay_with_cashu";
const K_RECV = "linky.receive_method.v1";
const K_TILT = "linky.show_profile_qr_on_tilt.v2"; // v1 wrote "0" before a toggle existed
const K_LIM = "linky.lightning_invoice_auto_pay_limit";
const K_BPO_N = "linky.bank_payment_offer_recipient_count.v1";
const K_BPO_D = "linky.bank_payment_offer_stagger_delay_sec.v1";
export const UNIT_TOGGLE_STORAGE_KEY = K_UNIT;
export const DISPLAY_CURRENCY_STORAGE_KEY = K_CUR;
export const DISPLAY_ALLOWED_CURRENCIES_STORAGE_KEY = K_ALW;
export const DECIMAL_AMOUNT_INPUT_STORAGE_KEY = K_DEC;
export const SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY = K_SEEN;
export {
  FIAT_RATES_CACHE_STORAGE_KEY,
  FIAT_RATES_TTL_MS,
} from "@linky-fit/linkshu";
export const NOSTR_NSEC_STORAGE_KEY = "linky.nostr_nsec";
export const NOSTR_SLIP39_SEED_STORAGE_KEY = "linky.nostr_slip39_seed";
export const NOSTR_ATTACHED_NSEC_STORAGE_KEY = "linky.nostr_attached_nsec";
export const CASHU_BIP85_MNEMONIC_STORAGE_KEY = "linky.cashu_bip85_mnemonic";
export const NOSTR_IDENTITY_SOURCE_STORAGE_KEY = K_SRC;
export const NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY = K_SW;
export const INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY =
  "linky.install_pwa_dismissed_at_ms.v1";
export const INSTALL_PWA_DISMISS_COOLDOWN_MS = 7 * 86_400_000;
export const INSTALL_PWA_FIRST_SHOW_DELAY_MS = 3_000;
export const CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY =
  "linky.contacts_onboarding_dismissed";
export const CONTACTS_ONBOARDING_HAS_PAID_STORAGE_KEY =
  "linky.contacts_onboarding_has_paid";
export const CONTACTS_ONBOARDING_HAS_BACKUPED_KEYS_STORAGE_KEY =
  "linky.contacts_onboarding_has_backuped_keys";
export const CONTACTS_ONBOARDING_HAS_SUPPORTED_STORAGE_KEY =
  "linky.contacts_onboarding_has_supported";
export const RECURRING_REMINDERS_SYNCED_STORAGE_KEY_PREFIX =
  "linky.recurring_reminders_synced.v1.";
export const CASHU_ONBOARDING_SET_MAIN_MINT_STORAGE_KEY =
  "linky.cashu_onboarding_set_main_mint.v1";
export const PAY_WITH_CASHU_STORAGE_KEY = K_PAY;
export const RECEIVE_METHOD_STORAGE_KEY = K_RECV;
export const SHOW_PROFILE_QR_ON_TILT_STORAGE_KEY = K_TILT;
export const LIGHTNING_INVOICE_AUTO_PAY_LIMIT_STORAGE_KEY = K_LIM;
export const BANK_PAYMENT_OFFER_RECIPIENT_COUNT_STORAGE_KEY = K_BPO_N;
export const BANK_PAYMENT_OFFER_STAGGER_DELAY_SEC_STORAGE_KEY = K_BPO_D;
export const FEEDBACK_CONTACT_NPUB =
  "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
export const NO_GROUP_FILTER = "__linky_no_group__";
export const LOCAL_PAYMENT_EVENTS_STORAGE_KEY_PREFIX =
  "linky.local.paymentEvents.v1";
export const LOCAL_NOSTR_MESSAGES_STORAGE_KEY_PREFIX =
  "linky.local.nostrMessages.v1";
export const LOCAL_MINT_INFO_STORAGE_KEY_PREFIX = "linky.local.mintInfo.v1";
export const LOCAL_PENDING_PAYMENTS_STORAGE_KEY_PREFIX =
  "linky.local.pendingPayments.v1";
export const LOCAL_PENDING_PAYMENTS_LOCK = "linky.local.pendingPaymentsLock.v1";
export const LOCAL_NPUB_CASH_CLAIM_LOCK_STORAGE_KEY_PREFIX =
  "linky.local.npubCashClaimLock.v1";
export const LOCAL_NPUB_CASH_CLAIM_LAST_ATTEMPT_STORAGE_KEY_PREFIX =
  "linky.local.npubCashClaimLastAttempt.v1";
export const LOCAL_NPUB_CASH_UPSTREAM_QUOTES_STORAGE_KEY_PREFIX =
  "linky.local.npubCashUpstreamQuotes.v1";
export const LOCAL_NPUB_LINKY_QUOTES_STORAGE_KEY_PREFIX =
  "linky.local.npubLinkyQuotes.v1";
export const LOCAL_NPUB_CASH_CLAIM_INBOX_STORAGE_KEY_PREFIX =
  "linky.local.npubCashClaimInbox.v1";
export const LOCAL_NPUB_CASH_ADOPTING_QUOTES_STORAGE_KEY_PREFIX =
  "linky.local.npubCashAdoptingQuotes.v1";
export const BLOCKED_NOSTR_PUBKEYS_STORAGE_KEY =
  "linky.blocked_nostr_pubkeys.v1";
export const UNKNOWN_CONTACT_ID_PREFIX = "unknown:";
export const NPUB_CASH_REQUEST_TIMEOUT_MS = 15_000;
export const normalizeContactGroups = (gs: Arr<string>) => {
  const seen = new Set<string>();
  return gs.flatMap((v) => {
    const g = v.trim();
    const k = g.toLocaleLowerCase();
    return g && !seen.has(k) ? (seen.add(k), [g]) : [];
  });
};
export const getContactGroups = (c: {
  groupName?: unknown;
  groupNamesJson?: unknown;
}) => {
  const leg = trimString(c.groupName);
  const raw = trimString(c.groupNamesJson);
  if (!raw) return normalizeContactGroups([leg]);
  try {
    const p: unknown = JSON.parse(raw);
    return normalizeContactGroups([
      ...(Array.isArray(p)
        ? p.filter((v): v is string => typeof v === "string")
        : []),
      leg,
    ]);
  } catch {
    return normalizeContactGroups([leg]);
  }
};
export const serializeContactGroups = (gs: Arr<string>) =>
  JSON.stringify(normalizeContactGroups(gs));
const isShaping = (ch: string) => {
  const c = ch.codePointAt(0) ?? 0;
  return (
    c === 0x200c ||
    c === 0x200d ||
    (c >= 0xfe00 && c <= 0xfe0f) ||
    (c >= 0xe0100 && c <= 0xe01ef)
  );
};
export const normalizeProfileName = (v: string) => {
  const b = [
    ...v
      .slice(0, 4096)
      .normalize("NFC")
      .replace(/\s+/gu, " ")
      .replace(/[\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, (c) =>
        isShaping(c) ? c : "",
      )
      .trim(),
  ]
    .slice(0, 80)
    .join("")
    .trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(b) ? b : "";
};
export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const sleep = (ms: number) =>
  new Promise<void>((r) => {
    setTimeout(r, ms);
  });
// Package builds without DOM lib; browsers and RN define it, Node does not.
declare const requestAnimationFrame: ((cb: () => void) => number) | undefined;
export const nextFrame = () =>
  new Promise<void>((r) => {
    if (typeof requestAnimationFrame !== "function") {
      setTimeout(r, 0);
      return;
    }
    const fb = setTimeout(r, 100);
    requestAnimationFrame(() => {
      clearTimeout(fb);
      r();
    });
  });
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
export const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const u = ["B", "KiB", "MiB", "GiB"];
  let v = bytes;
  let i = 0;
  for (; v >= 1024 && i < 3; i += 1) v /= 1024;
  return `${v.toFixed(i === 0 ? 0 : v < 10 ? 2 : v < 100 ? 1 : 0)} ${u[i]}`;
};
export const formatShortNpub = (npub: string) => {
  const t = npub.trim();
  return t.length <= 18 ? t : `${t.slice(0, 10)}…${t.slice(-6)}`;
};
export const formatShortLightningAddress = (v: string) => {
  const t = v.trim();
  if (!t) return "";
  const at = t.indexOf("@");
  if (at <= 0 || at === t.length - 1)
    return t.length <= 20 ? t : `${t.slice(0, 10)}...`;
  const [loc, dom] = [t.slice(0, at), t.slice(at)];
  return /^npub1/i.test(loc)
    ? `${formatShortNpub(loc)}${dom}`
    : loc.length <= 10
      ? t
      : `${loc.slice(0, 10)}...${dom}`;
};
export const groupAddress = (a: string) => a.match(/.{1,4}/gu)?.join(" ") ?? a;
export const formatMiddleDots = (v: string, max: number) => {
  const t = v.trim();
  if (!t || !Number.isFinite(max) || max <= 0 || t.length <= max) return t;
  if (max <= 6) return t.slice(0, max);
  const r = max - 3;
  return `${t.slice(0, Math.ceil(r / 2))}...${t.slice(-Math.floor(r / 2))}`;
};
export const getBestNostrName = (m: {
  displayName?: string | undefined;
  name?: string | undefined;
}) =>
  normalizeProfileName(m.displayName ?? "") ||
  normalizeProfileName(m.name ?? "") ||
  null;
let fbLang = () => "";
export const installFallbackLanguage = (read: () => string) => {
  fbLang = read;
};
const LOC: Readonly<Record<string, string>> = {
  cs: "cs-CZ",
  de: "de-DE",
  en: "en-US",
  pt: "pt-BR",
  sk: "sk-SK",
};
export const normalizeLocale = (lang?: string) => {
  const raw = (lang ?? "").trim() || fbLang().trim();
  return raw ? (LOC[raw] ?? raw) : "en-US";
};
const DT_OPTS = {
  clock: { hour: "numeric", minute: "2-digit" },
  dateTime: { dateStyle: "medium", timeStyle: "short" },
  dayMonth: { day: "2-digit", month: "2-digit" },
  pastDate: { dateStyle: "medium" },
  time: { hour: "2-digit", minute: "2-digit" },
  weekday: { weekday: "short" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;
const memoMap = <T>(m: Map<string, T>, k: string, mk: () => T) => {
  let v = m.get(k);
  if (!v) m.set(k, (v = mk()));
  return v;
};
const numFmts = new Map<string, Intl.NumberFormat>();
const dtFmts = new Map<string, Intl.DateTimeFormat>();
const relFmts = new Map<string, Intl.RelativeTimeFormat>();
const dtFmt = (loc: string, f: keyof typeof DT_OPTS) =>
  memoMap(
    dtFmts,
    `${loc}:${f}`,
    () => new Intl.DateTimeFormat(loc, DT_OPTS[f]),
  );
const numFmt = (loc: string, max?: number) =>
  memoMap(numFmts, `${loc}:${max ?? ""}`, () =>
    max === undefined
      ? new Intl.NumberFormat(loc)
      : new Intl.NumberFormat(loc, {
          maximumFractionDigits: max,
          minimumFractionDigits: 0,
        }),
  );
export const formatClockTime = (sec: number, lang?: string) =>
  dtFmt(normalizeLocale(lang), "clock").format(sec * 1000);
export const formatDateTime = (ms: number, lang?: string) =>
  dtFmt(normalizeLocale(lang), "dateTime").format(ms);
export const formatInteger = (v: number, lang?: string) =>
  numFmt(normalizeLocale(lang)).format(Number.isFinite(v) ? Math.trunc(v) : 0);
export const formatTimeAgo = (sec: number, lang?: string) => {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const loc = normalizeLocale(lang);
  const age = Math.max(0, nowSeconds() - sec);
  if (age >= 7 * 86_400) return dtFmt(loc, "pastDate").format(sec * 1000);
  const f = memoMap(
    relFmts,
    loc,
    () =>
      new Intl.RelativeTimeFormat(loc, { numeric: "auto", style: "narrow" }),
  );
  return age < 60
    ? f.format(0, "second")
    : age < 3_600
      ? f.format(-Math.floor(age / 60), "minute")
      : age < 86_400
        ? f.format(-Math.floor(age / 3_600), "hour")
        : f.format(-Math.floor(age / 86_400), "day");
};
export const formatContactMessageTimestamp = (sec: number, lang?: string) => {
  const ms = sec * 1000;
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const [d, n] = [new Date(ms), new Date()];
  const same =
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate();
  return dtFmt(normalizeLocale(lang), same ? "time" : "dayMonth").format(d);
};
export const previewTokenText = (tok: string | null) => {
  const t = tok?.trim() ?? "";
  return !t ? null : t.length > 16 ? `${t.slice(0, 16)}…` : t;
};
export const formatChatDayLabel = (
  ms: number,
  lang: string | undefined,
  t: Index.Translate,
) => {
  const d = new Date(ms);
  const sod = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((sod(new Date()) - sod(d)) / 86_400_000);
  if (diff === 0) return t("today");
  if (diff === 1) return t("yesterday");
  if (diff === -1) return t("tomorrow");
  const loc = normalizeLocale(lang);
  const wd = dtFmt(loc, "weekday").format(d);
  return loc.startsWith("cs") || loc.startsWith("sk")
    ? `${wd} ${d.getDate()}. ${d.getMonth() + 1}.`
    : `${wd} ${d.getMonth() + 1}/${d.getDate()}`;
};
type NamedContact = {
  archivedAtSec?: number | string | null | undefined;
  name?: OptStr;
  nameSetByUser?: number | boolean | null | undefined;
  npub?: OptStr;
};
export const isDeletedContact = (c: NamedContact) =>
  Number(c.archivedAtSec ?? 0) > 0;
const hasLocal = (c: NamedContact) =>
  c.nameSetByUser === 1 || c.nameSetByUser === true;
export const getContactName = (c: NamedContact) =>
  hasLocal(c) || !c.npub
    ? (c.name ?? "").trim()
    : normalizeProfileName(c.name ?? "");
const cKey = (n: string) =>
  normalizeProfileName(n)
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .toLowerCase();
export const createContactNameFormatter = (cs: Arr<NamedContact>) => {
  const byN = new Map<string, Set<string>>();
  for (const c of cs) {
    if (isDeletedContact(c)) continue;
    const k = cKey(getContactName(c));
    if (k)
      byN.set(
        k,
        (byN.get(k) ?? new Set()).add((c.npub ?? "").trim().toLowerCase()),
      );
  }
  return (c: NamedContact) => {
    const n = getContactName(c);
    return !n || hasLocal(c) || !c.npub || (byN.get(cKey(n))?.size ?? 0) <= 1
      ? n
      : `${n} (${formatShortNpub(c.npub)})`;
  };
};
const stripNostr = (v: string) =>
  v
    .trim()
    .replace(/^nostr:/i, "")
    .trim();
const normNpubCase = (v: string) => {
  const t = v.trim();
  return /^npub1/i.test(t) ? t.toLowerCase() : t;
};
export const normalizeNpubIdentifier = (v: string) => {
  const s = stripNostr(v);
  if (!s) return null;
  const at = s.indexOf("@");
  if (at < 0) return normNpubCase(s);
  const loc = s.slice(0, at).trim();
  return at > 0 && /^npub1/i.test(loc) && s.slice(at + 1).trim()
    ? normNpubCase(loc)
    : null;
};
const fStr = (o: object, k: string) => asNonEmptyString(Reflect.get(o, k));
const fNum = (o: object, k: string) => {
  const v: unknown = Reflect.get(o, k);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const FIXED: Record<string, string> = {
  TokenAlreadySpent: "Token already spent",
  TokenLocked: "Token is locked to another key",
  ReceiveDeferred: "Mint unreachable, the token is kept for a retry",
  CounterLockTimeout: "Wallet is busy in another window, try again",
  PaymentPending: "Lightning payment pending at the mint",
  MaxTotalExceeded:
    "The payment now costs more than confirmed; nothing was sent",
  QuoteExpired: "The quote expired, try again",
  QuoteAlreadyIssued: "Another wallet already minted this quote",
  TokenAlreadyKnown: "Token is already in the wallet",
  OperationNotFound: "Token not found",
  MintInUse: "Mint still holds tokens",
  InvalidTransferTransition: "Token state does not allow this",
};
const DET: Record<string, string> = {
  TokenParseFailed: "Invalid token",
  MintUnreachable: "Mint unreachable",
  MintRejected: "Mint rejected the token",
  PaymentFailed: "Lightning payment failed",
};
export const describeTaggedCashuError = (e: unknown): string | null => {
  if (typeof e !== "object" || !e) return null;
  const tag = fStr(e, "_tag");
  if (!tag) return null;
  if (tag in FIXED) return FIXED[tag];
  if (tag in DET) {
    const d = fStr(e, "detail");
    return d === null ? DET[tag] : `${DET[tag]}: ${d}`;
  }
  if (tag === "LegacyError") return fStr(e, "detail");
  if (tag === "InsufficientFunds") {
    const [r, a] = [fNum(e, "required"), fNum(e, "available")];
    return r !== null && a !== null
      ? `Insufficient funds (need ${r}, have ${a})`
      : "Insufficient funds";
  }
  if (tag === "AmountConsumedByFee") {
    const [a, f] = [fNum(e, "amount"), fNum(e, "fee")];
    return a !== null && f !== null
      ? `Amount too small to cover the mint fee (amount ${a}, fee ${f})`
      : "Amount too small to cover the mint fee";
  }
  return null;
};
const parseTagged = (t: string): object | null => {
  if (!t.startsWith("{")) return null;
  try {
    const p: unknown = JSON.parse(t);
    return isRecord(p) && typeof p._tag === "string" ? p : null;
  } catch {
    return null;
  }
};
export const formatStoredCashuError = (v: unknown) => {
  const t = trimString(v);
  if (!t) return null;
  const tag = parseTagged(t);
  return (tag && describeTaggedCashuError(tag)) ?? t;
};
export const isTransientCashuErrorTag = (tag: unknown) =>
  tag === "MintUnreachable" || tag === "CounterLockTimeout";
export const isStoredCashuErrorTransient = (v: unknown) => {
  const t = typeof v === "string" ? parseTagged(v.trim()) : null;
  return isTransientCashuErrorTag(t ? Reflect.get(t, "_tag") : null);
};
export const isRecord = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const readField = (v: unknown, f: string): unknown =>
  isRecord(v) ? v[f] : undefined;
const describeTagged = (v: Rec) => {
  if (typeof v._tag !== "string") return null;
  const c = describeTaggedCashuError(v);
  if (c !== null) return c;
  const fs = JSON.stringify(v, (k: string, x: unknown) =>
    k === "_tag" ? undefined : x,
  );
  return !fs || fs === "{}" ? v._tag : `${v._tag} ${fs}`;
};
export const getUnknownErrorMessage = (v: unknown, fb: string) => {
  if (v == null) return fb;
  if (typeof v === "string") return v || fb;
  if (v instanceof Error) {
    const iss = SchemaIssue.isIssue(v.cause)
      ? SchemaIssue.makeFormatterDefault()(v.cause)
      : "";
    return (
      [v.message || (describeTagged({ ...v }) ?? ""), iss]
        .filter(Boolean)
        .join(": ") || fb
    );
  }
  if (isRecord(v)) {
    if (typeof v.message === "string") return v.message || fb;
    const tag = describeTagged(v);
    if (tag !== null) return tag;
  }
  if (typeof v === "object") {
    try {
      const j = JSON.stringify(v);
      if (j && j !== "{}") return j;
    } catch {
      /* circular */
    }
  }
  return String(v) || fb;
};
export const trimString = (v: unknown) =>
  typeof v === "string" ? v.trim() : "";
export const asNonEmptyString = (v: unknown) => trimString(v) || null;
export const isHttpUrl = (v: unknown): v is string => {
  if (typeof v !== "string") return false;
  try {
    const p = new URL(v).protocol;
    return p === "http:" || p === "https:";
  } catch {
    return false;
  }
};
export const asRecord = (v: unknown): Rec | null => (isRecord(v) ? v : null);
export const makeLocalId = () => {
  try {
    return globalThis.crypto?.randomUUID?.() ?? "";
  } catch {
    /* ignore */
  }
  return `${Date.now()}_${Math.random().toString(16).slice(2)}`;
};
export const DEFAULT_NIP05_DOMAIN = "linky.fit";
const isRelay = S.is(Lstr.RelayUrl);
type Nip05Id = { domain: string; identifier: string; localPart: string };
type Nip05Res =
  | { identifier: Nip05Id; kind: "resolved"; npub: string; relays: string[] }
  | { identifier: Nip05Id; kind: "not_found" }
  | { identifier: Nip05Id; kind: "error"; message: string }
  | { kind: "none" };
const isDirectNpub = (v: string) => {
  const n = stripNostr(v);
  const at = n.lastIndexOf("@");
  return /^npub1/i.test((at >= 0 ? n.slice(0, at) : n).trim());
};
const normLoc = (v: string) => {
  const s = v.trim().toLowerCase();
  return s && /^[a-z0-9._-]+$/i.test(s) ? s : null;
};
const normDom = (v: string) => {
  const d = v.trim().toLowerCase();
  if (!d || !/^[a-z0-9.-]+$/i.test(d) || d.includes("..")) return null;
  try {
    return new URL(`https://${d}`).hostname === d ? d : null;
  } catch {
    return null;
  }
};
const splitSingleAt = (v: string) => {
  const s = stripNostr(v);
  const at = s.indexOf("@");
  return at !== s.lastIndexOf("@")
    ? null
    : {
        s,
        at,
        l: at >= 0 ? s.slice(0, at) : s,
        d: at >= 0 ? s.slice(at + 1) : null,
      };
};
export const parseNip05IdentifierInput = (v: string): Nip05Id | null => {
  const sp = splitSingleAt(v);
  if (!sp || !sp.s || isDirectNpub(sp.s)) return null;
  const localPart = normLoc(sp.l);
  const domain = sp.d !== null ? normDom(sp.d) : DEFAULT_NIP05_DOMAIN;
  return localPart && domain
    ? { domain, identifier: `${localPart}@${domain}`, localPart }
    : null;
};
const defDomLocal = (v: string) => {
  const sp = splitSingleAt(v);
  return sp && sp.d !== null && normDom(sp.d) === DEFAULT_NIP05_DOMAIN
    ? normLoc(sp.l)
    : null;
};
export const isNpubDefaultNip05 = (n: string) => {
  const l = defDomLocal(n);
  return l !== null && isDirectNpub(l);
};
export const getProfileNip05 = (ln: string, prev: string | undefined) => {
  const l = defDomLocal(ln);
  return l && !isDirectNpub(l)
    ? `${l}@${DEFAULT_NIP05_DOMAIN}`
    : prev && !defDomLocal(prev)
      ? prev
      : undefined;
};
type Nip05Opts = {
  readonly signal?: AbortSignal;
  readonly proxyOrigin?: string | null;
};
export const resolveNip05Input = async (
  v: string,
  { signal, proxyOrigin = "" }: Nip05Opts = {},
): Promise<Nip05Res> => {
  const id = parseNip05IdentifierInput(v);
  if (!id) return { kind: "none" };
  if (signal?.aborted) return { identifier: id, kind: "not_found" };
  const url = new URL(`https://${id.domain}/.well-known/nostr.json`);
  url.searchParams.set("name", id.localPart);
  const init: RequestInit = {
    headers: { Accept: "application/json" },
    redirect: "manual",
    ...(signal ? { signal } : {}),
  };
  try {
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (e) {
      if (signal?.aborted || proxyOrigin === null) throw e;
      res = await fetch(
        `${proxyOrigin}/api/lnurlp?url=${encodeURIComponent(String(url))}`,
        init,
      );
    }
    if (!res.ok || res.type === "opaqueredirect")
      return { identifier: id, kind: "not_found" };
    const body = asRecord(await res.json());
    const names = asRecord(body?.names);
    const pk = names
      ? Lstr.parsePubkey(
          asNonEmptyString(names[id.localPart])?.toLowerCase() ?? "",
        )
      : null;
    if (!body || !pk) return { identifier: id, kind: "not_found" };
    const rawR = isRecord(body.relays) ? body.relays[pk] : null;
    const relays = Array.isArray(rawR)
      ? [
          ...new Set(
            rawR
              .map(asNonEmptyString)
              .filter((r): r is string => Boolean(r && isRelay(r))),
          ),
        ]
      : [];
    return {
      identifier: id,
      kind: "resolved",
      npub: Lstr.encodeNpub(pk),
      relays,
    };
  } catch (e) {
    return signal?.aborted
      ? { identifier: id, kind: "not_found" }
      : { identifier: id, kind: "error", message: String(e ?? "unknown") };
  }
};
export const resolveVerifiedNip05Identifier = async (
  v: string,
  expected: string,
  opts?: Nip05Opts,
) => {
  const exp = expected.trim().toLowerCase();
  if (!exp) return null;
  const r = await resolveNip05Input(v, opts);
  return r.kind === "resolved" && r.npub.toLowerCase() === exp
    ? r.identifier.identifier
    : null;
};
export const safeDecodeURIComponent = (v: string) => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};
export const stripLightningPrefix = (v: string) =>
  v.replace(/^lightning:/i, "").trim();
const SHARE_RE =
  /^https?:\/\/(?:www\.)?linky\.fit\/p\/([^/?#]+)\/?(?:[?#].*)?$/i;
const parseShareUrl = (v: string) => {
  const seg = SHARE_RE.exec(v.trim())?.[1];
  if (!seg) return null;
  const t = safeDecodeURIComponent(seg).trim();
  if (/^npub1/i.test(t)) {
    const npub = t.toLowerCase();
    return Lstr.decodeNpub(npub) ? { kind: "npub" as const, npub } : null;
  }
  const id = parseNip05IdentifierInput(t);
  return id ? { kind: "name" as const, identifier: id.identifier } : null;
};
export const normalizeContactSearchQuery = (v: string) => {
  const t = parseShareUrl(v);
  return t ? (t.kind === "npub" ? t.npub : t.identifier) : v.trim();
};
export const buildOwnProfileShareUrl = (
  npub: string,
  ln: string | null,
  owned: Arr<string>,
) => {
  const [name, dom] = (ln ?? "").toLowerCase().split("@");
  const owns =
    dom === "linky.fit" &&
    name &&
    owned.some((a) => a.toLowerCase() === `${name}@linky.fit`);
  return `https://linky.fit/p/${encodeURIComponent(owns ? name : npub)}`;
};
const decTrim = (v: string) => safeDecodeURIComponent(v).trim();
const strictNpub = (v: string) => {
  const n = normalizeNpubIdentifier(v);
  return n && /^npub1/i.test(n) ? n.toLowerCase() : null;
};
const strictToken = (v: string) => {
  const t = decTrim(v);
  if (!t) return null;
  const n = t.replace(/^cashu/i, "cashu");
  return Lsh.parseTokenText(n) ? n : null;
};
export const buildCashuDeepLink = (raw: string) => {
  const t = strictToken(raw);
  return t ? `cashu://${t}` : null;
};
// Hash, never query string: keeps tokens out of server logs and Referer headers.
export const buildCashuShareUrl = (raw: string) => {
  const t = strictToken(raw);
  return t ? `https://linky.fit/cashu/#${encodeURIComponent(t)}` : null;
};
const isNHead = (v: string) => /^contact$|^npub$/i.test(v);
const extractNpub = (v: string) => {
  const t = decTrim(v);
  if (!t) return null;
  const d = strictNpub(t);
  if (d) return d;
  const s = t.split("/").map(decTrim).filter(Boolean);
  return s.length ? strictNpub(isNHead(s[0]!) && s[1] ? s[1] : s[0]!) : null;
};
const schemeCands = (
  raw: string,
  scheme: string,
  re: RegExp,
  qs: Arr<string>,
  loc: (h: string, s: Arr<string>) => Arr<string>,
) => {
  const out: string[] = [];
  try {
    const u = new URL(raw);
    if (u.protocol.toLowerCase() !== `${scheme}:`) return [];
    for (const k of qs) {
      const v = decTrim(u.searchParams.get(k) ?? "");
      if (v) out.push(v);
    }
    out.push(
      ...loc(
        decTrim(u.host),
        u.pathname.split("/").map(decTrim).filter(Boolean),
      ),
    );
  } catch {
    /* non-standard scheme URL */
  }
  const man = raw.replace(re, "").trim().split("?")[0]?.trim();
  if (man) out.push(man.replace(/^\/+/, ""));
  return out;
};
export const parseNativeDeepLinkUrl = (
  raw: string,
): { kind: "scan-text"; rawUrl: string; text: string } | null => {
  const n = raw.trim();
  if (!n) return null;
  const hit = (
    cs: Arr<string>,
    ex: (c: string) => string | null,
    pfx: string,
  ) => {
    for (const c of cs) {
      const v = ex(c);
      if (v)
        return { kind: "scan-text" as const, rawUrl: n, text: `${pfx}${v}` };
    }
    return null;
  };
  if (/^nostr:(\/\/)?/i.test(n))
    return hit(
      schemeCands(
        n,
        "nostr",
        /^nostr:(\/\/)?/i,
        ["npub", "nostr", "uri"],
        (h, s) => {
          const f = s[0] ?? "";
          return [
            ...(h ? [isNHead(h) && f ? f : h] : []),
            ...(isNHead(f) && s[1]
              ? [s[1]]
              : f && (!h || isNHead(h))
                ? [f]
                : []),
          ];
        },
      ),
      extractNpub,
      "nostr:",
    );
  if (/^cashu:(\/\/)?/i.test(n))
    return hit(
      schemeCands(
        n,
        "cashu",
        /^cashu:(\/\/)?/i,
        ["cashu", "token", "cashutoken", "cashu_token", "uri", "t"],
        (h, s) => [h, s[0] ?? ""].filter(Boolean),
      ),
      strictToken,
      "cashu:",
    );
  const sh = parseShareUrl(n);
  return sh?.kind === "npub"
    ? { kind: "scan-text", rawUrl: n, text: `nostr:${sh.npub}` }
    : /^nostrconnect:/i.test(n)
      ? { kind: "scan-text", rawUrl: n, text: n }
      : null;
};
export type { FiatRates } from "@linky-fit/linkshu";
type FiatCur = "czk" | "eur" | "chf" | "usd" | "brl";
export type DisplayCurrency = "sat" | "btc" | FiatCur | "hidden";
export const DISPLAY_CURRENCIES: Arr<DisplayCurrency> = [
  "sat",
  "btc",
  "czk",
  "eur",
  "chf",
  "usd",
  "brl",
  "hidden",
];
export interface DisplayAmountOptions {
  displayCurrency: DisplayCurrency;
  fiatRates: Lsh.FiatRates | null;
  lang?: string;
}
export interface DisplayAmountParts {
  amountText: string;
  approxPrefix: string;
  unitLabel: string;
}
const SATS = 100_000_000;
const FIAT_KEYS: Readonly<Record<FiatCur, keyof Lsh.FiatRates>> = {
  czk: "czkPerBtc",
  eur: "eurPerBtc",
  chf: "chfPerBtc",
  usd: "usdPerBtc",
  brl: "brlPerBtc",
};
const ALIASES: Readonly<Record<string, DisplayCurrency>> = {
  b: "btc",
  masked: "hidden",
};
export const isFiatDisplayCurrency = (c: DisplayCurrency): c is FiatCur =>
  c in FIAT_KEYS;
const isDispCur = (v: unknown): v is DisplayCurrency =>
  DISPLAY_CURRENCIES.some((c) => c === v);
export const getDisplayFractionDigits = (c: DisplayCurrency) =>
  c === "btc" ? 8 : isFiatDisplayCurrency(c) ? 2 : 0;
export const parseDisplayCurrency = (v: OptStr): DisplayCurrency | null => {
  const n = (v ?? "").trim().toLowerCase();
  return isDispCur(n) ? n : (ALIASES[n] ?? null);
};
export const normalizeAllowedDisplayCurrencies = (
  vs: Arr<string> | null | undefined,
  fb: DisplayCurrency,
): DisplayCurrency[] => {
  const out = [...new Set((vs ?? []).filter(isDispCur))];
  return out.length ? out : [fb];
};
export const getNextDisplayCurrency = (
  cur: DisplayCurrency,
  allowed: Arr<DisplayCurrency>,
): DisplayCurrency => {
  const set = new Set(normalizeAllowedDisplayCurrencies(allowed, cur));
  const i0 = DISPLAY_CURRENCIES.indexOf(cur);
  for (let o = 1; o <= DISPLAY_CURRENCIES.length; o += 1) {
    const n = DISPLAY_CURRENCIES[(i0 + o) % DISPLAY_CURRENCIES.length];
    if (n && set.has(n)) return n;
  }
  return cur;
};
export const getDisplayUnitLabel = (c: DisplayCurrency, lang?: string) =>
  c === "btc"
    ? "₿"
    : c === "hidden"
      ? "*****"
      : c === "sat"
        ? "sat"
        : c === "czk" && normalizeLocale(lang).startsWith("cs")
          ? "Kč"
          : c === "brl" && normalizeLocale(lang).startsWith("pt")
            ? "R$"
            : c.toUpperCase();
const normSat = (n: number) =>
  Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
const satToBtcStr = (sat: number) => {
  const d = String(normSat(sat)).padStart(9, "0");
  const f = d.slice(-8).replace(/0+$/, "");
  return f ? `${d.slice(0, -8)}.${f}` : d.slice(0, -8);
};
const btcStrToSat = (v: string) => {
  const m = /^(\d+)(?:\.(\d*))?$/.exec(v.trim().replace(",", "."));
  const s = m
    ? Number.parseInt(`${m[1]}${(m[2] ?? "").slice(0, 8).padEnd(8, "0")}`, 10)
    : 0;
  return Number.isFinite(s) && s > 0 ? s : 0;
};
export const convertSatToFiat = (sat: number, c: FiatCur, r: Lsh.FiatRates) =>
  (normSat(sat) / SATS) * r[FIAT_KEYS[c]];
export const convertFiatToSat = (v: number, c: FiatCur, r: Lsh.FiatRates) => {
  if (!Number.isFinite(v) || v <= 0) return 0;
  const s = Math.round((v / r[FIAT_KEYS[c]]) * SATS);
  return Number.isFinite(s) && s > 0 ? s : 0;
};
const dispInputVal = (sat: number, o: DisplayAmountOptions) => {
  const n = normSat(sat);
  if (n <= 0) return "";
  if (o.displayCurrency === "btc") return satToBtcStr(n);
  return isFiatDisplayCurrency(o.displayCurrency) && o.fiatRates
    ? String(
        Math.max(
          0,
          Math.round(convertSatToFiat(n, o.displayCurrency, o.fiatRates)),
        ),
      )
    : String(n);
};
const dispToSat = (v: string, o: DisplayAmountOptions) => {
  if (o.displayCurrency === "btc") return btcStrToSat(v);
  const n = v.trim().replace(",", ".");
  const p = /^\d+(?:\.\d*)?$/.test(n) ? Number.parseFloat(n) : 0;
  if (!Number.isFinite(p) || p <= 0) return 0;
  return isFiatDisplayCurrency(o.displayCurrency) && o.fiatRates
    ? convertFiatToSat(p, o.displayCurrency, o.fiatRates)
    : p;
};
export const applyAmountInputKeyWithDraft = (
  curAmt: string,
  curDisp: string | null,
  key: string,
  o: DisplayAmountOptions,
  allowDec: boolean,
) => {
  const pInt = Number.parseInt(curAmt.replace(/\D/g, ""), 10);
  const dv =
    curDisp ?? dispInputVal(Number.isFinite(pInt) && pInt > 0 ? pInt : 0, o);
  const fd = allowDec ? getDisplayFractionDigits(o.displayCurrency) : 0;
  let next = dv;
  if (key === "C") next = "";
  else if (key === "⌫") next = dv.slice(0, -1);
  else if ((key === "." || key === ",") && fd > 0 && !dv.includes("."))
    next = `${dv || "0"}.`;
  else if (/^\d$/.test(key)) {
    const c = (dv + key).replace(/^0+(\d)/, "$1");
    if (fd === 0 || new RegExp(`^\\d*(?:\\.\\d{0,${fd}})?$`).test(c)) next = c;
  }
  const s = dispToSat(next, o);
  return { amountSat: s > 0 ? String(s) : "", displayValue: next };
};
export const applyAmountInputKey = (
  cur: string,
  key: string,
  o: DisplayAmountOptions,
) => applyAmountInputKeyWithDraft(cur, null, key, o, false).amountSat;
export const formatDisplayAmountParts = (
  sat: number,
  o: DisplayAmountOptions,
): DisplayAmountParts => {
  const n = normSat(sat);
  const loc = normalizeLocale(o.lang);
  const c = o.displayCurrency;
  if (c === "hidden")
    return { amountText: "*****", approxPrefix: "", unitLabel: "" };
  if (c === "btc")
    return {
      amountText: numFmt(loc, 8).format(n / SATS),
      approxPrefix: "",
      unitLabel: getDisplayUnitLabel("btc", o.lang),
    };
  if (isFiatDisplayCurrency(c) && o.fiatRates)
    return {
      amountText: numFmt(loc, 0).format(convertSatToFiat(n, c, o.fiatRates)),
      approxPrefix: n > 0 ? "~" : "",
      unitLabel: getDisplayUnitLabel(c, o.lang),
    };
  return {
    amountText: formatInteger(n, o.lang),
    approxPrefix: "",
    unitLabel: getDisplayUnitLabel("sat", o.lang),
  };
};
export const formatDisplayAmountText = (
  sat: number,
  o: DisplayAmountOptions,
) => {
  const p = formatDisplayAmountParts(sat, o);
  return [`${p.approxPrefix}${p.amountText}`, p.unitLabel.trim()]
    .filter(Boolean)
    .join(" ");
};
const cols = (s: string): ReadonlySet<string> => new Set(s.split(" "));
const COMMON_COLS = cols(
  "id ownerId createdAt updatedAt isDeleted createdAtSec",
);
const TABLE_COLS: Record<string, ReadonlySet<string>> = {
  contact: cols(
    "npub nameSetByUser lnAddressSetByUser archivedAtSec chatLastSeenAtSec chatPeerSeenSinceSec chatPeerSeenAtSec",
  ),
  nostrIdentity: cols("npub source switchedAtSec"),
  nostrMessage: cols(
    "contactId direction wrapId rumorId pubkey clientId status localOnly replyToId rootMessageId editedAtSec editedFromId isEdited deletedAtSec",
  ),
  nostrReaction: cols("messageId reactorPubkey wrapId clientId status"),
  cashuToken: cols("mint unit amount state"),
  cashuProof: cols("mint unit keysetId amount state operationId"),
  cashuOperation: cols(
    "kind status mint unit keysetId amount feeReserve inputsTotal sourceMint counter locked expiresAtSec",
  ),
  transaction: cols(
    "direction status amount fee category method phase iconKind contactId mint unit",
  ),
  ownerMeta: cols("scope"),
};
export const formatEvoluDebugValue = (tbl: string, col: string, v: unknown) =>
  !COMMON_COLS.has(col) && !TABLE_COLS[tbl]?.has(col)
    ? "[redacted]"
    : typeof v === "object" && v !== null
      ? JSON.stringify(v)
      : String(v ?? "");
export const formatEvoluRowCount = (t: Index.Translate, rows: number | null) =>
  rows === null
    ? t("unknown")
    : t("evoluRowCount").replace("{count}", String(rows));
export const makeExactAmountText = ({
  displayCurrency: dc,
  fiatRates: fr,
  formatDisplayedAmountText: fmt,
  lang,
}: {
  readonly displayCurrency: DisplayCurrency;
  readonly fiatRates: Lsh.FiatRates | null;
  readonly formatDisplayedAmountText: (sat: number) => string;
  readonly lang: Index.Lang;
}) => {
  const so = { displayCurrency: "sat", fiatRates: null, lang } as const;
  const sats = (n: number) => formatDisplayAmountText(n, so);
  const fiat = (n: number) =>
    isFiatDisplayCurrency(dc) && fr !== null ? fmt(n) : null;
  return {
    sats,
    satParts: (n: number) => formatDisplayAmountParts(n, so),
    btc: (n: number) =>
      formatDisplayAmountText(n, {
        displayCurrency: "btc",
        fiatRates: null,
        lang,
      }),
    fiat,
    exact: (n: number) => {
      const f = fiat(n);
      return f === null ? fmt(n) : `${sats(n)} (${f})`;
    },
  };
};
const LANGS = ["cs", "de", "en", "pt", "sk"] as const;
export type Lang = (typeof LANGS)[number];
export const isLang = (v: OptStr): v is Lang => LANGS.some((l) => l === v);
const LANG_KEY = "linky.lang";
export const readStoredLang = (kv: KV, pref: string): Lang => {
  const s = kv.getItem(LANG_KEY);
  return isLang(s) ? s : defLang(pref);
};
export const storeLang = (kv: KV, lang: Lang) => kv.setItem(LANG_KEY, lang);
export {
  GENERIC_MINT_ICON_DATA_URL,
  getMintIconOverride,
} from "@linky-fit/linkshu";
export interface MintIcon {
  failed: boolean;
  host: string | null;
  origin: string | null;
  url: string | null;
}
export type MintBadgeKind = "default" | "recommended" | "test";
export const FALLBACK_PRODUCTION_MINT_URL = "https://cashu.cz";
export const PRODUCTION_MINTS = [
  FALLBACK_PRODUCTION_MINT_URL,
  "https://mint.minibits.cash/Bitcoin",
  "https://kashu.me",
];
export const CASHU_DEFAULT_MINT_OVERRIDE_STORAGE_KEY =
  "linky.cashu.defaultMintOverride.v1";
export const CASHU_SEEN_MINTS_STORAGE_KEY = "linky.cashu.seenMints.v1";
type MintIn =
  | bigint
  | boolean
  | number
  | { toString(): string }
  | string
  | symbol
  | null
  | undefined;
export const normalizeMintUrl = (v: MintIn) => {
  const s = String(v ?? "")
    .trim()
    .replace(/\/+$/, "");
  if (!s) return "";
  try {
    const u = new URL(s);
    return u.host.toLowerCase() === "mint.minibits.cash"
      ? "https://mint.minibits.cash/Bitcoin"
      : `${u.origin}${u.pathname.replace(/\/+$/, "")}`.replace(/\/+$/, "");
  } catch {
    return s;
  }
};
export const toMintUrl = (v: MintIn) => Lsh.parseMintUrl(normalizeMintUrl(v));
export const getMintOriginAndHost = (mint: MintIn) => {
  const raw = String(mint ?? "").trim();
  if (!raw) return { origin: null, host: null };
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return { origin: u.origin, host: u.host };
  } catch {
    return { origin: null, host: raw };
  }
};
export const isTestMintUrl = (m: MintIn) =>
  Lsh.isTestMintUrl(normalizeMintUrl(m));
export const isHiddenTestMint = (m: OptStr, allow: boolean) =>
  !allow && isTestMintUrl(m);
export const formatMintLabel = (u: string) => u.replace(/^https?:\/\//i, "");
export const fallbackLetterOf = (m: string) =>
  (formatMintLabel(m).match(/[a-z]/i)?.[0] ?? "?").toUpperCase();
export const mintKindBadge = (u: string): MintBadgeKind | null =>
  isTestMintUrl(u)
    ? "test"
    : normalizeMintUrl(u) === FALLBACK_PRODUCTION_MINT_URL
      ? "recommended"
      : null;
export const formatMintHost = (u: string) => {
  const s = formatMintLabel(u);
  try {
    return new URL(u).host || s;
  } catch {
    return s;
  }
};
export const effectiveDefaultMintUrl = (
  stored: string | null,
  allow: boolean,
  main: string,
) =>
  isHiddenTestMint(stored ?? main, allow)
    ? FALLBACK_PRODUCTION_MINT_URL
    : stored;
export const RECEIVE_METHODS = ["cashu", "universal", "lightning"] as const;
type ReceiveMethod = (typeof RECEIVE_METHODS)[number];
const RecvMethodSchema = S.Literals(RECEIVE_METHODS);
export const RECEIVE_METHOD_LABEL_KEYS: Record<ReceiveMethod, Index.I18nKey> = {
  cashu: "topupQrModeCashu",
  universal: "topupQrModeUniversal",
  lightning: "topupQrModeLightning",
};
export const RECEIVE_METHOD_HINT_KEYS: Record<ReceiveMethod, Index.I18nKey> = {
  cashu: "receiveMethodCashuHint",
  universal: "receiveMethodUniversalHint",
  lightning: "receiveMethodLightningHint",
};
export const readKvJson = <A, I>(
  kv: KV,
  k: string,
  sc: S.Codec<A, I>,
  fb: A,
): A => {
  const raw = kv.getItem(k);
  if (!raw) return fb;
  try {
    return O.getOrElse(S.decodeUnknownOption(sc)(JSON.parse(raw)), () => fb);
  } catch {
    return fb;
  }
};
export const writeKvJson = (kv: KV, k: string, v: unknown) => {
  try {
    kv.setItem(k, JSON.stringify(v));
  } catch {
    /* non-serializable */
  }
};
const readInt = (kv: KV, k: string, min: number, fb: number) => {
  const p = Number.parseInt(trimString(kv.getItem(k)), 10);
  return Number.isFinite(p) && p >= min ? p : fb;
};
const flagOn = (kv: KV, k: string) => {
  const s = trimString(kv.getItem(k));
  return !s || s === "1";
};
const legCur = (kv: KV, lang: string): DisplayCurrency =>
  kv.getItem(K_UNIT) === "1" ? "btc" : defCur(lang);
export const getInitialAllowedDisplayCurrencies = (kv: KV, lang: string) => {
  const s = readKvJson(kv, K_ALW, S.NullOr(S.Array(S.String)), null);
  if (s) return normalizeAllowedDisplayCurrencies(s, defCur(lang));
  const leg = parseDisplayCurrency(kv.getItem(K_CUR)) ?? legCur(kv, lang);
  return normalizeAllowedDisplayCurrencies(defAllowed(lang).concat(leg), leg);
};
export const getInitialDisplayCurrency = (kv: KV, lang: string) => {
  const al = getInitialAllowedDisplayCurrencies(kv, lang);
  const s = parseDisplayCurrency(kv.getItem(K_CUR));
  if (s && al.includes(s)) return s;
  const l = legCur(kv, lang);
  return al.includes(l) ? l : (al[0] ?? l);
};
export const getInitialDecimalAmountInputEnabled = (kv: KV) =>
  flagOn(kv, K_DEC);
export const getInitialSeenReceiptsEnabledAtSec = (kv: KV) => {
  const raw = trimString(kv.getItem(K_SEEN));
  if (raw === "0") return null;
  const p = Number(raw);
  return Number.isInteger(p) && p > 0 ? p : nowSeconds();
};
export const getInitialPayWithCashuEnabled = (kv: KV) => flagOn(kv, K_PAY);
export const getInitialReceiveMethod = (kv: KV): ReceiveMethod =>
  O.getOrElse(
    S.decodeUnknownOption(RecvMethodSchema)(trimString(kv.getItem(K_RECV))),
    () => "universal" as const,
  );
export const getInitialShowProfileQrOnTiltEnabled = (kv: KV) =>
  kv.getItem(K_TILT) !== "0";
export const getInitialLightningInvoiceAutoPayLimit = (kv: KV) =>
  readInt(kv, K_LIM, 0, 10_000);
export const getInitialBankPaymentOfferRecipientCount = (fb: number, kv: KV) =>
  readInt(kv, K_BPO_N, 1, fb);
export const getInitialBankPaymentOfferStaggerDelaySec = (fb: number, kv: KV) =>
  readInt(kv, K_BPO_D, 0, fb);
export const getInitialNostrIdentitySource = (kv: KV): "custom" | "derived" =>
  trimString(kv.getItem(K_SRC)) === "custom" ? "custom" : "derived";
export const getInitialNostrIdentitySwitchedAtSec = (kv: KV) =>
  readInt(kv, K_SW, 1, 0) || null;
const REC_KEY = "linky.recommendedRelays.v1";
export const RecommendedRelayLists = S.Struct({
  nostr: S.Array(S.String),
  evolu: S.Array(S.String),
});
const StoredRecRelays = S.Struct({
  ...RecommendedRelayLists.fields,
  retiredNostr: S.Array(S.String),
});
type RecRelays = typeof StoredRecRelays.Type;
export const loadRecommendedRelays = (
  kv: KV,
  b: typeof RecommendedRelayLists.Type,
): RecRelays =>
  readKvJson(kv, REC_KEY, StoredRecRelays, { ...b, retiredNostr: [] });
export const saveRecommendedRelays = (kv: KV, r: RecRelays) =>
  writeKvJson(kv, REC_KEY, r);
export const withFetchedRecommendedRelays = (
  prev: RecRelays,
  f: typeof RecommendedRelayLists.Type,
): RecRelays => {
  const keep = new Set(f.nostr);
  return {
    ...f,
    retiredNostr: [...new Set([...prev.retiredNostr, ...prev.nostr])].filter(
      (u) => !keep.has(u),
    ),
  };
};
export interface NostrRelayConfig {
  readonly allowInsecureLocalhostRelays: boolean;
  readonly pinnedRelays: Arr<string>;
  readonly searchRelays: Arr<string>;
}
const DEF_SEARCH = ["wss://search.nos.today", "wss://nostr.wine"];
const R_PFX = "linky.nostr_relays.v1";
const CachedRelays = S.Struct({
  relayUrls: S.Array(S.String),
  relaysUpdatedAt: S.NullOr(S.Number),
  dmRelaysUpdatedAt: S.NullOr(S.Number),
});
type CachedR = typeof CachedRelays.Type;
export const relayIdentity = (u: string) => new URL(u).href;
export const makeNostrRelays = ({
  allowInsecureLocalhostRelays: allowHttp,
  pinnedRelays,
  searchRelays,
}: NostrRelayConfig) => {
  const isRelayUrl = (v: string): v is Lstr.RelayUrl =>
    isRelay(v) && (new URL(v).protocol === "wss:" || allowHttp);
  const envR = [...new Set(pinnedRelays.filter(isRelayUrl))];
  const envS = [...new Set(searchRelays.filter(isRelayUrl))];
  const recNostr = (r: RecRelays) =>
    envR.length ? envR : r.nostr.filter(isRelayUrl);
  return {
    isRelayUrl,
    recommendedNostrRelays: recNostr,
    searchRelays: envS.length ? envS : DEF_SEARCH.filter(isRelayUrl),
    isRecommendedNostrRelay: (u: string, r: RecRelays) =>
      isRelayUrl(u) &&
      recNostr(r).some((x) => relayIdentity(x) === relayIdentity(u)),
    withRecommendedNostrRelays: (us: Arr<string>, r: RecRelays) => {
      const ret = new Set(
        (envR.length ? [] : r.retiredNostr.filter(isRelayUrl)).map(
          relayIdentity,
        ),
      );
      const seen = new Set<string>();
      return [
        ...recNostr(r),
        ...us.filter((u) => isRelayUrl(u) && !ret.has(relayIdentity(u))),
      ].filter((u) => {
        const k = relayIdentity(u);
        return seen.has(k) ? false : (seen.add(k), true);
      });
    },
    loadCachedRelayLists: (kv: KVP, pk: string): CachedR | null => {
      const c = readKvJson(kv, `${R_PFX}.${pk}`, S.NullOr(CachedRelays), null);
      const relayUrls = c ? [...new Set(c.relayUrls.filter(isRelayUrl))] : [];
      return c && relayUrls.length ? { ...c, relayUrls } : null;
    },
    saveCachedRelayLists: (kv: KVP, pk: string, l: CachedR) =>
      writeKvJson(kv, `${R_PFX}.${pk}`, {
        ...l,
        relayUrls: l.relayUrls.filter(isRelayUrl),
      }),
  };
};
const eKey = (k: string, t: string) =>
  `${k}.${bytesToHex(sha256(utf8ToBytes(t)))}`;
export const readClaimInbox = (kv: KVP, k: string): Arr<string> =>
  kv
    .keys()
    .filter((x) => x.startsWith(`${k}.`))
    .flatMap((x) => kv.getItem(x) || []);
export const addToClaimInbox = (kv: KVP, k: string, toks: Arr<string>) =>
  toks.filter((t) => !kv.trySetItem(eKey(k, t), t));
export const removeFromClaimInbox = (kv: KVP, k: string, t: string) =>
  kv.removeItem(eKey(k, t));
export const extractUniqueClaimTokens = (v: JsonValue) => {
  const root = asRecord(v);
  if (!root || root.error) return [];
  const data = asRecord(root.data);
  const raw = [
    data?.token ?? root.token,
    ...(Array.isArray(data?.tokens) ? data.tokens : []),
  ];
  return [...new Set(raw.map((x) => String(x ?? "").trim()).filter(Boolean))];
};
export const OWN_LIGHTNING_ADDRESS_DOMAIN = "linky.fit";
const U_TAKEN = "This username is already taken";
const U_SET = "Username already set";
const FINAL_MSG = new Set([U_TAKEN, "Invalid payment token", "Forbidden!"]);
type UNameIssue = "empty" | "invalid_format" | "too_short";
export interface OwnLightningClaimAvailableResult {
  invoice: Lsh.PayableLightningInvoice;
  kind: "available";
  lightningAddress: string;
  paymentToken: string;
  username: string;
}
export interface OwnLightningAddressInputCandidate {
  issue: UNameIssue | null;
  lightningAddress: string;
  username: string;
}
type Nip98Fn = (
  url: string,
  method: string,
  payload?: Record<string, string>,
) => Promise<string>;
const apiJson = async (
  a: {
    makeNip98AuthHeader: Nip98Fn;
    serverBaseUrl: string;
    signal?: AbortSignal;
  },
  path: string,
  method: "GET" | "PUT",
  payload?: Record<string, string>,
) => {
  const url = `${a.serverBaseUrl.replace(/\/+$/, "")}${path}`;
  const ac = new AbortController();
  const ab = () => ac.abort();
  a.signal?.addEventListener("abort", ab);
  const t = setTimeout(ab, 15_000);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: await a.makeNip98AuthHeader(url, method, payload),
        ...(payload ? { "Content-Type": "application/json" } : {}),
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
      signal: ac.signal,
    });
    const root = await response.json().then(asRecord, () => null);
    return { response, root };
  } finally {
    clearTimeout(t);
    a.signal?.removeEventListener("abort", ab);
  }
};
const normUser = (v: string) => v.trim().toLowerCase();
const userIssue = (v: string): UNameIssue | null => {
  const u = normUser(v);
  return !u
    ? "empty"
    : u.length < 3
      ? "too_short"
      : /^(?!npub1)[a-z0-9]+$/i.test(u)
        ? null
        : "invalid_format";
};
const addrOf = (v: string) => {
  const u = normUser(v);
  return u ? `${u}@${OWN_LIGHTNING_ADDRESS_DOMAIN}` : "";
};
export const getOwnLightningAddressInputCandidate = (
  v: string,
): OwnLightningAddressInputCandidate | null => {
  const s = v.trim();
  if (!s) return null;
  const at = s.indexOf("@");
  if (
    at >= 0 &&
    (at !== s.lastIndexOf("@") ||
      s
        .slice(at + 1)
        .trim()
        .toLowerCase() !== OWN_LIGHTNING_ADDRESS_DOMAIN)
  )
    return null;
  const u = normUser(at >= 0 ? s.slice(0, at) : s);
  return { issue: userIssue(u), lightningAddress: addrOf(u), username: u };
};
export const requestOwnLightningAddressClaimPreview = async (a: {
  makeNip98AuthHeader: Nip98Fn;
  serverBaseUrl: string;
  signal?: AbortSignal;
  username: string;
}): Promise<
  | OwnLightningClaimAvailableResult
  | { kind: "already_set" | "error" | "taken"; message: string }
  | { kind: "invalid"; issue: UNameIssue }
> => {
  const u = normUser(a.username);
  const issue = userIssue(u);
  if (issue) return { kind: "invalid", issue };
  try {
    const { response: r, root } = await apiJson(
      a,
      "/api/v1/info/username",
      "PUT",
      {
        username: u,
      },
    );
    const message = asNonEmptyString(root?.message) ?? `HTTP ${r.status}`;
    if (r.status === 402 || message === "Payment required") {
      const d = asRecord(root?.data);
      const [pt, pr] = [
        asNonEmptyString(d?.paymentToken),
        asNonEmptyString(d?.paymentRequest),
      ];
      if (!pt || !pr) return { kind: "error", message };
      const inv = Lsh.getPayableLightningInvoice(pr);
      return !inv || inv.expiresAtSec <= nowSeconds()
        ? { kind: "error", message: "Invalid or expired payment invoice" }
        : {
            invoice: inv,
            kind: "available",
            lightningAddress: addrOf(u),
            paymentToken: pt,
            username: u,
          };
    }
    return message === U_TAKEN
      ? { kind: "taken", message }
      : message === U_SET
        ? { kind: "already_set", message }
        : message === "Invalid username"
          ? { kind: "invalid", issue: "invalid_format" }
          : { kind: "error", message };
  } catch (e) {
    return {
      kind: "error",
      message: getUnknownErrorMessage(e, "Username check failed"),
    };
  }
};
const finalizeClaim = async (a: {
  makeNip98AuthHeader: Nip98Fn;
  paymentToken: string;
  serverBaseUrl: string;
  username: string;
}) => {
  const u = normUser(a.username);
  const pt = a.paymentToken.trim();
  if (userIssue(u) || !pt)
    return { kind: "error" as const, message: "Missing claim data" };
  try {
    const { response: r, root } = await apiJson(
      a,
      "/api/v1/info/username",
      "PUT",
      {
        paymentToken: pt,
        username: u,
      },
    );
    const message = asNonEmptyString(root?.message) ?? `HTTP ${r.status}`;
    if (r.ok && root?.error === false) return { kind: "success" as const };
    if (message === U_SET) return { kind: "already_set" as const };
    return r.status === 402 || message === "Invoice unpaid..."
      ? { kind: "unpaid" as const, message }
      : { kind: "error" as const, message };
  } catch (e) {
    return {
      kind: "error" as const,
      message: getUnknownErrorMessage(e, "Username claim failed"),
    };
  }
};
export const isInvoiceCertainlyUnpaid = (
  ms: Arr<{ readonly status: string }>,
) => !ms.some(({ status: s }) => s === "paid" || s === "pending");
export const isInvoicePaid = (ms: Arr<{ readonly status: string }>) =>
  ms.some(({ status: s }) => s === "paid");
const fetchOwnUsername = async (a: {
  makeNip98AuthHeader: Nip98Fn;
  serverBaseUrl: string;
}) => {
  try {
    const { response: r, root } = await apiJson(a, "/api/v1/info", "GET");
    if (!r.ok || !root || !("username" in root)) return undefined;
    return root.username === null
      ? null
      : asNonEmptyString(root.username)?.toLowerCase();
  } catch {
    return undefined;
  }
};
export type OwnAddressClaimStep =
  | { readonly kind: "keep"; readonly claim: PendingOwnAddressClaim }
  | { readonly kind: "done" }
  | { readonly kind: "lost"; readonly reason: string };
type ClaimDeps = {
  readonly makeNip98AuthHeader: Nip98Fn;
  readonly serverBaseUrl: string;
  readonly walletPaid: (invoice: string) => Promise<boolean>;
  readonly ensureProfileNames: (lightningAddress: string) => Promise<boolean>;
};
export const advanceOwnAddressClaim = async (
  c: PendingOwnAddressClaim,
  d: ClaimDeps,
): Promise<OwnAddressClaimStep> => {
  if (c.phase === "claiming") {
    const r = await finalizeClaim({
      ...d,
      paymentToken: c.paymentToken,
      username: c.username,
    });
    let ref: string | null | undefined;
    if (r.kind === "success") ref = null;
    else if (r.kind === "already_set") {
      const own = await fetchOwnUsername(d);
      ref = own === undefined ? undefined : own === c.username ? null : U_SET;
    } else if (r.kind === "error" && FINAL_MSG.has(r.message)) ref = r.message;
    if (ref === undefined) return { kind: "keep", claim: c };
    if (ref !== null)
      return (await d.walletPaid(c.invoice))
        ? { kind: "lost", reason: ref }
        : { kind: "keep", claim: { ...c, refusal: ref } };
  }
  return (await d.ensureProfileNames(c.lightningAddress))
    ? { kind: "done" }
    : {
        kind: "keep",
        claim: {
          phase: "named",
          username: c.username,
          lightningAddress: c.lightningAddress,
        },
      };
};
export const purchaseOwnLightningAddressClaim = async (a: {
  availableBalanceSat: number;
  isStillOffered: () => boolean;
  makeNip98AuthHeader: Nip98Fn;
  payLightningInvoiceWithCashu: (
    inv: string,
  ) => Promise<LightningInvoicePayment>;
  preview: OwnLightningClaimAvailableResult;
  rememberClaim: (c: PendingOwnAddressClaim | null) => boolean;
  serverBaseUrl: string;
}): Promise<
  | { readonly kind: "started" | "cancelled" }
  | {
      readonly kind: "refused";
      readonly reason:
        | "checkFailed"
        | "alreadySet"
        | "invoice"
        | "balance"
        | "storage";
    }
> => {
  const { paymentToken, username, lightningAddress } = a.preview;
  const inv = Lsh.getPayableLightningInvoice(a.preview.invoice.invoice);
  if (
    !inv ||
    inv.expiresAtSec <= nowSeconds() ||
    inv.amountSat !== a.preview.invoice.amountSat
  )
    return { kind: "refused", reason: "invoice" };
  if (
    !Number.isFinite(a.availableBalanceSat) ||
    inv.amountSat > a.availableBalanceSat
  )
    return { kind: "refused", reason: "balance" };
  const own = await fetchOwnUsername(a);
  if (own === undefined) return { kind: "refused", reason: "checkFailed" };
  if (!a.isStillOffered()) return { kind: "cancelled" };
  if (own === username)
    return a.rememberClaim({ phase: "named", username, lightningAddress })
      ? { kind: "started" }
      : { kind: "refused", reason: "storage" };
  if (own !== null) return { kind: "refused", reason: "alreadySet" };
  if (
    !a.rememberClaim({
      phase: "claiming",
      username,
      lightningAddress,
      paymentToken,
      invoice: inv.invoice,
    })
  )
    return { kind: "refused", reason: "storage" };
  const pay = await a
    .payLightningInvoiceWithCashu(inv.invoice)
    .catch((): LightningInvoicePayment => "unknown");
  if (pay !== "notSent") return { kind: "started" };
  a.rememberClaim(null);
  return { kind: "cancelled" };
};
export const parseNpubCashProfileInfo = (v: JsonValue) => {
  const u = asRecord(asRecord(asRecord(v)?.data)?.user);
  const name = normUser(asNonEmptyString(u?.name) ?? "");
  return {
    mintUrl: asNonEmptyString(u?.mintUrl),
    ownedLightningAddresses: name ? [addrOf(name)] : [],
  };
};
export type JsonRecord = S.MutableJsonObject;
export type JsonValue = S.MutableJson;
export const JsonValue = S.MutableJson;
export const fetchOwnedLightningAddress = async (
  base: string,
  sk: Lstr.NostrSecretKey,
) => {
  const url = `${base}/api/v2/user/info`;
  const r = await fetch(url, {
    headers: {
      Authorization: Lstr.makeNip98AuthHeader(
        { url, method: "GET" },
        sk,
        Lstr.UnixSeconds.make(nowSeconds()),
      ),
    },
    signal: AbortSignal.timeout(NPUB_CASH_REQUEST_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`npub.cash info: HTTP ${r.status}`);
  return (
    parseNpubCashProfileInfo(S.decodeUnknownSync(JsonValue)(await r.json()))
      .ownedLightningAddresses[0] ?? null
  );
};
export interface UpstreamPaidQuote {
  readonly quoteId: string;
  readonly mint: string;
  readonly amountSat: number;
  readonly invoice: string;
  readonly paidAt: number;
  readonly expiresAt: number | null;
  readonly locked: boolean;
}
const PAGE_SIZE = 50;
export const UPSTREAM_QUOTE_LOOKBACK_SEC = 600;
const posInt = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
const parseQuote = (v: JsonValue): UpstreamPaidQuote | null => {
  const q = asRecord(v);
  if (!q || q.state !== "PAID") return null;
  const quoteId = trimString(q.quoteId);
  const mint = trimString(q.mintUrl).replace(/\/+$/, "");
  const amountSat = posInt(q.amount);
  const invoice = trimString(q.request);
  const paidAt = posInt(q.paidAt);
  return quoteId &&
    isHttpUrl(mint) &&
    amountSat !== null &&
    invoice.toLowerCase().startsWith("ln") &&
    paidAt !== null
    ? {
        quoteId,
        mint,
        amountSat,
        invoice,
        paidAt,
        expiresAt: posInt(q.expiresAt),
        locked: q.locked === true,
      }
    : null;
};
export const parseUpstreamQuotesPage = (json: JsonValue) => {
  const root = asRecord(json);
  const list = root && !root.error ? asRecord(root.data)?.quotes : null;
  if (!Array.isArray(list)) return null;
  const total = asRecord(root?.metadata)?.total;
  return {
    paid: list.flatMap((i) => {
      const q = parseQuote(i);
      return q ? [q] : [];
    }),
    count: list.length,
    total: typeof total === "number" ? total : null,
  };
};
export const upstreamQuotesRequest = (
  base: string,
  since: number | null,
  offset: number,
) => {
  const signUrl = `${base}/api/v2/wallet/quotes`;
  const ps = new URLSearchParams({
    limit: String(PAGE_SIZE),
    offset: String(offset),
    ...(since === null ? {} : { since: String(since) }),
  });
  return { signUrl, url: `${signUrl}?${ps}` };
};
export const listUpstreamPaidQuotes = async (a: {
  baseUrl: string;
  since: number | null;
  offset: number;
  makeNip98AuthHeader: (url: string, method: string) => Promise<string>;
}) => {
  const paid: UpstreamPaidQuote[] = [];
  let offset = a.offset;
  for (let p = 0; p < 20; p += 1) {
    const req = upstreamQuotesRequest(a.baseUrl, a.since, offset);
    const res = await fetch(req.url, {
      method: "GET",
      headers: {
        Authorization: await a.makeNip98AuthHeader(req.signUrl, "GET"),
      },
      signal: AbortSignal.timeout(NPUB_CASH_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const pg = parseUpstreamQuotesPage(
      S.decodeUnknownSync(JsonValue)(await res.json()),
    );
    if (!pg) return null;
    paid.push(...pg.paid);
    offset += pg.count;
    if (pg.count < PAGE_SIZE || (pg.total !== null && offset >= pg.total))
      return { paid, nextOffset: null };
  }
  return { paid, nextOffset: offset };
};
type SettledQ = { readonly quoteId: string; readonly paidAt: number };
type QLedger = {
  readonly since: number | null;
  readonly offset: number;
  readonly settled: Arr<SettledQ>;
};
export const EMPTY_UPSTREAM_QUOTE_LEDGER: QLedger = {
  since: null,
  offset: 0,
  settled: [],
};
export const parseUpstreamQuoteLedger = (raw: string | null): QLedger => {
  if (!raw) return EMPTY_UPSTREAM_QUOTE_LEDGER;
  try {
    const p = asRecord(JSON.parse(raw));
    if (!p) return EMPTY_UPSTREAM_QUOTE_LEDGER;
    const settled = Array.isArray(p.settled)
      ? p.settled.flatMap((e) => {
          const r = asRecord(e);
          const [quoteId, paidAt] = [trimString(r?.quoteId), posInt(r?.paidAt)];
          return quoteId && paidAt !== null ? [{ quoteId, paidAt }] : [];
        })
      : [];
    return { since: posInt(p.since), offset: posInt(p.offset) ?? 0, settled };
  } catch {
    return EMPTY_UPSTREAM_QUOTE_LEDGER;
  }
};
export const isUpstreamQuoteSettled = (l: QLedger, id: string) =>
  l.settled.some((e) => e.quoteId === id);
export const settleUpstreamQuotes = (
  l: QLedger,
  settled: Arr<SettledQ>,
  nextOffset: number | null,
  unresolved: boolean,
): QLedger => {
  const all = [...l.settled, ...settled];
  const newest = Math.max(
    l.since === null ? 0 : l.since + UPSTREAM_QUOTE_LOOKBACK_SEC,
    ...all.map((e) => e.paidAt),
  );
  const since =
    !unresolved && nextOffset === null && newest > 0
      ? newest - UPSTREAM_QUOTE_LOOKBACK_SEC
      : l.since;
  return {
    since,
    offset: unresolved ? l.offset : (nextOffset ?? 0),
    settled: all.filter((e) => since === null || e.paidAt > since).slice(-1000),
  };
};
export const optimizeCaseInsensitiveQrPayload = (p: string) => {
  const u = p.toUpperCase();
  return /^[0-9A-Z $%*+\-./:]+$/.test(u) ? u : p;
};
const digestByKey = boundedMemo((k: string) => {
  const i = k.indexOf("\0");
  return bytesToHex(
    hmac(sha256, utf8ToBytes(k.slice(0, i)), utf8ToBytes(k.slice(i + 1))),
  ).slice(0, 16);
}, 10_000);
export const saltedDigest = (v: string, salt: string) =>
  digestByKey(`${salt}\0${v}`);
export const makeDigestSalt = () => bytesToHex(randomBytes(16));
export const UnknownRecord = S.Record(S.String, S.Unknown);
export const NonBlankString = S.String.check(
  S.makeFilter((v) => v.trim() !== ""),
);
export const PositiveFiniteNumber = S.Finite.check(S.isGreaterThan(0));
const SLIP39_WORDS =
  "academic acid acne acquire acrobat activity actress adapt adequate adjust admit adorn adult advance advocate afraid again agency agree aide aircraft airline airport ajar alarm album alcohol alien alive alpha already alto aluminum always amazing ambition amount amuse analysis anatomy ancestor ancient angel angry animal answer antenna anxiety apart aquatic arcade arena argue armed artist artwork aspect auction august aunt average aviation avoid award away axis axle beam beard beaver become bedroom behavior being believe belong benefit best beyond bike biology birthday bishop black blanket blessing blimp blind blue body bolt boring born both boundary bracelet branch brave breathe briefing broken brother browser bucket budget building bulb bulge bumpy bundle burden burning busy buyer cage calcium camera campus canyon capacity capital capture carbon cards careful cargo carpet carve category cause ceiling center ceramic champion change charity check chemical chest chew chubby cinema civil class clay cleanup client climate clinic clock clogs closet clothes club cluster coal coastal coding column company corner costume counter course cover cowboy cradle craft crazy credit cricket criminal crisis critical crowd crucial crunch crush crystal cubic cultural curious curly custody cylinder daisy damage dance darkness database daughter deadline deal debris debut decent decision declare decorate decrease deliver demand density deny depart depend depict deploy describe desert desire desktop destroy detailed detect device devote diagnose dictate diet dilemma diminish dining diploma disaster discuss disease dish dismiss display distance dive divorce document domain domestic dominant dough downtown dragon dramatic dream dress drift drink drove drug dryer duckling duke duration dwarf dynamic early earth easel easy echo eclipse ecology edge editor educate either elbow elder election elegant element elephant elevator elite else email emerald emission emperor emphasis employer empty ending endless endorse enemy energy enforce engage enjoy enlarge entrance envelope envy epidemic episode equation equip eraser erode escape estate estimate evaluate evening evidence evil evoke exact example exceed exchange exclude excuse execute exercise exhaust exotic expand expect explain express extend extra eyebrow facility fact failure faint fake false family famous fancy fangs fantasy fatal fatigue favorite fawn fiber fiction filter finance findings finger firefly firm fiscal fishing fitness flame flash flavor flea flexible flip float floral fluff focus forbid force forecast forget formal fortune forward founder fraction fragment frequent freshman friar fridge friendly frost froth frozen fumes funding furl fused galaxy game garbage garden garlic gasoline gather general genius genre genuine geology gesture glad glance glasses glen glimpse goat golden graduate grant grasp gravity gray greatest grief grill grin grocery gross group grownup grumpy guard guest guilt guitar gums hairy hamster hand hanger harvest have havoc hawk hazard headset health hearing heat helpful herald herd hesitate hobo holiday holy home hormone hospital hour huge human humidity hunting husband hush husky hybrid idea identify idle image impact imply improve impulse include income increase index indicate industry infant inform inherit injury inmate insect inside install intend intimate invasion involve iris island isolate item ivory jacket jerky jewelry join judicial juice jump junction junior junk jury justice kernel keyboard kidney kind kitchen knife knit laden ladle ladybug lair lamp language large laser laundry lawsuit leader leaf learn leaves lecture legal legend legs lend length level liberty library license lift likely lilac lily lips liquid listen literary living lizard loan lobe location losing loud loyalty luck lunar lunch lungs luxury lying lyrics machine magazine maiden mailman main makeup making mama manager mandate mansion manual marathon march market marvel mason material math maximum mayor meaning medal medical member memory mental merchant merit method metric midst mild military mineral minister miracle mixed mixture mobile modern modify moisture moment morning mortgage mother mountain mouse move much mule multiple muscle museum music mustang nail national necklace negative nervous network news nuclear numb numerous nylon oasis obesity object observe obtain ocean often olympic omit oral orange orbit order ordinary organize ounce oven overall owner paces pacific package paid painting pajamas pancake pants papa paper parcel parking party patent patrol payment payroll peaceful peanut peasant pecan penalty pencil percent perfect permit petition phantom pharmacy photo phrase physics pickup picture piece pile pink pipeline pistol pitch plains plan plastic platform playoff pleasure plot plunge practice prayer preach predator pregnant premium prepare presence prevent priest primary priority prisoner privacy prize problem process profile program promise prospect provide prune public pulse pumps punish puny pupal purchase purple python quantity quarter quick quiet race racism radar railroad rainbow raisin random ranked rapids raspy reaction realize rebound rebuild recall receiver recover regret regular reject relate remember remind remove render repair repeat replace require rescue research resident response result retailer retreat reunion revenue review reward rhyme rhythm rich rival river robin rocky romantic romp roster round royal ruin ruler rumor sack safari salary salon salt satisfy satoshi saver says scandal scared scatter scene scholar science scout scramble screw script scroll seafood season secret security segment senior shadow shaft shame shaped sharp shelter sheriff short should shrimp sidewalk silent silver similar simple single sister skin skunk slap slavery sled slice slim slow slush smart smear smell smirk smith smoking smug snake snapshot sniff society software soldier solution soul source space spark speak species spelling spend spew spider spill spine spirit spit spray sprinkle square squeeze stadium staff standard starting station stay steady step stick stilt story strategy strike style subject submit sugar suitable sunlight superior surface surprise survive sweater swimming swing switch symbolic sympathy syndrome system tackle tactics tadpole talent task taste taught taxi teacher teammate teaspoon temple tenant tendency tension terminal testify texture thank that theater theory therapy thorn threaten thumb thunder ticket tidy timber timely ting tofu together tolerate total toxic tracks traffic training transfer trash traveler treat trend trial tricycle trip triumph trouble true trust twice twin type typical ugly ultimate umbrella uncover undergo unfair unfold unhappy union universe unkind unknown unusual unwrap upgrade upstairs username usher usual valid valuable vampire vanish various vegan velvet venture verdict verify very veteran vexed victim video view vintage violence viral visitor visual vitamins vocal voice volume voter voting walnut warmth warn watch wavy wealthy weapon webcam welcome welfare western width wildlife window wine wireless wisdom withdraw wits wolf woman work worthy wrap wrist writing wrote year yelp yield yoga zero".split(
    " ",
  );
export const SLIP39_WORD_COUNT = 20;
const SLIP39_SET = new Set(SLIP39_WORDS);
const splitSlip = (v: string) =>
  v
    .toLowerCase()
    .trim()
    .split(/[\s,;]+/)
    .filter(Boolean);
export const normalizeSlip39Input = (v: string) => splitSlip(v).join(" ");
export const emptySlip39Words = (): Arr<string> =>
  Array.from({ length: SLIP39_WORD_COUNT }, () => "");
export const slip39WordsToInput = (ws: Arr<string>) =>
  ws.filter(Boolean).join(" ");
export const fillSlip39Words = (ws: Arr<string>, idx: number, v: string) => {
  const toks = splitSlip(v);
  const next = [...ws];
  if (!toks.length) {
    next[idx] = "";
    return { nextIndex: idx, overflow: 0, words: next };
  }
  const n = Math.min(toks.length, SLIP39_WORD_COUNT - idx);
  for (let i = 0; i < n; i += 1) next[idx + i] = toks[i]!;
  return {
    nextIndex:
      toks.length > 1 || /[\s,;]$/.test(v)
        ? Math.min(idx + n, SLIP39_WORD_COUNT - 1)
        : idx,
    overflow: toks.length - n,
    words: next,
  };
};
export const analyzeSlip39Words = (ws: Arr<string>, active: number | null) => {
  const aw = active === null ? "" : (ws[active] ?? "");
  const suggestions =
    aw && !SLIP39_SET.has(aw)
      ? SLIP39_WORDS.filter((w) => w.startsWith(aw)).slice(0, 6)
      : [];
  return {
    filledCount: ws.filter(Boolean).length,
    invalidIndexes: ws.flatMap((w, i) =>
      !w || SLIP39_SET.has(w) || (i === active && suggestions.length)
        ? []
        : [i],
    ),
    isComplete:
      ws.length === SLIP39_WORD_COUNT && ws.every((w) => SLIP39_SET.has(w)),
    suggestions,
  };
};
const pendingOwners = new Map<
  string,
  {
    readonly index: number;
    readonly resolve: (m: string | null) => void;
    readonly role: Ident.OwnerRole;
  }[]
>();
let lastRec: {
  readonly raw: string;
  readonly ms: Promise<Ident.MasterSecret>;
} | null = null;
const recoverMaster = (raw: string) =>
  (lastRec?.raw === raw
    ? lastRec
    : (lastRec = {
        raw,
        ms: E.runPromise(
          Ident.parseSlip39Share(raw).pipe(
            E.flatMap(Ident.recoverMasterSecretFromSlip39Share),
          ),
        ),
      })
  ).ms;
const withMaster = <A>(
  raw: string,
  fn: (ms: Ident.MasterSecret) => E.Effect<A, unknown>,
) =>
  recoverMaster(raw)
    .then((ms) => E.runPromise(fn(ms)))
    .catch(() => null);
export const forgetRecoveredMasterSecret = () => {
  lastRec = null;
};
export const deriveNostrKeysFromSlip39 = (raw: string) =>
  withMaster(raw, (ms) =>
    E.map(
      E.provide(
        Ident.IdentityProvider,
        Layer.provide(
          Ident.IdentityProvider.layer,
          Layer.succeed(Ident.MasterSecretProvider, ms),
        ),
      ),
      (id) => ({
        npub: Lstr.encodeNpub(id.nostrPublicKey),
        nsec: Lstr.encodeNsec(id.nostrSigningKey),
      }),
    ),
  );
export const createSlip39Seed = () =>
  E.runPromise(Ident.createSlip39Share()).catch(() => null);
export const deriveCashuBip85MnemonicFromSlip39 = (raw: string) =>
  withMaster(raw, Ident.deriveCashuMnemonicFromMasterSecret);
export const deriveEvoluOwnerMnemonicsFromSlip39 = (
  raw: string,
  reqs: Arr<{ readonly index?: number; readonly role: Ident.OwnerRole }>,
) =>
  withMaster(raw, (ms) =>
    E.forEach(reqs, (r) =>
      E.map(Ident.parseOwnerLaneIndex(r.index ?? 0), (index) => ({
        index,
        role: r.role,
      })),
    ).pipe(E.flatMap((p) => Ident.deriveOwnerMnemonicsFromMasterSecret(ms, p))),
  );
export const deriveEvoluOwnerMnemonicFromSlip39 = (
  raw: string,
  role: Ident.OwnerRole,
  index = 0,
) =>
  new Promise<string | null>((resolve) => {
    const p = pendingOwners.get(raw);
    const req = { index, resolve, role };
    if (p) {
      p.push(req);
      return;
    }
    pendingOwners.set(raw, [req]);
    globalThis.queueMicrotask(() => {
      const b = pendingOwners.get(raw);
      if (!b) return;
      pendingOwners.delete(raw);
      void deriveEvoluOwnerMnemonicsFromSlip39(
        raw,
        b.map(({ index: i, role: r }) => ({ index: i, role: r })),
      ).then((ms) => b.forEach((e, i) => e.resolve(ms?.[i] ?? null)));
    });
  });
export const shallowEqual = <T extends object>(a: T, b: T) => {
  if (a === b) return true;
  let ac = 0;
  for (const k in a) {
    ac += 1;
    if (!Object.is(a[k], b[k])) return false;
  }
  let bc = 0;
  for (const k in b) if (Object.hasOwn(b, k)) bc += 1;
  return ac === bc;
};
export const sameItems = <T>(a: Arr<T>, b: Arr<T>) =>
  a === b || (a.length === b.length && a.every((x, i) => x === b[i]));
export const keepUnchangedRows = <T extends { readonly id: string }>(
  prev: T[] | undefined,
  next: T[],
): T[] => {
  if (!prev) return next;
  if (sameItems(prev, next)) return prev;
  const byId = new Map(prev.map((r) => [r.id, r]));
  let same = prev.length === next.length;
  const out = next.map((r, i) => {
    const b = byId.get(r.id);
    const c = b !== undefined && (b === r || shallowEqual(b, r)) ? b : r;
    if (same && prev[i] !== c) same = false;
    return c;
  });
  return same ? prev : out;
};
export const keepUnchangedLists = <K, T>(
  prev: ReadonlyMap<K, T[]> | undefined,
  next: Map<K, T[]>,
): ReadonlyMap<K, T[]> => {
  if (!prev) return next;
  let ch = prev.size !== next.size;
  for (const [k, l] of next) {
    const b = prev.get(k);
    if (b && sameItems(b, l)) next.set(k, b);
    else ch = true;
  }
  return ch ? next : prev;
};
export const keepUnchangedSet = <T>(
  prev: ReadonlySet<T> | undefined,
  next: Set<T>,
): ReadonlySet<T> => {
  if (!prev || prev.size !== next.size) return next;
  for (const v of next) if (!prev.has(v)) return next;
  return prev;
};
export const keepUnchangedMap = <K, V>(
  prev: ReadonlyMap<K, V> | undefined,
  next: Map<K, V>,
): ReadonlyMap<K, V> => {
  if (!prev || prev.size !== next.size) return next;
  for (const [k, v] of next)
    if (!prev.has(k) || !Object.is(prev.get(k), v)) return next;
  return prev;
};
export type PaymentStatus = "declined" | "error" | "ok";
export type PaymentMethod =
  | "cashu_chat"
  | "cashu_receive"
  | "cashu_restore"
  | "lightning_address"
  | "lightning_invoice"
  | "unknown";
export type PaymentPhase =
  | "complete"
  | "invoice_fetch"
  | "melt"
  | "publish"
  | "receive"
  | "restore"
  | "swap"
  | "unknown";
export interface LocalPaymentEvent {
  amount: number | null;
  contactId: string | null;
  createdAtSec: number;
  direction: "in" | "out";
  error: string | null;
  fee: number | null;
  id: string;
  method?: PaymentMethod | null;
  mint: string | null;
  phase?: PaymentPhase | null;
  status: PaymentStatus;
  unit: string | null;
}
export interface LoggedPaymentEventParams {
  amount?: number | null;
  contactId?: ContactId | string | null;
  details?: JsonValue | null;
  direction: "in" | "out";
  error?: string | null;
  fee?: number | null;
  method?: PaymentMethod | null;
  mint?: string | null;
  note?: string | null;
  phase?: PaymentPhase | null;
  status: "ok";
  transactionId: TransactionId;
  unit?: string | null;
}
export interface LocalNostrMessage {
  clientId?: string;
  contactId: string;
  content: string;
  createdAt?: string;
  createdAtSec: number;
  deletedAtSec?: number | null;
  direction: "in" | "out";
  editedAtSec?: number | null;
  editedFromId?: string | null;
  id: string;
  isEdited?: boolean;
  localOnly?: boolean;
  originalContent?: string | null;
  pubkey: string;
  replyToContent?: string | null;
  replyToId?: string | null;
  rootMessageId?: string | null;
  rumorId: string | null;
  status?: "sent" | "pending";
  wrapId: string;
}
export interface LocalNostrReaction {
  clientId?: string;
  createdAtSec: number;
  emoji: string;
  id: string;
  messageId: string;
  reactorPubkey: string;
  status?: "sent" | "pending";
  wrapId: string;
}
export type PaymentLogData = Record<string, JsonValue>;
type DispVal<T> = T extends string ? string : T extends number ? number : T;
export type ContactRowLike = {
  [K in keyof ContactWithChatState]?: DispVal<ContactWithChatState[K]> | null;
} & { isUnknownContact?: boolean };
export interface ProxyPaymentPayerContact {
  contact: ContactRowLike;
  currencies: ProfileStatusCurrency[];
  pictureUrl: string | null;
}
export type ContactIdentityRowLike = Pick<ContactRowLike, "id" | "npub"> & {
  unknownPubkeyHex?: string | null;
};
export type ContactNameRowLike = Pick<
  ContactRowLike,
  "archivedAtSec" | "createdAt" | "id" | "isUnknownContact" | "name"
>;
export type ContactPayRowLike = Pick<
  ContactRowLike,
  "id" | "lnAddress" | "name"
>;
export interface RouteWithOptionalId {
  id?: ContactId | string | null | undefined;
  kind: string;
  offerId?: string;
}
export interface LocalMintInfoRow {
  feesJson?: OptStr;
  firstSeenAtSec?: number | null | undefined;
  id: string;
  infoJson?: OptStr;
  isDeleted?: OptB;
  lastCheckedAtSec?: number | null | undefined;
  lastSeenAtSec?: number | null | undefined;
  supportsMpp?: OptB;
  url: string;
}
export type ContactsGuideKey =
  | "add_contact"
  | "topup"
  | "pay"
  | "message"
  | "backup_keys"
  | "linky_name"
  | "groups"
  | "proxy_payment"
  | "listings"
  | "beacon"
  | "support";
export type ContactNewStep = "search" | "details";
export interface ContactFormState {
  groups: string[];
  lnAddress: string;
  name: string;
  npub: string;
}
export type NewLocalNostrMessage = Omit<LocalNostrMessage, "id" | "status"> & {
  status?: "sent" | "pending";
};
export interface AppendedRow {
  readonly id: string;
  readonly written: Promise<WriteOutcome>;
}
export type AppendLocalNostrMessage = (m: NewLocalNostrMessage) => AppendedRow;
export type UpdateLocalNostrMessage = (
  id: string,
  updates: Partial<
    Omit<
      LocalNostrMessage,
      "id" | "contactId" | "createdAt" | "deletedAtSec" | "direction"
    >
  >,
) => Promise<WriteOutcome>;
export type NewLocalNostrReaction = Omit<
  LocalNostrReaction,
  "id" | "status"
> & {
  status?: "sent" | "pending";
};
export type AppendLocalNostrReaction = (
  r: NewLocalNostrReaction,
) => AppendedRow;
export type UpdateLocalNostrReaction = (
  id: string,
  updates: Partial<Omit<LocalNostrReaction, "id" | "createdAtSec">>,
) => Promise<WriteOutcome>;
export interface ChatReactionChip {
  count: number;
  emoji: string;
  reactedByMe: boolean;
}
export const INITIAL_MNEMONIC_STORAGE_KEY = "linky.initialMnemonic";
export interface OnchainOperator {
  readonly npub: string;
  readonly pubkey: Lstr.Pubkey;
}
export const parseOnchainOperator = (
  v: string | undefined,
): OnchainOperator | null => {
  const npub = normalizeNpubIdentifier(v ?? "");
  const pubkey = npub ? Lstr.decodeNpub(npub) : null;
  return npub && pubkey ? { npub, pubkey } : null;
};
export const operatorTransferUpdate = (
  ev: Lstr.AppMessageReceived,
  op: Lstr.Pubkey | null,
): OnchainTransferUpdate | null => {
  if (op === null || ev.from !== op) return null;
  const msg = onchainTransferChannel.decode(ev);
  return O.isSome(msg) && msg.value.type === "update" ? msg.value : null;
};
export const isOnchainTransferPaymentContent = (c: string) =>
  decodePaymentRequestPayload(c) !== null;
