import type { Pubkey } from "@linky-fit/linkstr";
import {
  listingKey,
  type CashuOperationId,
  type ContactId,
  type ListingId,
  type MessageId,
  type OnchainTransferId,
  type RecurringPaymentId,
  type TransactionId,
} from "@linky-fit/linksync";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import { saltedDigest } from "@linky-fit/linky-core/utils/saltedDigest";
import { Schema } from "effect";

export const SaltedId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{16}$/),
).pipe(Schema.brand("SaltedId"));
export type SaltedId = typeof SaltedId.Type;
export const isSaltedId = Schema.is(SaltedId);
export const saltedId = (value: string, salt: string): SaltedId =>
  SaltedId.make(saltedDigest(value, salt));

export type SaltedIdResolution<A> =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "NotFound" }
  | { readonly _tag: "Found"; readonly value: A };

export const saltedIndex = <A>(
  items: ReadonlyArray<A>,
  idOf: (item: A) => SaltedId,
): ReadonlyMap<SaltedId, A> => new Map(items.map((item) => [idOf(item), item]));

export const resolveSaltedId = <A>(
  id: SaltedId,
  index: ReadonlyMap<SaltedId, A> | null,
): SaltedIdResolution<A> => {
  if (index === null) return { _tag: "Loading" };
  const match = index.get(id);
  return match === undefined
    ? { _tag: "NotFound" }
    : { _tag: "Found", value: match };
};

interface Param<A> {
  key(value: A): string;
}
const id = <A extends string>(): Param<A> => ({ key: (v) => v });

export interface ListingRef {
  readonly author: Pubkey;
  readonly listingId: string;
}

const p = {
  chatId: id<string>(),
  contactId: id<ContactId>(),
  offerId: id<string>(),
  transactionId: id<TransactionId>(),
  listingId: id<ListingId>(),
  messageId: id<MessageId>(),
  recurringPaymentId: id<RecurringPaymentId>(),
  onchainTransferId: id<OnchainTransferId>(),
  cashuOperationId: id<CashuOperationId>(),
  listing: {
    key: ({ author, listingId }: ListingRef) => listingKey(author, listingId),
  },
  mintUrl: { key: normalizeMintUrl },
  serviceUrl: { key: (url: string) => url.trim() },
};

export type ServiceKind = "mint" | "nostrRelay" | "evoluServer";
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

const sec = (section: Section) => {
  const plain = <const P extends string>(
    pattern: P,
    title: I18nKey,
    up: string = section,
  ) => ({
    pattern,
    params: {},
    title,
    section,
    up,
  });
  const withParams = <
    const P extends string,
    const Params extends { readonly [K in PatternParams<P>]: Param<never> },
  >(
    pattern: P,
    params: Params,
    title: I18nKey,
    up: string = section,
  ) => ({ pattern, params, title, section, up });
  return { plain, withParams };
};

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

const C = sec("contacts");
const W = sec("wallet");
const K = sec("collaboration");
const S = sec("settings");

