import { parsePubkey, type Pubkey } from "@linky-fit/linkstr";
import * as Lsync from "@linky-fit/linksync";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import * as LCon from "@linky-fit/linky-core/lib/contacts";
import { extractCashuTokenFromText } from "@linky-fit/linky-core/lib/wallet";
import type { KeyValuePort } from "@linky-fit/linky-core/platform";
import { kvSeededAtom } from "@linky-fit/linky-core/state/session";
import * as U from "@linky-fit/linky-core/utils";
import { Schema } from "effect";
const DEVICE_SALT_KEY = "linky.deviceSalt";
export const readDeviceSalt = (kv: KeyValuePort): string => {
  const stored = kv.getItem(DEVICE_SALT_KEY);
  if (stored) return stored;
  const salt = U.makeDigestSalt();
  kv.setItem(DEVICE_SALT_KEY, salt);
  return salt;
};
export const deviceSaltAtom = kvSeededAtom(readDeviceSalt);
const SaltedId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/)).pipe(
  Schema.brand("SaltedId"),
);
export type SaltedId = typeof SaltedId.Type;
export const isSaltedId = Schema.is(SaltedId);
const saltedId = (value: string, salt: string): SaltedId =>
  SaltedId.make(U.saltedDigest(value, salt));
export type SaltedIdResolution<A> =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "NotFound" }
  | { readonly _tag: "Found"; readonly value: A };
interface Param<A> {
  key(value: A): string;
}
const id = <A extends string>(): Param<A> => ({ key: (v) => v });
export interface ListingRef {
  readonly author: Pubkey;
  readonly listingId: string;
}
const p = {
  chat: id<string>(),
  con: id<Lsync.ContactId>(),
  off: id<string>(),
  tx: id<Lsync.TransactionId>(),
  li: id<Lsync.ListingId>(),
  msg: id<Lsync.MessageId>(),
  rp: id<Lsync.RecurringPaymentId>(),
  oc: id<Lsync.OnchainTransferId>(),
  co: id<Lsync.CashuOperationId>(),
  lst: {
    key: ({ author, listingId }: ListingRef) =>
      Lsync.listingKey(author, listingId),
  },
  mint: { key: U.normalizeMintUrl },
  url: { key: (url: string) => url.trim() },
};
type ServiceKind = "mint" | "nostrRelay" | "evoluServer";
export type Section = "contacts" | "wallet" | "collaboration" | "settings";
type PatternParams<P extends string> =
  P extends `${string}[${infer N}]${infer R}` ? N | PatternParams<R> : never;
