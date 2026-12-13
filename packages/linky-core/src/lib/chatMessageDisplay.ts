import { parseSharedListingMessage } from "@linky-fit/linkstr";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";
import type { Translate } from "../i18n/index";
import { formatShortNpub, previewTokenText } from "../utils/formatting";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import * as BL from "./bankPaymentOfferLabels";
import * as PRM from "./paymentRequestMessage";
import * as PM from "./privateImageMessage";
import { extractCashuTokenFromText } from "./tokenText";
const NPUB_RE =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?/gi;
const fmtInline = (s: string) =>
  s
    .replace(NPUB_RE, (m) => {
      const n = normalizeNpubIdentifier(m);
      return n ? formatShortNpub(n) : m;
    })
    .replace(
      /cashu[0-9A-Za-z_-]+={0,2}/gi,
      (m) => previewTokenText(extractCashuTokenFromText(m)) ?? m,
    );
export const chatMessagePlainText = (c: string): string => {
  const s = parseSharedListingMessage(c);
  return s ? s.note || s.shared.listing.title : c;
};
export const formatChatMessagePreviewText = (p: {
  content: string;
  deleted?: boolean | undefined;
  direction?: "in" | "out" | null;
  formatDisplayedAmountText: (amountSat: number) => string;
  t: Translate;
}): string => {
  const { content: c, t } = p;
  if (p.deleted) return t("chatMessageDeleted");
  const out = p.direction === "out";
  const sh = parseSharedListingMessage(c);
  if (sh)
    return sh.note
      ? fmtInline(sh.note)
      : t("chatListingMessage").replace("{title}", sh.shared.listing.title);
  const img = PM.parsePrivateImageMessage(c);
  if (img) return PM.privateImagePreviewText(t, img);
  const ofr = decodeBankPaymentOffer(c);
  if (ofr) {
    if (ofr.status === "offered")
      return t(
        out
          ? "bankPaymentOfferPreviewOutgoing"
          : "bankPaymentOfferPreviewIncoming",
      ).replace("{amount}", ofr.amountText);
    const unm = BL.getUnmatchedBankPaymentOfferStatus(ofr);
    return unm === "canceled"
      ? t("bankPaymentOfferPreviewCanceled")
      : `${t("bankPaymentOfferTitle")}: ${BL.getBankPaymentOfferStatusLabel(unm ?? ofr.status, false, t)}`;
  }
  const req = PRM.parseCashuPaymentRequestMessage(c);
  if (req)
    return req.amount === null
      ? t(
          out
            ? "paymentRequestPreviewOutgoingAnyAmount"
            : "paymentRequestPreviewIncomingAnyAmount",
        )
      : t(
          out
            ? "paymentRequestPreviewOutgoing"
            : "paymentRequestPreviewIncoming",
        ).replace("{amount}", p.formatDisplayedAmountText(req.amount));
  if (PRM.parseLinkyPaymentRequestDeclineMessage(c))
    return t(
      out
        ? "paymentRequestDeclinedPreviewOutgoing"
        : "paymentRequestDeclinedPreviewIncoming",
    );
  return fmtInline(c);
};
