import { decodeNpub } from "@linky-fit/linkstr";
import type { ScanDestination } from "../react/wallet/useScannedTextHandler";
import { parseNativeDeepLinkUrl } from "../utils/deepLinks";
import {
  buildNfcProfileUrl,
  parseProfileShareUrl,
} from "../utils/profileShareUrl";
import { ContactId } from "./evoluIds";
import { readNostrConnectUriFromHash } from "./siteLogin";
import { NOTIFICATION_OPEN_HASH_PARAM } from "./notificationOpenTarget";
import { extractCashuTokenFromText } from "./tokenText";

/** What a link opened from outside the app asks for. */
export type InboundLink =
  /** Handled as the same text typed by the user: an npub, a token, a site's login. */
  | { readonly _tag: "Text"; readonly text: string }
  /** A linky.fit profile page's link: the peer is saved and the conversation opens. */
  | { readonly _tag: "SharedProfile"; readonly npub: string }
  /** A payment screen, opened with its details for the user to confirm. */
  | { readonly _tag: "Destination"; readonly destination: ScanDestination }
  /** A screen, named as the Vite app's hash without `#` and query. */
  | { readonly _tag: "Route"; readonly route: string }
  /** A tapped notification: the target its service worker handed over, opened as the Vite app opens it. */
  | { readonly _tag: "NotificationOpen"; readonly detail: unknown };

const ADD_CONTACT_HASH = /^#add\/(npub1[a-z0-9]+)$/i;
const LINKAUTH_HASH = /^#linkauth\?/;
const ONCHAIN_SEND_HASH = "#wallet/onchain/send?";
const RECURRING_PAYMENT_NEW_HASH = "#wallet/recurring/new?";
const BANK_PAYMENT_PREFIX = "#wallet/bank-payment/";
const BANK_PAYMENT_EDIT_SUFFIX = "/edit";

/** The link a linky.fit profile page opens: `#add/<npub>`. */
export const readAddContactNpubFromHash = (hash: string): string | null => {
  const npub = ADD_CONTACT_HASH.exec(hash)?.[1]?.toLowerCase();
  return npub && decodeNpub(npub) ? npub : null;
};

/** A `#linkauth?…` web link, with the fragment kept as the signer parses it. */
export const readLinkauthLinkFromHash = (hash: string): string | null =>
  LINKAUTH_HASH.test(hash) ? hash.slice(1) : null;

const decodeSegment = (value: string): string | null => {
  try {
    return decodeURIComponent(value).trim() || null;
  } catch {
    return null;
  }
};

const segmentAfter = (hash: string, prefix: string): string | null =>
  hash.startsWith(prefix) ? decodeSegment(hash.slice(prefix.length)) : null;

const positiveAmount = (text: string | null): number | null => {
  const amount = Number(text ?? "");
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
};

/** The payment screens the Vite app's hash router opens with a payload. */
const readDestinationFromHash = (rawHash: string): ScanDestination | null => {
  if (rawHash.startsWith(ONCHAIN_SEND_HASH)) {
    const query = new URLSearchParams(rawHash.slice(ONCHAIN_SEND_HASH.length));
    const amount = positiveAmount(query.get("amount"));
    return {
      route: "onchainSend",
      payoutAddress: query.get("address")?.trim() ?? "",
      ...(amount === null ? {} : { amount }),
    };
  }
  if (rawHash.startsWith(RECURRING_PAYMENT_NEW_HASH)) {
    const query = new URLSearchParams(
      rawHash.slice(RECURRING_PAYMENT_NEW_HASH.length),
    );
    const contactId = query.get("contact")?.trim();
    if (ContactId.is(contactId))
      return {
        route: "recurringPaymentNew",
        contactId,
        amountSat: positiveAmount(query.get("amount")),
      };
  }
  const hash = rawHash.split("?")[0] ?? rawHash;
  const invoice = segmentAfter(hash, "#payinvoice/");
  if (invoice) return { route: "lnInvoicePay", invoice };
  const lnAddress = segmentAfter(hash, "#payln/");
  if (lnAddress) return { route: "lnAddressPay", lnAddress };
  if (
    hash.startsWith(BANK_PAYMENT_PREFIX) &&
    hash !== `${BANK_PAYMENT_PREFIX}new`
  ) {
    const payload = hash.slice(BANK_PAYMENT_PREFIX.length);
    const spdPayload = decodeSegment(
      payload.endsWith(BANK_PAYMENT_EDIT_SUFFIX)
        ? payload.slice(0, -BANK_PAYMENT_EDIT_SUFFIX.length)
        : payload,
    );
    if (spdPayload) return { route: "bankPayment", spdPayload };
  }
  return null;
};

/** The target in a `#<route>?notificationOpen=<detail>` fragment, which a notification's service worker opens the app with. */
const readNotificationOpenFromHash = (hash: string): string | null => {
  const queryIndex = hash.indexOf("?");
  return queryIndex < 0
    ? null
    : new URLSearchParams(hash.slice(queryIndex + 1)).get(
        NOTIFICATION_OPEN_HASH_PARAM,
      );
};

/**
 * What a web link's fragment asks for, read in the order the Vite app reads
 * it: a tapped notification's target, a site's login, a shared profile, a
 * token anywhere in it, a payment screen, and otherwise the screen its hash
 * names. Null for no fragment.
 */
export const readInboundFragment = (hash: string): InboundLink | null => {
  if (!hash.startsWith("#")) return null;
  const notification = readNotificationOpenFromHash(hash);
  if (notification) return { _tag: "NotificationOpen", detail: notification };
  const login =
    readNostrConnectUriFromHash(hash) ?? readLinkauthLinkFromHash(hash);
  if (login) return { _tag: "Text", text: login };
  const npub = readAddContactNpubFromHash(hash);
  if (npub) return { _tag: "SharedProfile", npub };
  const token = extractCashuTokenFromText(hash);
  if (token) return { _tag: "Text", text: `cashu:${token}` };
  const destination = readDestinationFromHash(hash);
  if (destination) return { _tag: "Destination", destination };
  return { _tag: "Route", route: hash.slice(1).split("?")[0] ?? "" };
};

const LINKY_SCHEME = /^linky:\/*/i;

/**
 * What a URL the system hands the app asks for: an NFC profile, a `nostr:`, `cashu:` or
 * `nostrconnect:` link as the Capacitor shell passes it on, or a `linky://`
 * link carrying what a web link's fragment carries (`linky://add/<npub>`,
 * `linky://chat/<id>`). Null for a URL that is none of these.
 */
export const readInboundUrl = (url: string): InboundLink | null => {
  const trimmed = url.trim();
  if (LINKY_SCHEME.test(trimmed)) {
    const rest = trimmed.replace(LINKY_SCHEME, "");
    return readInboundFragment(rest.startsWith("#") ? rest : `#${rest}`);
  }
  const profile = parseProfileShareUrl(trimmed);
  if (
    profile?.kind === "npub" &&
    trimmed === buildNfcProfileUrl(profile.npub)
  ) {
    return { _tag: "SharedProfile", npub: profile.npub };
  }
  const scanText = parseNativeDeepLinkUrl(trimmed);
  return scanText ? { _tag: "Text", text: scanText.text } : null;
};