interface RouteSpec {
  readonly pattern: string;
  readonly params: Readonly<Record<string, Param<unknown>>>;
  readonly title: I18nKey;
  readonly section: Section;
  readonly up: string | null;
  readonly tab?: true;
}
const sec = <const X extends string>(section: Section, pfx: X) => ({
  p: <const P extends string>(
    sub: P,
    title: I18nKey,
    up: string = section,
  ) => ({
    pattern: `${pfx}${sub}` as const,
    params: {},
    title,
    section,
    up,
  }),
  w: <
    const P extends string,
    const Params extends { readonly [K in PatternParams<P>]: Param<never> },
  >(
    sub: P,
    params: Params,
    title: I18nKey,
    up: string = section,
  ) => ({ pattern: `${pfx}${sub}` as const, params, title, section, up }),
  id: <const P extends string, const A>(
    sub: PatternParams<P> extends "id" ? P : never,
    param: Param<A>,
    title: I18nKey,
    up: string = section,
  ) => ({
    pattern: `${pfx}${sub}` as const,
    params: { id: param },
    title,
    section,
    up,
  }),
});
const tab = <const P extends string>(
  pattern: P,
  title: I18nKey,
  section: Section,
) => ({
  pattern,
  params: {},
  title,
  section,
  up: null,
  tab: true as const,
});
const [C, Ct, W, W0, K, K0, S, Ss, Sa, Sw] = [
  sec("contacts", ""),
  sec("contacts", "/contact"),
  sec("wallet", "/wallet"),
  sec("wallet", ""),
  sec("collaboration", "/collaboration"),
  sec("collaboration", ""),
  sec("settings", ""),
  sec("settings", "/settings"),
  sec("settings", "/advanced"),
  sec("settings", "/wallet"),
];
const [WH, L, E, CT, AI, NR, PP] = [
  "walletHistory",
  "listings",
  "evoluServers",
  "cashuTokens",
  "advancedInspector",
  "nostrRelays",
  "proxyPayments",
];
export const routes = {
  contacts: tab("/contacts", "contactsTitle", "contacts"),
  wallet: tab("/wallet", "wallet", "wallet"),
  collaboration: tab("/collaboration", "collaboration", "collaboration"),
  settings: tab("/settings", "settings", "settings"),
  profile: tab("/profile", "profile", "contacts"),
  contactNew: Ct.p("/new", "newContact"),
  contact: Ct.id("/[id]", p.con, "contact"),
  contactEdit: Ct.id("/[id]/edit", p.con, "contactEditTitle", "contact"),
  contactPay: Ct.id("/[id]/pay", p.con, "contactPayTitle", "contact"),
  chat: C.id("/chat/[id]", p.chat, "messagesTitle"),
  bankPaymentOffer: C.w(
    "/chat/[id]/bank-payment-offer/[offerId]",
    { id: p.chat, offerId: p.off },
    "bankPaymentOfferIncomingTitle",
    "chat",
  ),
  profileEdit: C.p("/profile/edit", "profileEditTitle", "profile"),
  sharedListing: C.w(
    "/collaboration/listing/[id]/m/[messageId]",
    { id: p.lst, messageId: p.msg },
    "listingDetailTitle",
    L,
  ),
  walletHistory: W.p("/history", "walletHistory"),
  transaction: W.id("/transactions/[id]", p.tx, "transactionTitle", WH),
  recurringPaymentNew: W.p("/recurring/new", "recurringPaymentNewTitle", WH),
  recurringPayment: W.id("/recurring/[id]", p.rp, "recurringPaymentTitle", WH),
  recurringPaymentEdit: W.id(
    "/recurring/[id]/edit",
    p.rp,
    "recurringPaymentEditTitle",
    "recurringPayment",
  ),
  topup: W.p("/topup", "topupTitle"),
  topupNoAmount: W.p("/topup/no-amount", "topupNoAmountTitle", "topup"),
  topupInvoice: W.p("/topup/invoice", "topupInvoiceTitle", "topup"),
  onchainSend: W.p("/onchain/send", "onchainSendTitle"),
  onchainReceive: W.p("/onchain/receive", "onchainReceiveTitle", "topup"),
  onchainTransfer: W.id("/onchain/[id]", p.oc, "onchainTransferTitle"),
  manualPay: W.p("/pay", "manualPayTitle"),
  bankPayment: W.p("/bank-payment", "spdPaymentTitle"),
  bankPaymentEdit: W.p("/bank-payment/edit", "spdPaymentTitle", "bankPayment"),
  lnAddressPay: W0.p("/payln", "pay", "contacts"),
  lnInvoicePay: W0.p("/payinvoice", "pay"),
  proxyPayments: K0.p("/proxy", "proxyPayments"),
  cash: K.p("/cash", "cash"),
  listings: K.p("/listings", "listings"),
  listingNew: K.p("/listings/new", "listingNewTitle", L),
  listingEdit: K.id("/listings/[id]", p.li, "listingEditTitle", L),
  listing: K.id("/listing/[id]", p.lst, "listingDetailTitle", L),
  bankPaymentNew: K0.p("/wallet/bank-payment/new", "spdPaymentTitle", PP),
  settingsLanguage: Ss.p("/language", "language"),
  settingsAppearance: Ss.p("/appearance", "appearance"),
  settingsUnits: Ss.p("/units", "unit"),
  settingsTutorial: Ss.p("/tutorial", "tutorial"),
  settingsSupport: Ss.p("/support", "supportLinkyTitle"),
  settingsWhatsNew: Ss.p("/whats-new", "whatsNew"),
  settingsBlocked: Ss.p("/blocked", "blocked"),
  settingsReceiveMethod: Ss.p("/receive-method", "receiveMethod"),
  settingsMasterKeys: Ss.p("/master-keys", "masterKeys"),
  settingsNostrIdentity: Ss.p("/nostr-identity", "nostrIdentity"),
  advanced: S.p("/advanced", "settingsAdvanced"),
  advancedAutoPayLimit: Sa.p("/auto-pay-limit", "lightningInvoiceAutoPayLimit"),
  advancedInspector: Sa.p("/inspector", "nostrInspector", "advanced"),
  advancedInspectorTimeline: Sa.p("/inspector/timeline", "nostrInspector", AI),
  advancedPushDebug: Sa.p("/push-debug", "pushDebug", AI),
  advancedOtaUpdates: Sa.p("/ota-updates", "otaUpdates", "advanced"),
  mints: Sa.p("/mints", "mints"),
  mintNew: Sa.p("/mints/new", "mintAdd", "mints"),
  mint: Sa.id("/mint/[id]", p.mint, "mints", "mints"),
  chatStorage: Sa.p("/chat-storage", "chatStorage", E),
  nostrRelays: S.p("/nostr-relays", "nostrRelays"),
  nostrRelayNew: S.p("/nostr-relay/new", "addRelay", NR),
  nostrRelay: S.id("/nostr-relay/[id]", p.url, "nostrRelay", NR),
  evoluServers: S.p("/evolu-servers", "evoluServers"),
  evoluServerNew: S.p("/evolu-server/new", "evoluAddServerLabel", E),
  evoluServer: S.id("/evolu-server/[id]", p.url, "evoluServer", E),
  evoluCurrentData: S.p("/evolu-current-data", "evoluData", E),
  evoluHistoryData: S.p("/evolu-history-data", "evoluHistory", E),
  cashuTokens: Sw.p("/tokens", "tokens", "wallet"),
  cashuProofs: Sw.p("/tokens/proofs", "cashuInspectProofs", CT),
  cashuTokenNew: Sw.p("/token/new", "cashuAddToken", CT),
  cashuTokenEmit: Sw.p("/token/emit", "cashuEmit", "wallet"),
  cashuToken: Sw.id("/token/[id]", p.co, "cashuToken", CT),
};
type Routes = typeof routes;
export type DestinationKind = keyof Routes;
type ParamValue<C> = C extends Param<infer A> ? A : never;
export type ParamName<K extends DestinationKind> = keyof Routes[K]["params"] &
  string;
