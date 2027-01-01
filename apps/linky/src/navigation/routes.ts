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
import { isSaltedId, saltedId, type SaltedId } from "./saltedId";

/**
 * Every destination of the signed-in app, its path and where it sits. A
 * destination takes its real values, and its path holds each one only as a
 * `SaltedId`, a digest keyed by the device's salt, so whoever serves the page
 * can neither read a value nor match a known one. Paths keep the shapes of the
 * Vite app's `#route` hashes, except that a listing takes one segment and the
 * lightning address pay screen takes no address.
 */

interface Param<A> {
  /** The text a value's `SaltedId` is taken over. */
  key(value: A): string;
}

const id = <A extends string>(): Param<A> => ({ key: (value) => value });

/** A listing as its author names it. */
export interface ListingRef {
  readonly author: Pubkey;
  readonly listingId: string;
}

const param = {
  /** A contact id, an unknown sender’s `unknown:<pubkey>`, or the sorted group participants. */
  chatId: id<string>(),
  contactId: id<ContactId>(),
  offerId: id<string>(),
  transactionId: id<TransactionId>(),
  listingId: id<ListingId>(),
  messageId: id<MessageId>(),
  recurringPaymentId: id<RecurringPaymentId>(),
  onchainTransferId: id<OnchainTransferId>(),
  cashuOperationId: id<CashuOperationId>(),
  connectedAppId: id<string>(),
  listing: {
    key: ({ author, listingId }: ListingRef) => listingKey(author, listingId),
  },
  mintUrl: { key: normalizeMintUrl },
  serviceUrl: { key: (url: string) => url.trim() },
};

/** The service lists whose entries open by their URL. */
export type ServiceKind = "mint" | "nostrRelay" | "evoluServer";

export type Section = "contacts" | "wallet" | "collaboration" | "settings";

type PatternParams<P extends string> =
  P extends `${string}[${infer Name}]${infer Rest}`
    ? Name | PatternParams<Rest>
    : never;

interface RouteSpec {
  /** The expo-router path under `app/(app)`, dynamic segments in brackets. */
  readonly pattern: string;
  readonly params: Readonly<Record<string, Param<unknown>>>;
  readonly title: I18nKey;
  readonly section: Section;
  /** A main section's root, which the tab bar and the rail switch between. */
  readonly tab?: true;
}

const route = <
  const P extends string,
  const Params extends { readonly [K in PatternParams<P>]: Param<never> },
>(
  pattern: P,
  params: Params,
  title: I18nKey,
  section: Section,
) => ({ pattern, params, title, section });

const tabRoute = <const P extends string>(
  pattern: P,
  title: I18nKey,
  section: Section,
) => ({ pattern, params: {}, title, section, tab: true as const });

