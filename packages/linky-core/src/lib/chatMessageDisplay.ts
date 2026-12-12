import { parseSharedListingMessage } from "@linky-fit/linkstr";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";
import type { Translate } from "../i18n/index";
import { formatShortNpub, previewTokenText } from "../utils/formatting";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import {
  getBankPaymentOfferStatusLabel,
  getUnmatchedBankPaymentOfferStatus,
} from "./bankPaymentOfferLabels";
import {
  parseCashuPaymentRequestMessage,
  parseLinkyPaymentRequestDeclineMessage,
} from "./paymentRequestMessage";
import {
  parsePrivateImageMessage,
  privateImagePreviewText,
} from "./privateImageMessage";
import { extractCashuTokenFromText } from "./tokenText";

const NPUB_RE =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?/gi;
const CASHU_RE = /cashu[0-9A-Za-z_-]+={0,2}/gi;

const formatInline = (content: string): string =>
  content
    .replace(NPUB_RE, (m) => {
      const n = normalizeNpubIdentifier(m);
      return n ? formatShortNpub(n) : m;
    })
    .replace(
      CASHU_RE,
      (m) => previewTokenText(extractCashuTokenFromText(m)) ?? m,
    );

export const chatMessagePlainText = (content: string): string => {
  const shared = parseSharedListingMessage(content);
  return shared ? shared.note || shared.shared.listing.title : content;
};

export const formatChatMessagePreviewText = ({
  content,
  deleted = false,
  direction,
  formatDisplayedAmountText,
  t,
}: {
  content: string;
  deleted?: boolean | undefined;
  direction?: "in" | "out" | null;
  formatDisplayedAmountText: (amountSat: number) => string;
  t: Translate;
}): string => {
  if (deleted) return t("chatMessageDeleted");
  const shared = parseSharedListingMessage(content);
  if (shared)
    return shared.note
      ? formatInline(shared.note)
      : t("chatListingMessage").replace("{title}", shared.shared.listing.title);
  const img = parsePrivateImageMessage(content);
  if (img) return privateImagePreviewText(t, img);
  const offer = decodeBankPaymentOffer(content);
  if (offer) {
    if (offer.status === "offered")
      return t(
        direction === "out"
          ? "bankPaymentOfferPreviewOutgoing"
          : "bankPaymentOfferPreviewIncoming",
      ).replace("{amount}", offer.amountText);
    const unmatched = getUnmatchedBankPaymentOfferStatus(offer);
    if (unmatched === "canceled") return t("bankPaymentOfferPreviewCanceled");
    return `${t("bankPaymentOfferTitle")}: ${getBankPaymentOfferStatusLabel(unmatched ?? offer.status, false, t)}`;
  }
  const req = parseCashuPaymentRequestMessage(content);
  if (req) {
    if (req.amount === null)
      return t(
        direction === "out"
          ? "paymentRequestPreviewOutgoingAnyAmount"
          : "paymentRequestPreviewIncomingAnyAmount",
      );
    return t(
      direction === "out"
        ? "paymentRequestPreviewOutgoing"
        : "paymentRequestPreviewIncoming",
    ).replace("{amount}", formatDisplayedAmountText(req.amount));
  }
  if (parseLinkyPaymentRequestDeclineMessage(content))
    return t(
      direction === "out"
        ? "paymentRequestDeclinedPreviewOutgoing"
        : "paymentRequestDeclinedPreviewIncoming",
    );
  return formatInline(content);
};
