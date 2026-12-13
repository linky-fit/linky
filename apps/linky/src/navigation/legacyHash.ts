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
  saltedId,
  type DestinationKind,
  type ServiceKind,
} from "./routes";

const ALIASES = new Map<string, string>([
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
    if (isUnknownContactId(id)) {
      const unk = buildUnknownContactId(readUnknownContactIdPubkey(id));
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
