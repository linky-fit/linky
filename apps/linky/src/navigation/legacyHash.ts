import { parsePubkey } from "@linky-fit/linkstr";
import {
  buildUnknownContactId,
  isUnknownContactId,
  readUnknownContactIdPubkey,
} from "@linky-fit/linky-core/lib/contactIdentity";
import { extractCashuTokenFromText } from "@linky-fit/linky-core/lib/tokenText";
import {
  paramId,
  pathMatches,
  pathOf,
  routeFromParams,
  routePath,
  routes,
  type DestinationKind,
  type ServiceKind,
} from "./routes";
import { saltedId } from "./saltedId";

/** Hashes the Vite app still parses under an older name. */
const ALIASES: ReadonlyMap<string, string> = new Map([
  ["", "contacts"],
  ["settings/proxy-payments", "proxy"],
  ["evolu-data", "evolu-current-data"],
  ["profile/claim-lightning", "profile/edit"],
]);

/** Hashes whose whole tail is one service URL, as the Vite app reads them. */
const SERVICE_PREFIXES: ReadonlyArray<readonly [string, ServiceKind]> = [
  ["advanced/mint/", "mint"],
  ["nostr-relay/", "nostrRelay"],
  ["evolu-server/", "evoluServer"],
];

const CHAT = /^chat\/([^/]+)(?:\/bank-payment-offer\/([^/]+))?$/;
const LISTING = /^collaboration\/listings\/([^/]+)\/([^/]+)(?:\/m\/([^/]+))?$/;

/** A segment as the Vite app read it: decoded and trimmed, null when empty or malformed. */
const decodeSegment = (text: string): string | null => {
  try {
    return decodeURIComponent(text).trim() || null;
  } catch {
    return null;
  }
};

const sectionRoot = (kind: DestinationKind): string =>
  routePath({ kind: routes[kind].section });

const chatPath = (
  chat: string | null,
  offer: string | null,
  salt: string,
): string => {
  if (chat === null) return sectionRoot("chat");
  if (isUnknownContactId(chat)) {
    // The Vite app opens an unknown sender's offer as the conversation.
    const unknown = buildUnknownContactId(readUnknownContactIdPubkey(chat));
    return unknown === null
      ? sectionRoot("chat")
      : pathOf({ kind: "chat", id: unknown }, salt);
  }
  return pathOf(
    offer === null
      ? { kind: "chat", id: chat }
      : { kind: "bankPaymentOffer", id: chat, offerId: offer },
    salt,
  );
};

const listingPath = (
  rawAuthor: string,
  rawListingId: string,
  rawMessageId: string | undefined,
  salt: string,
): string => {
  const author = parsePubkey(decodeSegment(rawAuthor) ?? "");
  const listingId = decodeSegment(rawListingId);
  const messageId =
    rawMessageId === undefined ? undefined : decodeSegment(rawMessageId);
  if (author === null || listingId === null || messageId === null)
    return sectionRoot("listing");
  const id = paramId("listing", "id", { author, listingId }, salt);
  return routePath(
    messageId === undefined
      ? { kind: "listing", id }
      : { kind: "sharedListing", id, messageId: saltedId(messageId, salt) },
  );
};

/** A hash shaped like a path: each dynamic segment's text salted as an id is, or its section's root when one is empty. */
const patternPath = (fragment: string, salt: string): string | null => {
  const match = pathMatches(`/${fragment}`)[0];
  if (match === undefined) return null;
  const ids: Record<string, string> = {};
  for (const [name, raw] of Object.entries(match.raw)) {
    const text = decodeSegment(raw);
    if (text === null) return sectionRoot(match.kind);
    ids[name] = saltedId(text, salt);
  }
  const route = routeFromParams(match.kind, ids);
  return route && routePath(route);
};

/**
 * The path an old `#route` link opens, or null to leave the URL alone. Only a
 * bare route hash on the root URL maps: a hash with a query, a token, or a
 * shape no destination has (`#add/…`, `#linkauth?…`, `#nostrconnect…`, a bank
 * payment, invoice or lightning address payload) is a command for the
 * inbound-link handling. Every value leaves the fragment only as its
 * `SaltedId` under `salt`; a value the redirect cannot read opens its
 * section's root.
 */
export const legacyHashRedirect = (
  href: string,
  salt: string,
): string | null => {
  const hashIndex = href.indexOf("#");
  if (hashIndex < 0) return null;
  const url = new URL(href);
  if (url.pathname !== "/" || url.search !== "") return null;
  const fragment = href.slice(hashIndex + 1);
  if (fragment.includes("?") || extractCashuTokenFromText(fragment) !== null)
    return null;
  const service = SERVICE_PREFIXES.find(
    ([prefix]) => fragment.startsWith(prefix) && fragment !== `${prefix}new`,
  );
  if (service !== undefined) {
    const [prefix, kind] = service;
    const serviceUrl = decodeSegment(fragment.slice(prefix.length));
    return serviceUrl === null
      ? sectionRoot(kind)
      : pathOf({ kind, id: serviceUrl }, salt);
  }
  const chat = CHAT.exec(fragment);
  if (chat?.[1] !== undefined)
    return chatPath(
      decodeSegment(chat[1]),
      chat[2] === undefined ? null : decodeSegment(chat[2]),
      salt,
    );
  const listing = LISTING.exec(fragment);
  if (listing?.[1] !== undefined && listing[2] !== undefined)
    return listingPath(listing[1], listing[2], listing[3], salt);
  return patternPath(ALIASES.get(fragment) ?? fragment, salt);
};
