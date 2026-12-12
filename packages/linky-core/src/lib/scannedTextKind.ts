import { isLinkauthLink } from "@linky-fit/linkauth/signer";
import { isLightningAddress } from "@linky-fit/linkshu";
import { decodeNpub, parseNostrConnectUri } from "@linky-fit/linkstr";
import { isBankPaymentPayload } from "@linky-fit/proxy-payment";
import { parseNativeDeepLinkUrl } from "../utils/deepLinks";
import type { InboundLink } from "./inboundLink";
import { extractCashuTokenFromText } from "./tokenText";
export const scannedTextKind = (rawText: string) => {
  const raw = rawText.trim();
  const text = (parseNativeDeepLinkUrl(raw)?.text ?? raw).trim();
  if (parseNostrConnectUri(text)) return "nostrConnectLogin" as const;
  if (isLinkauthLink(text)) return "linkauthLogin" as const;
  if (/^bitcoin:/i.test(text)) return "bitcoinUri" as const;
  if (isBankPaymentPayload(text)) return "bankPayment" as const;
  const bare = text.replace(/^(nostr|lightning|cashu):(\/\/)?/i, "").trim();
  if (/^creq/i.test(bare)) return "paymentRequest" as const;
  if (extractCashuTokenFromText(text)) return "token" as const;
  if (decodeNpub(bare)) return "npub" as const;
  if (isLightningAddress(bare)) return "lightningAddress" as const;
  if (/^lnurl/i.test(bare)) return "lnurl" as const;
  if (/^(lnbc|lntb|lnbcrt)/i.test(bare)) return "invoice" as const;
  return "unsupported" as const;
};
export const inboundLinkKind = (link: InboundLink): string =>
  link._tag === "Text"
    ? scannedTextKind(link.text)
    : link._tag === "SharedProfile"
      ? "sharedProfile"
      : link._tag === "Destination"
        ? link.destination.route
        : link._tag === "Route"
          ? "route"
          : "notification";
