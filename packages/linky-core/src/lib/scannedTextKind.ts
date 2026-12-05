import { isLinkauthLink } from "@linky-fit/linkauth/signer";
import { isLightningAddress } from "@linky-fit/linkshu";
import { decodeNpub, parseNostrConnectUri } from "@linky-fit/linkstr";
import { isBankPaymentPayload } from "@linky-fit/proxy-payment";
import { parseNativeDeepLinkUrl } from "../utils/deepLinks";
import type { InboundLink } from "./inboundLink";
import { extractCashuTokenFromText } from "./tokenText";

/** What scanned or linked text is, named without any of its text, which can be a secret. */
export type ScannedTextKind =
  | "bankPayment"
  | "bitcoinUri"
  | "invoice"
  | "lightningAddress"
  | "linkauthLogin"
  | "lnurl"
  | "nostrConnectLogin"
  | "npub"
  | "paymentRequest"
  | "token"
  | "unsupported";

const PREFIXES = /^(nostr|lightning|cashu):(\/\/)?/i;

/** Names `text` the way the scanned-text handler would treat it, for the inspector. */
export const scannedTextKind = (rawText: string): ScannedTextKind => {
  const raw = rawText.trim();
  const text = (parseNativeDeepLinkUrl(raw)?.text ?? raw).trim();
  if (parseNostrConnectUri(text)) return "nostrConnectLogin";
  if (isLinkauthLink(text)) return "linkauthLogin";
  if (/^bitcoin:/i.test(text)) return "bitcoinUri";
  if (isBankPaymentPayload(text)) return "bankPayment";
  const bare = text.replace(PREFIXES, "").trim();
  if (/^creq/i.test(bare)) return "paymentRequest";
  if (extractCashuTokenFromText(text)) return "token";
  if (decodeNpub(bare)) return "npub";
  if (isLightningAddress(bare)) return "lightningAddress";
  if (/^lnurl/i.test(bare)) return "lnurl";
  if (/^(lnbc|lntb|lnbcrt)/i.test(bare)) return "invoice";
  return "unsupported";
};

/** Names what a link asks for, for the inspector. */
export const inboundLinkKind = (link: InboundLink): string => {
  switch (link._tag) {
    case "Text":
      return scannedTextKind(link.text);
    case "SharedProfile":
      return "sharedProfile";
    case "Destination":
      return link.destination.route;
    case "Route":
      return "route";
    case "NotificationOpen":
      return "notification";
  }
};
