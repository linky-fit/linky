import { Listing, parsePubkey } from "@linky-fit/linkstr";
import { ContactId, MessageId } from "@linky-fit/linksync";
import {
  buildUnknownContactId,
  readUnknownContactIdPubkey,
} from "@linky-fit/linky-core/lib/contactIdentity";
import { extractCashuTokenFromText } from "@linky-fit/linky-core/lib/tokenText";
import { Schema } from "effect";
import {
  destinationFromParams,
  encodeSegment,
  hasSaltedParam,
  listingKey,
  pathMatches,
  pathOf,
  serviceUrlId,
  upOfParams,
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

const isListingWireId = Schema.is(Listing.fields.id);

const decode = (text: string): string | null => {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
};

const transcode = (segment: string): string | null => {
  const value = decode(segment);
  return value === null ? null : encodeSegment(value);
};

const chatPath = (
  rawChat: string,
  rawOffer: string | undefined,
  salt: string,
): string => {
  const chat = decode(rawChat) ?? "";
  const contact = ContactId.fromUnknown(chat);
  if (contact.ok) {
    const offer = rawOffer === undefined ? null : decode(rawOffer);
    return pathOf(
      offer
        ? {
            kind: "bankPaymentOffer",
            id: contact.value,
            offerId: saltedId(offer, salt),
          }
        : { kind: "chat", id: contact.value },
    );
  }
  // The Vite app opens an unknown sender's offer as the conversation.
  const unknownChat = buildUnknownContactId(readUnknownContactIdPubkey(chat));
  return pathOf(
    unknownChat === null
      ? { kind: "contacts" }
      : { kind: "chat", id: saltedId(unknownChat, salt) },
  );
};

const listingPath = (
  rawAuthor: string,
  rawListingId: string,
  rawMessageId: string | undefined,
  salt: string,
): string => {
  const author = parsePubkey(decode(rawAuthor) ?? "");
  const listingId = decode(rawListingId);
  if (author === null || !isListingWireId(listingId))
    return pathOf({ kind: "listings" });
  const id = saltedId(listingKey(author, listingId), salt);
  if (rawMessageId === undefined) return pathOf({ kind: "listing", id });
  const messageId = MessageId.fromUnknown(decode(rawMessageId));
  return pathOf(
    messageId.ok
      ? { kind: "sharedListing", id, messageId: messageId.value }
      : { kind: "listings" },
  );
};

/**
 * The path an old `#route` link opens, or null to leave the URL alone. Only a
 * bare route hash on the root URL maps: a hash with a query, a token, or a
 * shape no destination has (`#add/…`, `#linkauth?…`, `#nostrconnect…`, a bank
 * payment, invoice or lightning address payload) is a command for the
 * inbound-link handling. A param leaves the fragment only as a `SaltedId`
 * computed under `salt` or as a local id that parses; a destination whose
 * param is neither opens the nearest destination up whose params parse.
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
    const serviceUrl = decode(fragment.slice(prefix.length))?.trim();
    return serviceUrl
      ? pathOf({ kind, id: serviceUrlId(kind, serviceUrl, salt) })
      : null;
  }
  const chat = CHAT.exec(fragment);
  if (chat?.[1] !== undefined) return chatPath(chat[1], chat[2], salt);
  const listing = LISTING.exec(fragment);
  if (listing?.[1] !== undefined && listing[2] !== undefined)
    return listingPath(listing[1], listing[2], listing[3], salt);
  const segments = (ALIASES.get(fragment) ?? fragment)
    .split("/")
    .map(transcode);
  if (segments.some((segment) => segment === null)) return null;
  const matches = pathMatches(`/${segments.join("/")}`).filter(
    ({ kind }) => !hasSaltedParam(kind),
  );
  for (const { kind, raw } of matches) {
    const destination = destinationFromParams(kind, raw);
    if (destination !== null) return pathOf(destination);
  }
  const up = matches[0] && upOfParams(matches[0].kind, matches[0].raw);
  return up ? pathOf(up) : null;
};