export const routes = {
  contacts: tab("/contacts", "contactsTitle", "contacts"),
  wallet: tab("/wallet", "wallet", "wallet"),
  collaboration: tab("/collaboration", "collaboration", "collaboration"),
  settings: tab("/settings", "settings", "settings"),
  profile: tab("/profile", "profile", "contacts"),

  contactNew: C.plain("/contact/new", "newContact"),
  contact: C.withParams("/contact/[id]", { id: p.contactId }, "contact"),
  contactEdit: C.withParams(
    "/contact/[id]/edit",
    { id: p.contactId },
    "contactEditTitle",
    "contact",
  ),
  contactPay: C.withParams(
    "/contact/[id]/pay",
    { id: p.contactId },
    "contactPayTitle",
    "contact",
  ),
  chat: C.withParams("/chat/[id]", { id: p.chatId }, "messagesTitle"),
  bankPaymentOffer: C.withParams(
    "/chat/[id]/bank-payment-offer/[offerId]",
    { id: p.chatId, offerId: p.offerId },
    "bankPaymentOfferIncomingTitle",
    "chat",
  ),
  profileEdit: C.plain("/profile/edit", "profileEditTitle", "profile"),
  sharedListing: C.withParams(
    "/collaboration/listing/[id]/m/[messageId]",
    { id: p.listing, messageId: p.messageId },
    "listingDetailTitle",
    "listings",
  ),

  walletHistory: W.plain("/wallet/history", "walletHistory"),
  transaction: W.withParams(
    "/wallet/transactions/[id]",
    { id: p.transactionId },
    "transactionTitle",
    "walletHistory",
  ),
  recurringPaymentNew: W.plain(
    "/wallet/recurring/new",
    "recurringPaymentNewTitle",
    "walletHistory",
  ),
  recurringPayment: W.withParams(
    "/wallet/recurring/[id]",
    { id: p.recurringPaymentId },
    "recurringPaymentTitle",
    "walletHistory",
  ),
  recurringPaymentEdit: W.withParams(
    "/wallet/recurring/[id]/edit",
    { id: p.recurringPaymentId },
    "recurringPaymentEditTitle",
    "recurringPayment",
  ),
  topup: W.plain("/wallet/topup", "topupTitle"),
  topupNoAmount: W.plain(
    "/wallet/topup/no-amount",
    "topupNoAmountTitle",
    "topup",
  ),
  topupInvoice: W.plain("/wallet/topup/invoice", "topupInvoiceTitle", "topup"),
  onchainSend: W.plain("/wallet/onchain/send", "onchainSendTitle"),
  onchainReceive: W.plain(
    "/wallet/onchain/receive",
    "onchainReceiveTitle",
    "topup",
  ),
  onchainTransfer: W.withParams(
    "/wallet/onchain/[id]",
    { id: p.onchainTransferId },
    "onchainTransferTitle",
  ),
  manualPay: W.plain("/wallet/pay", "manualPayTitle"),
  bankPayment: W.plain("/wallet/bank-payment", "spdPaymentTitle"),
  bankPaymentEdit: W.plain(
    "/wallet/bank-payment/edit",
    "spdPaymentTitle",
    "bankPayment",
  ),
  lnAddressPay: W.plain("/payln", "pay", "contacts"),
  lnInvoicePay: W.plain("/payinvoice", "pay"),

  proxyPayments: K.plain("/proxy", "proxyPayments"),
  cash: K.plain("/collaboration/cash", "cash"),
  listings: K.plain("/collaboration/listings", "listings"),
  listingNew: K.plain(
    "/collaboration/listings/new",
    "listingNewTitle",
    "listings",
  ),
  listingEdit: K.withParams(
    "/collaboration/listings/[id]",
    { id: p.listingId },
    "listingEditTitle",
    "listings",
  ),
  listing: K.withParams(
    "/collaboration/listing/[id]",
    { id: p.listing },
    "listingDetailTitle",
    "listings",
  ),
  bankPaymentNew: K.plain(
    "/wallet/bank-payment/new",
    "spdPaymentTitle",
    "proxyPayments",
  ),

  settingsLanguage: S.plain("/settings/language", "language"),
  settingsAppearance: S.plain("/settings/appearance", "appearance"),
  settingsUnits: S.plain("/settings/units", "unit"),
  settingsTutorial: S.plain("/settings/tutorial", "tutorial"),
  settingsSupport: S.plain("/settings/support", "supportLinkyTitle"),
  settingsWhatsNew: S.plain("/settings/whats-new", "whatsNew"),
  settingsBlocked: S.plain("/settings/blocked", "blocked"),
  settingsReceiveMethod: S.plain("/settings/receive-method", "receiveMethod"),
  settingsMasterKeys: S.plain("/settings/master-keys", "masterKeys"),
  settingsNostrIdentity: S.plain("/settings/nostr-identity", "nostrIdentity"),
  advanced: S.plain("/advanced", "settingsAdvanced"),
  advancedAutoPayLimit: S.plain(
    "/advanced/auto-pay-limit",
    "lightningInvoiceAutoPayLimit",
  ),
  advancedInspector: S.plain(
    "/advanced/inspector",
    "nostrInspector",
    "advanced",
  ),
  advancedInspectorTimeline: S.plain(
    "/advanced/inspector/timeline",
    "nostrInspector",
    "advancedInspector",
  ),
  advancedPushDebug: S.plain(
    "/advanced/push-debug",
    "pushDebug",
    "advancedInspector",
  ),
  advancedOtaUpdates: S.plain(
    "/advanced/ota-updates",
    "otaUpdates",
    "advanced",
  ),
  mints: S.plain("/advanced/mints", "mints"),
  mintNew: S.plain("/advanced/mints/new", "mintAdd", "mints"),
  mint: S.withParams(
    "/advanced/mint/[id]",
    { id: p.mintUrl },
    "mints",
    "mints",
  ),
  chatStorage: S.plain("/advanced/chat-storage", "chatStorage", "evoluServers"),
  nostrRelays: S.plain("/nostr-relays", "nostrRelays"),
  nostrRelayNew: S.plain("/nostr-relay/new", "addRelay", "nostrRelays"),
  nostrRelay: S.withParams(
    "/nostr-relay/[id]",
    { id: p.serviceUrl },
    "nostrRelay",
    "nostrRelays",
  ),
  evoluServers: S.plain("/evolu-servers", "evoluServers"),
  evoluServerNew: S.plain(
    "/evolu-server/new",
    "evoluAddServerLabel",
    "evoluServers",
  ),
  evoluServer: S.withParams(
    "/evolu-server/[id]",
    { id: p.serviceUrl },
    "evoluServer",
    "evoluServers",
  ),
  evoluCurrentData: S.plain("/evolu-current-data", "evoluData", "evoluServers"),
  evoluHistoryData: S.plain(
    "/evolu-history-data",
    "evoluHistory",
    "evoluServers",
  ),
  cashuTokens: S.plain("/wallet/tokens", "tokens", "wallet"),
  cashuProofs: S.plain(
    "/wallet/tokens/proofs",
    "cashuInspectProofs",
    "cashuTokens",
  ),
  cashuTokenNew: S.plain("/wallet/token/new", "cashuAddToken", "cashuTokens"),
  cashuTokenEmit: S.plain("/wallet/token/emit", "cashuEmit", "wallet"),
  cashuToken: S.withParams(
    "/wallet/token/[id]",
    { id: p.cashuOperationId },
    "cashuToken",
    "cashuTokens",
  ),
};

