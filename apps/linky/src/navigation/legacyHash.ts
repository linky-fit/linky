import { extractCashuTokenFromText } from "@linky-fit/linky-core/lib/tokenText";
import { UNKNOWN_CONTACT_ID_PREFIX } from "@linky-fit/linky-core/utils/constants";
import { destinationOfPath, encodeSegment, pathOf } from "./routes";

/** Hashes the Vite app still parses under an older name. */
const ALIASES: Readonly<Record<string, string>> = {
  "": "contacts",
  "settings/proxy-payments": "proxy",
  "evolu-data": "evolu-current-data",
  "profile/claim-lightning": "profile/edit",
};

const transcode = (segment: string): string | null => {
  try {
    return encodeSegment(decodeURIComponent(segment));
  } catch {
    return null;
  }
};

/**
 * The path an old `#route` link opens, or null to leave the URL alone. Only a
 * bare route hash on the root URL maps: a hash with a query, a token, or a
 * shape no destination has (`#add/…`, `#linkauth?…`, `#nostrconnect…`, a bank
 * payment or invoice payload) is a command for the inbound-link handling.
 */
export const legacyHashRedirect = (href: string): string | null => {
  const hashIndex = href.indexOf("#");
  if (hashIndex < 0) return null;
  const url = new URL(href);
  if (url.pathname !== "/" || url.search !== "") return null;
  const fragment = href.slice(hashIndex + 1);
  if (fragment.includes("?") || extractCashuTokenFromText(fragment) !== null)
    return null;
  const segments = (ALIASES[fragment] ?? fragment).split("/").map(transcode);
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