export const routes = {
  contacts: tabRoute("/contacts", "contactsTitle", "contacts"),
  wallet: tabRoute("/wallet", "wallet", "wallet"),
  collaboration: tabRoute("/collaboration", "collaboration", "collaboration"),
  settings: tabRoute("/settings", "settings", "settings"),
  profile: tabRoute("/profile", "profile", "contacts"),

  contactNew: route("/contact/new", {}, "newContact", "contacts"),
  contact: route(
    "/contact/[id]",
    { id: param.contactId },
    "contact",
    "contacts",
  ),
  contactEdit: route(
    "/contact/[id]/edit",
    { id: param.contactId },
    "contactEditTitle",
    "contacts",
  ),
  contactPay: route(
    "/contact/[id]/pay",
    { id: param.contactId },
    "contactPayTitle",
    "contacts",
  ),
  newGroup: route("/group/new", {}, "newGroupConversation", "contacts"),
  groupConversation: route(
    "/group/[id]",
    { id: param.chatId },
    "groupConversations",
    "contacts",
  ),
  chat: route("/chat/[id]", { id: param.chatId }, "messagesTitle", "contacts"),
  bankPaymentOffer: route(
    "/chat/[id]/bank-payment-offer/[offerId]",
    { id: param.chatId, offerId: param.offerId },
    "bankPaymentOfferIncomingTitle",
    "contacts",
  ),
  profileEdit: route("/profile/edit", {}, "profileEditTitle", "contacts"),
  /** The copy of a listing one message holds. */
  sharedListing: route(
    "/collaboration/listing/[id]/m/[messageId]",
    { id: param.listing, messageId: param.messageId },
    "listingDetailTitle",
    "contacts",
  ),

  walletHistory: route("/wallet/history", {}, "walletHistory", "wallet"),
  transaction: route(
    "/wallet/transactions/[id]",
    { id: param.transactionId },
    "transactionTitle",
    "wallet",
  ),
  recurringPaymentNew: route(
    "/wallet/recurring/new",
    {},
    "recurringPaymentNewTitle",
    "wallet",
  ),
  recurringPayment: route(
    "/wallet/recurring/[id]",
    { id: param.recurringPaymentId },
    "recurringPaymentTitle",
    "wallet",
  ),
  recurringPaymentEdit: route(
    "/wallet/recurring/[id]/edit",
    { id: param.recurringPaymentId },
    "recurringPaymentEditTitle",
    "wallet",
  ),
  topup: route("/wallet/topup", {}, "topupTitle", "wallet"),
  topupNoAmount: route(
    "/wallet/topup/no-amount",
    {},
    "topupNoAmountTitle",
    "wallet",
  ),
  topupInvoice: route(
    "/wallet/topup/invoice",
    {},
    "topupInvoiceTitle",
    "wallet",
  ),
  onchainSend: route("/wallet/onchain/send", {}, "onchainSendTitle", "wallet"),
  onchainReceive: route(
    "/wallet/onchain/receive",
    {},
    "onchainReceiveTitle",
    "wallet",
  ),
  onchainTransfer: route(
    "/wallet/onchain/[id]",
    { id: param.onchainTransferId },
    "onchainTransferTitle",
    "wallet",
  ),
  manualPay: route("/wallet/pay", {}, "manualPayTitle", "wallet"),
  bankPayment: route("/wallet/bank-payment", {}, "spdPaymentTitle", "wallet"),
  bankPaymentEdit: route(
    "/wallet/bank-payment/edit",
    {},
    "spdPaymentTitle",
    "wallet",
  ),
  lnAddressPay: route("/payln", {}, "pay", "wallet"),
  lnInvoicePay: route("/payinvoice", {}, "pay", "wallet"),

  proxyPayments: route("/proxy", {}, "proxyPayments", "collaboration"),
  cash: route("/collaboration/cash", {}, "cash", "collaboration"),
  listings: route("/collaboration/listings", {}, "listings", "collaboration"),
  listingNew: route(
    "/collaboration/listings/new",
    {},
    "listingNewTitle",
    "collaboration",
  ),
  listingEdit: route(
    "/collaboration/listings/[id]",
    { id: param.listingId },
    "listingEditTitle",
    "collaboration",
  ),
  /** A peer's listing. */
  listing: route(
    "/collaboration/listing/[id]",
    { id: param.listing },
    "listingDetailTitle",
    "collaboration",
  ),
  bankPaymentNew: route(
    "/wallet/bank-payment/new",
    {},
    "spdPaymentTitle",
    "collaboration",
  ),

  settingsLanguage: route("/settings/language", {}, "language", "settings"),
  settingsExperimental: route(
    "/settings/experimental",
    {},
    "experimental",
    "settings",
  ),
  settingsAppearance: route(
    "/settings/appearance",
    {},
    "appearance",
    "settings",
  ),
  settingsUnits: route("/settings/units", {}, "unit", "settings"),
  settingsTutorial: route("/settings/tutorial", {}, "tutorial", "settings"),
  settingsSupport: route(
    "/settings/support",
    {},
    "supportLinkyTitle",
    "settings",
  ),
  settingsLegal: route("/settings/legal", {}, "settingsLegal", "settings"),
  settingsWhatsNew: route("/settings/whats-new", {}, "whatsNew", "settings"),
  settingsContacts: route("/settings/contacts", {}, "addressBook", "settings"),
  settingsBlocked: route("/settings/blocked", {}, "safetyTitle", "settings"),
  settingsConnectedApps: route(
    "/settings/connected-apps",
    {},
    "connectedAppsTitle",
    "settings",
  ),
  settingsConnectedApp: route(
    "/settings/connected-apps/[id]",
    { id: param.connectedAppId },
    "connectedApp",
    "settings",
  ),
  settingsReceiveMethod: route(
    "/settings/receive-method",
    {},
    "receiveMethod",
    "settings",
  ),
  settingsMasterKeys: route(
    "/settings/master-keys",
    {},
    "masterKeys",
    "settings",
  ),
  settingsNostrIdentity: route(
    "/settings/nostr-identity",
    {},
    "nostrIdentity",
    "settings",
  ),
  advanced: route("/advanced", {}, "settingsAdvanced", "settings"),
  advancedAutoPayLimit: route(
    "/advanced/auto-pay-limit",
    {},
    "lightningInvoiceAutoPayLimit",
    "settings",
  ),
  advancedInspector: route(
    "/advanced/inspector",
    {},
    "nostrInspector",
    "settings",
  ),
  advancedInspectorTimeline: route(
    "/advanced/inspector/timeline",
    {},
    "nostrInspector",
    "settings",
  ),
  advancedPushDebug: route("/advanced/push-debug", {}, "pushDebug", "settings"),
  advancedOtaUpdates: route(
    "/advanced/ota-updates",
    {},
    "otaUpdates",
    "settings",
  ),
  mints: route("/advanced/mints", {}, "mints", "settings"),
  mintNew: route("/advanced/mints/new", {}, "mintAdd", "settings"),
  mint: route(
    "/advanced/mint/[id]",
    { id: param.mintUrl },
    "mints",
    "settings",
  ),
  chatStorage: route("/advanced/chat-storage", {}, "chatStorage", "settings"),
  nostrRelays: route("/nostr-relays", {}, "nostrRelays", "settings"),
  nostrRelayNew: route("/nostr-relay/new", {}, "addRelay", "settings"),
  nostrRelay: route(
    "/nostr-relay/[id]",
    { id: param.serviceUrl },
    "nostrRelay",
    "settings",
  ),
  evoluServers: route("/evolu-servers", {}, "evoluServers", "settings"),
  evoluServerNew: route(
    "/evolu-server/new",
    {},
    "evoluAddServerLabel",
    "settings",
  ),
  evoluServer: route(
    "/evolu-server/[id]",
    { id: param.serviceUrl },
    "evoluServer",
    "settings",
  ),
  evoluCurrentData: route("/evolu-current-data", {}, "evoluData", "settings"),
  evoluHistoryData: route(
    "/evolu-history-data",
    {},
    "evoluHistory",
    "settings",
  ),
  cashuTokens: route("/wallet/tokens", {}, "tokens", "settings"),
  cashuProofs: route(
    "/wallet/tokens/proofs",
    {},
    "cashuInspectProofs",
    "settings",
  ),
  cashuTokenNew: route("/wallet/token/new", {}, "cashuAddToken", "settings"),
  cashuTokenEmit: route("/wallet/token/emit", {}, "cashuEmit", "settings"),
  cashuToken: route(
    "/wallet/token/[id]",
    { id: param.cashuOperationId },
    "cashuToken",
    "settings",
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

/** What a destination opens: its kind and the real value of each param. */
export type DestinationOf<K extends DestinationKind> = K extends DestinationKind
  ? { readonly kind: K } & ParamsOf<K>
  : never;

export type Destination = DestinationOf<DestinationKind>;

export type RouteParams<K extends DestinationKind> = {
  readonly [P in ParamName<K>]: SaltedId;
};

/** What a path holds of a destination: its kind and each param's `SaltedId`. */
export type RouteOf<K extends DestinationKind> = K extends DestinationKind
  ? { readonly kind: K } & RouteParams<K>
  : never;

export type Route = RouteOf<DestinationKind>;

export type TabKind = {
  [K in DestinationKind]: Routes[K] extends { readonly tab: true } ? K : never;
}[DestinationKind];

const isDestinationKind = (name: string): name is DestinationKind =>
  Object.hasOwn(routes, name);

export const destinationKinds: ReadonlyArray<DestinationKind> =
  Object.keys(routes).filter(isDestinationKind);

export const isTab = (name: string): name is TabKind =>
  isDestinationKind(name) && "tab" in routes[name];

const specOf = (kind: DestinationKind): RouteSpec => routes[kind];

const fieldsOf = (
  value: Destination | Route,
): Readonly<Record<string, unknown>> => value;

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

/** The `SaltedId` a destination's path holds for one param's value. */
export const paramId: <K extends DestinationKind, N extends ParamName<K>>(
  kind: K,
  name: N,
  value: ParamsOf<K>[N],
  salt: string,
) => SaltedId = saltParam;

const fillPattern = (
  kind: DestinationKind,
  segmentOf: (name: string) => unknown,
): string =>
  specOf(kind).pattern.replace(/\[(\w+)\]/g, (_match, name: string) =>
    String(segmentOf(name)),
  );

/** The path that opens a destination, each param salted under the device's `salt`. */
export const pathOf = (destination: Destination, salt: string): string =>
  fillPattern(destination.kind, (name) =>
    saltParam(destination.kind, name, fieldsOf(destination)[name], salt),
  );

/** The path of a route read from a path or derived from one. */
export const routePath = (route: Route): string =>
  fillPattern(route.kind, (name) => fieldsOf(route)[name]);

const isRouteOf = <K extends DestinationKind>(
  kind: K,
  value: Readonly<Record<string, unknown>>,
): value is RouteOf<K> =>
  value.kind === kind &&
  Object.keys(specOf(kind).params).every((name) => isSaltedId(value[name]));

type RawParams = Readonly<
  Record<string, string | ReadonlyArray<string> | undefined>
>;

/** The route a screen of `kind` shows for its raw route params; null unless each is a `SaltedId`. */
export const routeFromParams = <K extends DestinationKind>(
  kind: K,
  raw: RawParams,
): RouteOf<K> | null => {
  const fields: Record<string, unknown> = { kind };
  for (const name of Object.keys(specOf(kind).params)) fields[name] = raw[name];
  return isRouteOf(kind, fields) ? fields : null;
};

/** The path a file under `app/` serves, its groups and index dropped: `./(app)/chat/[id].tsx` serves `/chat/[id]`. */
export const patternOfRouteFile = (file: string): string =>
  file
    .replace(/^\./, "")
    .replace(/\.tsx$/, "")
    .replace(/\/\([^)]+\)/g, "")
    .replace(/\/index$/, "");

const patternSegments = (kind: DestinationKind) =>
  specOf(kind).pattern.split("/").filter(Boolean);

/** The kinds whose pattern a path's static segments match, static before dynamic, with their raw params. */
export const pathMatches = (
  path: string,
): ReadonlyArray<{
  readonly kind: DestinationKind;
  readonly raw: Readonly<Record<string, string>>;
}> => {
  const segments = path.split(/[?#]/)[0]?.split("/").filter(Boolean) ?? [];
  return destinationKinds
    .filter((kind) => patternSegments(kind).length === segments.length)
    .map((kind) => ({ kind, pattern: patternSegments(kind) }))
    .filter(({ pattern }) =>
      pattern.every(
        (part, index) => part.startsWith("[") || part === segments[index],
      ),
    )
    .sort(
      (a, b) =>
        a.pattern.filter((part) => part.startsWith("[")).length -
        b.pattern.filter((part) => part.startsWith("[")).length,
    )
    .map(({ kind, pattern }) => {
      const raw: Record<string, string> = {};
      pattern.forEach((part, index) => {
        if (part.startsWith("["))
          raw[part.slice(1, -1)] = segments[index] ?? "";
      });
      return { kind, raw };
    });
};

/** The route a path opens, as expo-router matches it: static segments before dynamic ones. */
export const routeOfPath = (path: string): Route | null => {
  for (const { kind, raw } of pathMatches(path)) {
    const route = routeFromParams(kind, raw);
    if (route) return route;
  }
  return null;
};

export const sectionOf = (route: Route): Section => specOf(route.kind).section;

export const titleOf = (kind: DestinationKind): I18nKey => specOf(kind).title;

const upKindOf = (kind: DestinationKind): DestinationKind | null => {
  switch (kind) {
    case "contacts":
    case "wallet":
    case "collaboration":
    case "settings":
    case "profile":
      return null;
    case "contactNew":
    case "contact":
    case "newGroup":
    case "groupConversation":
    case "chat":
      return "contacts";
    case "contactEdit":
    case "contactPay":
      return "contact";
    case "bankPaymentOffer":
      return "chat";
    case "profileEdit":
      return "profile";
    case "walletHistory":
    case "lnAddressPay":
    case "recurringPaymentNew":
    case "topupNoAmount":
    case "topupInvoice":
    case "onchainReceive":
    case "topup":
    case "onchainSend":
    case "onchainTransfer":
    case "manualPay":
    case "lnInvoicePay":
      return "wallet";
    case "transaction":
    case "recurringPayment":
      return "walletHistory";
    case "recurringPaymentEdit":
      return "recurringPayment";
    case "bankPaymentEdit":
      return "bankPayment";
    case "proxyPayments":
    case "cash":
    case "listings":
      return "collaboration";
    case "listingNew":
    case "listingEdit":
    case "listing":
    case "sharedListing":
      return "listings";
    case "bankPayment":
    case "bankPaymentNew":
      return "proxyPayments";
    case "settingsLanguage":
    case "settingsExperimental":
    case "settingsAppearance":
    case "settingsUnits":
    case "settingsTutorial":
    case "settingsSupport":
    case "settingsLegal":
    case "settingsWhatsNew":
    case "settingsContacts":
    case "settingsBlocked":
    case "settingsConnectedApps":
    case "settingsReceiveMethod":
    case "settingsMasterKeys":
    case "settingsNostrIdentity":
    case "advanced":
    case "advancedAutoPayLimit":
    case "mints":
    case "nostrRelays":
    case "evoluServers":
      return "settings";
    case "advancedInspector":
    case "advancedOtaUpdates":
    case "cashuTokens":
      return "advanced";
    case "advancedInspectorTimeline":
    case "advancedPushDebug":
      return "advancedInspector";
    case "settingsConnectedApp":
      return "settingsConnectedApps";
    case "mint":
    case "mintNew":
      return "mints";
    case "nostrRelay":
    case "nostrRelayNew":
      return "nostrRelays";
    case "evoluServer":
    case "evoluServerNew":
    case "evoluCurrentData":
    case "evoluHistoryData":
    case "chatStorage":
      return "evoluServers";
    case "cashuProofs":
    case "cashuTokenNew":
    case "cashuTokenEmit":
    case "cashuToken":
      return "cashuTokens";
  }
};

const upOfFields = (
  kind: DestinationKind,
  fields: Readonly<Record<string, unknown>>,
): Route | null => {
  const upKind = upKindOf(kind);
  if (upKind === null) return null;
  const up: Record<string, unknown> = { kind: upKind };
  for (const name of Object.keys(specOf(upKind).params))
    up[name] = fields[name];
  return isRouteOf(upKind, up) ? up : upOfFields(upKind, fields);
};

/**
 * The screen one level up, keeping the `SaltedId`s it shares with `route`;
 * back opens it only when nothing is behind the current screen, as after a
 * cold start on a deep link. Null on a tab root.
 */
export const upOf = (route: Route): Route | null =>
  upOfFields(route.kind, fieldsOf(route));