type Routes = typeof routes;
export type DestinationKind = keyof Routes;
type ParamValue<C> = C extends Param<infer A> ? A : never;
export type ParamName<K extends DestinationKind> = keyof Routes[K]["params"] &
  string;
export type ParamsOf<K extends DestinationKind> = {
  readonly [P in ParamName<K>]: ParamValue<Routes[K]["params"][P]>;
};
export type DestinationOf<K extends DestinationKind> = K extends DestinationKind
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

export const pathMatches = (
  path: string,
): ReadonlyArray<{
  readonly kind: DestinationKind;
  readonly raw: Readonly<Record<string, string>>;
}> => {
  const segs = path.split(/[?#]/)[0]?.split("/").filter(Boolean) ?? [];
  return destinationKinds
    .map((kind) => ({
      kind,
      pt: specOf(kind).pattern.split("/").filter(Boolean),
    }))
    .filter(
      ({ pt }) =>
        pt.length === segs.length &&
        pt.every((x, i) => x.startsWith("[") || x === segs[i]),
    )
    .sort(
      (a, b) =>
        a.pt.filter((x) => x.startsWith("[")).length -
        b.pt.filter((x) => x.startsWith("[")).length,
    )
    .map(({ kind, pt }) => {
      const raw: Record<string, string> = {};
      pt.forEach((x, i) => {
        if (x.startsWith("[")) raw[x.slice(1, -1)] = segs[i] ?? "";
      });
      return { kind, raw };
    });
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
  for (const name of Object.keys(specOf(upName).params))
    up[name] = fields[name];
  return isRouteOf(upName, up) ? up : upOfFields(upName, fields);
};

export const upOf = (rt: Route): Route | null =>
  upOfFields(rt.kind, fieldsOf(rt));