export type ParamsOf<K extends DestinationKind> = {
  readonly [P in ParamName<K>]: ParamValue<Routes[K]["params"][P]>;
};
type DestinationOf<K extends DestinationKind> = K extends DestinationKind
  ? { readonly kind: K } & ParamsOf<K>
  : never;
export type Destination = DestinationOf<DestinationKind>;
export type RouteParams<K extends DestinationKind> = {
  readonly [P in ParamName<K>]: SaltedId;
};
export type RouteOf<K extends DestinationKind> = K extends DestinationKind
  ? { readonly kind: K } & RouteParams<K>
  : never;
export type Route = RouteOf<DestinationKind>;
export type TabKind = {
  [K in DestinationKind]: Routes[K] extends { readonly tab: true } ? K : never;
}[DestinationKind];
const isKind = (name: string): name is DestinationKind =>
  Object.hasOwn(routes, name);
export const destinationKinds: ReadonlyArray<DestinationKind> =
  Object.keys(routes).filter(isKind);
export const isTab = (name: string): name is TabKind =>
  isKind(name) && "tab" in routes[name];
const specOf = (kind: DestinationKind): RouteSpec => routes[kind];
const fieldsOf = (v: Destination | Route): Readonly<Record<string, unknown>> =>
  v;
const saltParam = (
  kind: DestinationKind,
  name: string,
  value: unknown,
  salt: string,
): SaltedId => {
  const spec = specOf(kind).params[name];
  if (spec === undefined) throw new Error(`A ${kind} takes no ${name}`);
  return saltedId(spec.key(value), salt);
};
export const paramId: <K extends DestinationKind, N extends ParamName<K>>(
  kind: K,
  name: N,
  value: ParamsOf<K>[N],
  salt: string,
) => SaltedId = saltParam;
const fill = (kind: DestinationKind, seg: (name: string) => unknown): string =>
  specOf(kind).pattern.replace(/\[(\w+)\]/g, (_, n: string) => String(seg(n)));
export const pathOf = (d: Destination, salt: string): string =>
  fill(d.kind, (n) => saltParam(d.kind, n, fieldsOf(d)[n], salt));
export const routePath = (rt: Route): string =>
  fill(rt.kind, (n) => fieldsOf(rt)[n]);
const isRouteOf = <K extends DestinationKind>(
  kind: K,
  v: Readonly<Record<string, unknown>>,
): v is RouteOf<K> =>
  v.kind === kind &&
  Object.keys(specOf(kind).params).every((n) => isSaltedId(v[n]));
