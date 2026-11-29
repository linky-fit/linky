import type { Pubkey } from "@linky-fit/linkstr";
import {
  CashuOperationId,
  ContactId,
  ListingId,
  MessageId,
  OnchainTransferId,
  RecurringPaymentId,
  TransactionId,
} from "@linky-fit/linksync";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import { isSaltedId, saltedId, type SaltedId } from "./saltedId";

/**
 * Every destination of the signed-in app, its path and where it sits. Paths
 * keep the shapes of the Vite app's `#route` hashes, so an old link maps to
 * its path segment by segment, except that a value meaning something to a
 * server routes by its `SaltedId` and the lightning address pay screen takes
 * no address.
 */

interface ParamCodec<A> {
  readonly parse: (text: string) => A | null;
  /** The segment text of a value `parse` returned. */
  readonly format: (value: unknown) => string;
  /** The param may hold a `SaltedId`, which only the device computes. */
  readonly salted?: true;
}

type AnyParamCodec = ParamCodec<unknown>;

const brandedId = <A extends string>(schema: {
  readonly fromUnknown: (
    value: unknown,
  ) => { readonly ok: true; readonly value: A } | { readonly ok: false };
}): ParamCodec<A> => ({
  parse: (value) => {
    const result = schema.fromUnknown(value.trim());
    return result.ok ? result.value : null;
  },
  format: String,
});

/** The entries of the device's service lists, each opened by its URL's `SaltedId`. */
export type ServiceKind = "mint" | "nostrRelay" | "evoluServer";

/** A service entry's `SaltedId`, taken over its URL as the device lists it. */
export const serviceUrlId = (
  kind: ServiceKind,
  url: string,
  salt: string,
): SaltedId =>
  saltedId(kind === "mint" ? normalizeMintUrl(url) : url.trim(), salt);

/** What a listing's `SaltedId` is taken over: its author and the wire id the author chose. */
export const listingKey = (author: Pubkey, listingId: string): string =>
  `${author}:${listingId}`;

/** A contact's conversation, or an unknown sender's by the `SaltedId` of its `unknown:<pubkey>` id. */
export type ChatId = ContactId | SaltedId;

const contactId = brandedId(ContactId);

const salted: ParamCodec<SaltedId> = {
  parse: (value) => (isSaltedId(value) ? value : null),
  format: (value) => (isSaltedId(value) ? value : ""),
  salted: true,
};

const chatId: ParamCodec<ChatId> = {
  parse: (value) => contactId.parse(value) ?? salted.parse(value),
  format: (value) =>
    typeof value === "string" ? (chatId.parse(value) ?? "") : "",
  salted: true,
};

const param = {
  salted,
  chatId,
  contactId,
  transactionId: brandedId(TransactionId),
  listingId: brandedId(ListingId),
  messageId: brandedId(MessageId),
  recurringPaymentId: brandedId(RecurringPaymentId),
  onchainTransferId: brandedId(OnchainTransferId),
  cashuOperationId: brandedId(CashuOperationId),
};

export type Section = "contacts" | "wallet" | "collaboration" | "settings";

type PatternParams<P extends string> =
  P extends `${string}[${infer Name}]${infer Rest}`
    ? Name | PatternParams<Rest>
    : never;

interface RouteSpec {
  /** The expo-router path under `app/(app)`, dynamic segments in brackets. */
  readonly pattern: string;
  readonly params: Readonly<Record<string, AnyParamCodec>>;
  readonly title: I18nKey;
  readonly section: Section;
  /** A main section's root, which the tab bar and the rail switch between. */
  readonly tab?: true;
}

