import { isFeatureEnabled } from "../platform/features";
import type { Translate } from "../i18n/index";
import { formatShortNpub, previewTokenText } from "../utils/formatting";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { parseSharedListingMessage } from "@linky-fit/linkstr";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";
import {
  readOnlyBankPaymentOfferLabel,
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
import { getCashuTokenMessageInfo } from "./tokenMessageInfo";
import { extractCashuTokenFromText } from "./tokenText";

const PREVIEW_NPUB_PATTERN =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?/gi;
const PREVIEW_CASHU_PATTERN = /cashu[0-9A-Za-z+/_-]+={0,2}/gi;
const PREVIEW_REQUEST_PATTERN = /creq[ab][0-9A-Za-z+/_-]+={0,2}/gi;

/** Words an npub, a token or a payment request inside a message; null leaves it to the default form. */
export type DescribeEntity = (entity: string) => string | null;

const formatInlinePreviewEntities = (
  content: string,
  describeEntity: DescribeEntity = () => null,
): string => {
  // A token that isn't in the text as such, wrapped over lines or as JSON, stands for the whole message.
  const token = getCashuTokenMessageInfo(content)?.tokenRaw;
  if (token && !content.includes(token)) {
    const description = describeEntity(token);
    if (description !== null) return description;
  }

  const withShortNpubs = content.replace(PREVIEW_NPUB_PATTERN, (match) => {
    const description = describeEntity(match);
    if (description !== null) return description;
    const normalized = normalizeNpubIdentifier(match);
    return normalized ? formatShortNpub(normalized) : match;
  });

  return withShortNpubs
    .replace(PREVIEW_CASHU_PATTERN, (match) => {
      const description = describeEntity(match);
      if (description !== null) return description;
      const token = extractCashuTokenFromText(match);
      return previewTokenText(token) ?? match;
    })
    .replace(
      PREVIEW_REQUEST_PATTERN,
      (match) => describeEntity(match) ?? match,
    );
};

/** The text a message shows as plain text: a shared listing's note, or its title when it has none. */
export const chatMessagePlainText = (content: string): string => {
  const sharedListing = parseSharedListingMessage(content);
  return sharedListing
    ? sharedListing.note || sharedListing.shared.listing.title
    : content;
};

/** A text message on one line: contacts and tokens shortened or as `describeEntity` words them, a shared listing as its note or title. */
export const textMessagePreview = (
  content: string,
  t: Translate,
  describeEntity?: DescribeEntity,
): string => {
  const sharedListing = parseSharedListingMessage(content);
  if (!sharedListing)
    return formatInlinePreviewEntities(content, describeEntity);
  return sharedListing.note
    ? formatInlinePreviewEntities(sharedListing.note, describeEntity)
    : t("chatListingMessage").replace("{title}", () =>
        formatInlinePreviewEntities(
          sharedListing.shared.listing.title,
          describeEntity,
        ),
      );
};

interface FormatChatMessagePreviewArgs {
  content: string;
  /** A deleted message previews as its placeholder, whatever `content` holds. */
  deleted?: boolean | undefined;
  describeEntity?: DescribeEntity | undefined;
  direction?: "in" | "out" | null;
  formatDisplayedAmountText: (amountSat: number) => string;
  t: Translate;
}

export const formatChatMessagePreviewText = ({
  content,
  deleted = false,
  describeEntity,
  direction,
  formatDisplayedAmountText,
  t,
}: FormatChatMessagePreviewArgs): string => {
  if (deleted) return t("chatMessageDeleted");
  if (parseSharedListingMessage(content))
    return textMessagePreview(content, t, describeEntity);
  const privateImage = parsePrivateImageMessage(content);
  if (privateImage) {
    return privateImagePreviewText(t, privateImage);
  }

  const bankPaymentOffer = decodeBankPaymentOffer(content);
  if (bankPaymentOffer) {
    if (!isFeatureEnabled("proxyPayments"))
      return readOnlyBankPaymentOfferLabel(
        bankPaymentOffer,
        direction !== "out",
        t,
      );
    if (bankPaymentOffer.status === "offered") {
      const key =
        direction === "out"
          ? "bankPaymentOfferPreviewOutgoing"
          : "bankPaymentOfferPreviewIncoming";
      const hidden =
        bankPaymentOffer.amountSat &&
        formatDisplayedAmountText(bankPaymentOffer.amountSat) === "*****";
      return t(key).replace(
        "{amount}",
        hidden ? "*****" : bankPaymentOffer.amountText,
      );
    }
    const unmatched = getUnmatchedBankPaymentOfferStatus(bankPaymentOffer);
    if (unmatched === "canceled") {
      return t("bankPaymentOfferPreviewCanceled");
    }

    return `${t("bankPaymentOfferTitle")}: ${getBankPaymentOfferStatusLabel(unmatched ?? bankPaymentOffer.status, false, t)}`;
  }

  const paymentRequest = parseCashuPaymentRequestMessage(content);
  if (paymentRequest) {
    if (paymentRequest.amount === null) {
      return direction === "out"
        ? t("paymentRequestPreviewOutgoingAnyAmount")
        : t("paymentRequestPreviewIncomingAnyAmount");
    }
    const amountText = formatDisplayedAmountText(paymentRequest.amount);
    return direction === "out"
      ? t("paymentRequestPreviewOutgoing").replace("{amount}", amountText)
      : t("paymentRequestPreviewIncoming").replace("{amount}", amountText);
  }

  if (parseLinkyPaymentRequestDeclineMessage(content)) {
    return direction === "out"
      ? t("paymentRequestDeclinedPreviewOutgoing")
      : t("paymentRequestDeclinedPreviewIncoming");
  }

  return textMessagePreview(content, t, describeEntity);
};
