import { decodeNpub } from "@linky-fit/linkstr";
import type { ScanDestination } from "../react/wallet/useScannedTextHandler";
import { parseNativeDeepLinkUrl } from "../utils/deepLinks";
import { ContactId } from "./evoluIds";
import { NOTIFICATION_OPEN_HASH_PARAM } from "./notificationOpenTarget";
import { readNostrConnectUriFromHash } from "./siteLogin";
import { extractCashuTokenFromText } from "./tokenText";
export type InboundLink =
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "SharedProfile"; readonly npub: string }
  | { readonly _tag: "Destination"; readonly destination: ScanDestination }
  | { readonly _tag: "Route"; readonly route: string }
  | { readonly _tag: "NotificationOpen"; readonly detail: unknown };
const dec = (v: string) => {
  try {
    return decodeURIComponent(v).trim() || null;
  } catch {
    return null;
  }
};
const seg = (h: string, p: string) =>
  h.startsWith(p) ? dec(h.slice(p.length)) : null;
const pos = (t: string | null) => {
  const n = Number(t ?? "");
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const dest = (raw: string): ScanDestination | null => {
  if (raw.startsWith("#wallet/onchain/send?")) {
    const q = new URLSearchParams(raw.slice(21));
    const amount = pos(q.get("amount"));
    return {
      route: "onchainSend",
      payoutAddress: q.get("address")?.trim() ?? "",
      ...(amount === null ? {} : { amount }),
    };
  }
  if (raw.startsWith("#wallet/recurring/new?")) {
    const q = new URLSearchParams(raw.slice(22));
    const cid = q.get("contact")?.trim();
    if (ContactId.is(cid))
      return {
        route: "recurringPaymentNew",
        contactId: cid,
        amountSat: pos(q.get("amount")),
      };
  }
  const h = raw.split("?")[0] ?? raw;
  const inv = seg(h, "#payinvoice/");
  if (inv) return { route: "lnInvoicePay", invoice: inv };
  const ln = seg(h, "#payln/");
  if (ln) return { route: "lnAddressPay", lnAddress: ln };
  const bp = "#wallet/bank-payment/";
  if (h.startsWith(bp) && h !== `${bp}new`) {
    const p = h.slice(bp.length);
    const spd = dec(p.endsWith("/edit") ? p.slice(0, -5) : p);
    if (spd) return { route: "bankPayment", spdPayload: spd };
  }
  return null;
};
export const readInboundFragment = (hash: string): InboundLink | null => {
  if (!hash.startsWith("#")) return null;
  const qi = hash.indexOf("?");
  const notif =
    qi < 0
      ? null
      : new URLSearchParams(hash.slice(qi + 1)).get(
          NOTIFICATION_OPEN_HASH_PARAM,
        );
  if (notif) return { _tag: "NotificationOpen", detail: notif };
  const login =
    readNostrConnectUriFromHash(hash) ??
    (/^#linkauth\?/.test(hash) ? hash.slice(1) : null);
  if (login) return { _tag: "Text", text: login };
  const npub = /^#add\/(npub1[a-z0-9]+)$/i.exec(hash)?.[1]?.toLowerCase();
  if (npub && decodeNpub(npub)) return { _tag: "SharedProfile", npub };
  const tok = extractCashuTokenFromText(hash);
  if (tok) return { _tag: "Text", text: `cashu:${tok}` };
  const d = dest(hash);
  return d
    ? { _tag: "Destination", destination: d }
    : { _tag: "Route", route: hash.slice(1).split("?")[0] ?? "" };
};
export const readInboundUrl = (url: string): InboundLink | null => {
  const t = url.trim();
  if (/^linky:\/*/i.test(t)) {
    const r = t.replace(/^linky:\/*/i, "");
    return readInboundFragment(r.startsWith("#") ? r : `#${r}`);
  }
  const scan = parseNativeDeepLinkUrl(t);
  return scan ? { _tag: "Text", text: scan.text } : null;
};