const route = <
  const P extends string,
  const Params extends { readonly [K in PatternParams<P>]: AnyParamCodec },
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
  chat: route("/chat/[id]", { id: param.chatId }, "messagesTitle", "contacts"),
  /** An offer by the `SaltedId` of the id its sender chose. */
  bankPaymentOffer: route(
    "/chat/[id]/bank-payment-offer/[offerId]",
    { id: param.chatId, offerId: param.salted },
    "bankPaymentOfferIncomingTitle",
    "contacts",
  ),
  profileEdit: route("/profile/edit", {}, "profileEditTitle", "contacts"),
  /** The copy of a listing one message holds, by the `SaltedId` of its `listingKey`. */
  sharedListing: route(
    "/collaboration/listing/[id]/m/[messageId]",
    { id: param.salted, messageId: param.messageId },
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
  /** A peer's listing, by the `SaltedId` of its `listingKey`. */
  listing: route(
    "/collaboration/listing/[id]",
    { id: param.salted },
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
  settingsWhatsNew: route("/settings/whats-new", {}, "whatsNew", "settings"),
  settingsBlocked: route("/settings/blocked", {}, "blocked", "settings"),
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
  mints: route("/advanced/mints", {}, "mints", "settings"),
  mintNew: route("/advanced/mints/new", {}, "mintAdd", "settings"),
  mint: route("/advanced/mint/[id]", { id: param.salted }, "mints", "settings"),
  chatStorage: route("/advanced/chat-storage", {}, "chatStorage", "settings"),
  nostrRelays: route("/nostr-relays", {}, "nostrRelays", "settings"),
  nostrRelayNew: route("/nostr-relay/new", {}, "addRelay", "settings"),
  nostrRelay: route(
    "/nostr-relay/[id]",
    { id: param.salted },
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
    { id: param.salted },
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

type ParamValue<C> = C extends ParamCodec<infer A> ? A : never;

const isDestinationKind = (name: string): name is DestinationKind =>
  Object.hasOwn(routes, name);

export type DestinationOf<K extends DestinationKind> = K extends DestinationKind
  ? { readonly kind: K } & {
      readonly [P in keyof Routes[K]["params"]]: ParamValue<
        Routes[K]["params"][P]
      >;
    }
  : never;

export type Destination = DestinationOf<DestinationKind>;

export type TabKind = {
  [K in DestinationKind]: Routes[K] extends { readonly tab: true } ? K : never;
}[DestinationKind];

export const destinationKinds: ReadonlyArray<DestinationKind> =
  Object.keys(routes).filter(isDestinationKind);

export const isTab = (name: string): name is TabKind =>
  isDestinationKind(name) && "tab" in routes[name];

const specOf = (kind: DestinationKind): RouteSpec => routes[kind];

/** Whether a destination of `kind` may carry a `SaltedId`, which a link from elsewhere cannot hold. */
export const hasSaltedParam = (kind: DestinationKind): boolean =>
  Object.values(specOf(kind).params).some((codec) => codec.salted === true);

/**
 * A segment's `%` escapes written with `~` (a literal `~` as `~~`): the result
 * holds no `%` and no `/`, so it reads the same however often a router decodes
 * it. expo-router 58 decodes a dynamic segment twice (once matching the path,
 * once in `useLocalSearchParams`), which turns `%252F` into a separator.
 * A segment of only dots is escaped too, since the browser drops `.` and `..`.
 */
export const encodeSegment = (value: string): string => {
  const segment = encodeURIComponent(value)
    .replaceAll("~", "~~")
    .replaceAll("%", "~");
  return /^\.+$/.test(segment) ? segment.replaceAll(".", "~2E") : segment;
};

export const decodeSegment = (segment: string): string | null => {
  try {
    return decodeURIComponent(
      segment.replace(/~(~|[0-9A-Fa-f]{2})/g, (_escape, code: string) =>
        code === "~" ? "%7E" : `%${code}`,
      ),
    );
  } catch {
    return null;
  }
};

const fieldsOf = (
  destination: Destination,
): Readonly<Record<string, unknown>> => destination;

/** The path that opens a destination; throws when a param is empty, which would drop its segment. */
export const pathOf = (destination: Destination): string =>
  specOf(destination.kind).pattern.replace(
    /\[(\w+)\]/g,
    (_match, name: string) => {
      const codec = specOf(destination.kind).params[name];
      const value = fieldsOf(destination)[name];
      const segment = codec ? codec.format(value) : String(value);
      if (segment === "")
        throw new Error(`A ${destination.kind} destination needs its ${name}`);
      return encodeSegment(segment);
    },
  );

/** Whether `value` names a destination of `kind`: each param reads back through its codec. */
const isDestinationOf = <K extends DestinationKind>(
  kind: K,
  value: Readonly<Record<string, unknown>>,
): value is DestinationOf<K> =>
  value.kind === kind &&
  Object.entries(specOf(kind).params).every(
    ([name, codec]) => codec.parse(codec.format(value[name])) !== null,
  );

type RawParams = Readonly<
  Record<string, string | ReadonlyArray<string> | undefined>
>;

/** The destination a screen of `kind` shows for its raw route params; null when they do not name one. */
export const destinationFromParams = <K extends DestinationKind>(
  kind: K,
  raw: RawParams,
): DestinationOf<K> | null => {
  const fields: Record<string, unknown> = { kind };
  for (const [name, codec] of Object.entries(specOf(kind).params)) {
    const value = raw[name];
    const segment = typeof value === "string" ? decodeSegment(value) : null;
    const parsed = segment === null ? null : codec.parse(segment);
    if (parsed === null) return null;
    fields[name] = parsed;
  }
  return isDestinationOf(kind, fields) ? fields : null;
};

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

/** The destination a path opens, as expo-router matches it: static segments before dynamic ones. */
export const destinationOfPath = (path: string): Destination | null => {
  for (const { kind, raw } of pathMatches(path)) {
    const destination = destinationFromParams(kind, raw);
    if (destination) return destination;
  }
  return null;
};

export const sectionOf = (destination: Destination): Section =>
  specOf(destination.kind).section;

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
    case "chat":
    case "lnAddressPay":
      return "contacts";
    case "contactEdit":
    case "contactPay":
      return "contact";
    case "bankPaymentOffer":
      return "chat";
    case "profileEdit":
      return "profile";
    case "walletHistory":
    case "topup":
    case "onchainSend":
    case "onchainTransfer":
    case "manualPay":
    case "bankPayment":
    case "lnInvoicePay":
    case "cashuTokens":
    case "cashuTokenEmit":
      return "wallet";
    case "transaction":
    case "recurringPaymentNew":
    case "recurringPayment":
      return "walletHistory";
    case "recurringPaymentEdit":
      return "recurringPayment";
    case "topupNoAmount":
    case "topupInvoice":
    case "onchainReceive":
      return "topup";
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
    case "bankPaymentNew":
      return "proxyPayments";
    case "settingsLanguage":
    case "settingsAppearance":
    case "settingsUnits":
    case "settingsTutorial":
    case "settingsSupport":
    case "settingsWhatsNew":
    case "settingsBlocked":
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
      return "advanced";
    case "advancedInspectorTimeline":
    case "advancedPushDebug":
      return "advancedInspector";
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
    case "cashuToken":
      return "cashuTokens";
  }
};

/**
 * The screen above a destination of `kind` with `params`: it keeps the params
 * its own kind shares with them, or goes a level higher when they do not
 * parse; null on a tab root.
 */
export const upOfParams = (
  kind: DestinationKind,
  params: Readonly<Record<string, unknown>>,
): Destination | null => {
  const upKind = upKindOf(kind);
  if (upKind === null) return null;
  const up: Record<string, unknown> = { kind: upKind };
  for (const name of Object.keys(specOf(upKind).params))
    up[name] = params[name];
  return isDestinationOf(upKind, up) ? up : upOfParams(upKind, params);
};

/**
 * The screen one level up, which back opens only when nothing is behind the
 * current screen, as after a cold start on a deep link; null on a tab root.
 */
export const upOf = (destination: Destination): Destination | null =>
  upOfParams(destination.kind, destination);