export const routeFromParams = <K extends DestinationKind>(
  kind: K,
  raw: Readonly<Record<string, string | ReadonlyArray<string> | undefined>>,
): RouteOf<K> | null => {
  const fields: Record<string, unknown> = { kind };
  for (const name of Object.keys(specOf(kind).params)) fields[name] = raw[name];
  return isRouteOf(kind, fields) ? fields : null;
};
const pathMatches = (path: string) => {
  const segs = path.split(/[?#]/)[0]?.split("/").filter(Boolean) ?? [];
  const isDyn = (x: string) => x.startsWith("[");
  return destinationKinds
    .map((kind) => ({
      kind,
      pt: specOf(kind).pattern.split("/").filter(Boolean),
    }))
    .filter(
      ({ pt }) =>
        pt.length === segs.length &&
        pt.every((x, i) => isDyn(x) || x === segs[i]),
    )
    .sort((a, b) => a.pt.filter(isDyn).length - b.pt.filter(isDyn).length)
    .map(({ kind, pt }) => ({
      kind,
      raw: Object.fromEntries(
        pt.flatMap((x, i) =>
          isDyn(x) ? [[x.slice(1, -1), segs[i] ?? ""]] : [],
        ),
      ),
    }));
};
export const routeOfPath = (path: string): Route | null => {
  for (const { kind, raw } of pathMatches(path)) {
    const rt = routeFromParams(kind, raw);
    if (rt) return rt;
  }
  return null;
};
export const sectionOf = (rt: Route): Section => specOf(rt.kind).section;
export const titleOf = (kind: DestinationKind): I18nKey => specOf(kind).title;
const upOfFields = (
  kind: DestinationKind,
  fields: Readonly<Record<string, unknown>>,
): Route | null => {
  const upName = specOf(kind).up;
  if (upName === null || !isKind(upName)) return null;
  const up: Record<string, unknown> = { kind: upName };
  for (const n of Object.keys(specOf(upName).params)) up[n] = fields[n];
  return isRouteOf(upName, up) ? up : upOfFields(upName, fields);
};
export const upOf = (rt: Route): Route | null =>
  upOfFields(rt.kind, fieldsOf(rt));
const ALIASES = new Map([
  ["", "contacts"],
  ["settings/proxy-payments", "proxy"],
  ["evolu-data", "evolu-current-data"],
  ["profile/claim-lightning", "profile/edit"],
]);
const SERVICES: ReadonlyArray<readonly [string, ServiceKind]> = [
  ["advanced/mint/", "mint"],
  ["nostr-relay/", "nostrRelay"],
  ["evolu-server/", "evoluServer"],
];
const CHAT = /^chat\/([^/]+)(?:\/bank-payment-offer\/([^/]+))?$/;
const LISTING = /^collaboration\/listings\/([^/]+)\/([^/]+)(?:\/m\/([^/]+))?$/;
const decodeSeg = (text: string): string | null => {
  try {
    return decodeURIComponent(text).trim() || null;
  } catch {
    return null;
  }
};
const sectionRoot = (kind: DestinationKind): string =>
  routePath({ kind: routes[kind].section });
export const legacyHashRedirect = (
  href: string,
  salt: string,
): string | null => {
  const hashIdx = href.indexOf("#");
  if (hashIdx < 0) return null;
  const url = new URL(href);
  if (url.pathname !== "/" || url.search !== "") return null;
  const fragment = href.slice(hashIdx + 1);
  if (fragment.includes("?") || extractCashuTokenFromText(fragment) !== null)
    return null;
  const svc = SERVICES.find(
    ([pfx]) => fragment.startsWith(pfx) && fragment !== `${pfx}new`,
  );
  if (svc) {
    const svcUrl = decodeSeg(fragment.slice(svc[0].length));
    return svcUrl === null
      ? sectionRoot(svc[1])
      : pathOf({ kind: svc[1], id: svcUrl }, salt);
  }
  const chat = CHAT.exec(fragment);
  if (chat?.[1] !== undefined) {
    const id = decodeSeg(chat[1]);
    const offer = chat[2] === undefined ? null : decodeSeg(chat[2]);
    if (id === null) return sectionRoot("chat");
    if (LCon.isUnknownContactId(id)) {
      const unk = LCon.buildUnknownContactId(
        LCon.readUnknownContactIdPubkey(id),
      );
      return unk === null
        ? sectionRoot("chat")
        : pathOf({ kind: "chat", id: unk }, salt);
    }
    return pathOf(
      offer === null
        ? { kind: "chat", id }
        : { kind: "bankPaymentOffer", id, offerId: offer },
      salt,
    );
  }
  const listing = LISTING.exec(fragment);
  if (listing?.[1] !== undefined && listing[2] !== undefined) {
    const author = parsePubkey(decodeSeg(listing[1]) ?? "");
    const listingId = decodeSeg(listing[2]);
    const msgId = listing[3] === undefined ? undefined : decodeSeg(listing[3]);
    if (author === null || listingId === null || msgId === null)
      return sectionRoot("listing");
    const id = paramId("listing", "id", { author, listingId }, salt);
    return routePath(
      msgId === undefined
        ? { kind: "listing", id }
        : { kind: "sharedListing", id, messageId: saltedId(msgId, salt) },
    );
  }
  const match = pathMatches(`/${ALIASES.get(fragment) ?? fragment}`)[0];
  if (match === undefined) return null;
  const ids: Record<string, string> = {};
  for (const [name, raw] of Object.entries(match.raw)) {
    const text = decodeSeg(raw);
    if (text === null) return sectionRoot(match.kind);
    ids[name] = saltedId(text, salt);
  }
  const rt = routeFromParams(match.kind, ids);
  return rt && routePath(rt);
};
