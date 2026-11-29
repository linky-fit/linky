import { extractCashuTokenFromText } from "@linky-fit/linky-core/lib/tokenText";
import { UNKNOWN_CONTACT_ID_PREFIX } from "@linky-fit/linky-core/utils/constants";
import {
  destinationOfPath,
  encodeSegment,
  pathOf,
  serviceUrlId,
  type ServiceKind,
} from "./routes";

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

/**
 * The path an old `#route` link opens, or null to leave the URL alone. Only a
 * bare route hash on the root URL maps: a hash with a query, a token, or a
 * shape no destination has (`#add/…`, `#linkauth?…`, `#nostrconnect…`, a bank
 * payment, invoice or lightning address payload) is a command for the
 * inbound-link handling. A service URL maps to its `serviceUrlId` under `salt`.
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
  const segments = (ALIASES.get(fragment) ?? fragment)
    .split("/")
    .map(transcode);
  if (segments.some((segment) => segment === null)) return null;
  const destination = destinationOfPath(`/${segments.join("/")}`);
  if (destination === null) return null;
  // The Vite app opens an unknown sender's offer as the conversation.
  if (
    destination.kind === "bankPaymentOffer" &&
    destination.id.toLowerCase().startsWith(UNKNOWN_CONTACT_ID_PREFIX)
  )
    return pathOf({ kind: "chat", id: destination.id });
  return pathOf(destination);
};
