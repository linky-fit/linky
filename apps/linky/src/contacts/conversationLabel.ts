import type { Translate } from "@linky-fit/linky-core/i18n/index";
import type { DescribeEntity } from "@linky-fit/linky-core/lib/chatMessageDisplay";
import { getCashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { useNpubMessageContactInfo } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { useCallback } from "react";

const PREVIEW_LENGTH = 40;

/** The start of a message, as much as a conversation's row says of it. */
export const cutPreview = (text: string) =>
  text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH)}…` : text;

/** What a screen reader says for a conversation's row, whose label replaces its content. */
export const conversationLabel = (
  row: {
    readonly name: string;
    readonly unread: boolean;
    readonly preview: string;
    readonly time: string;
  },
  t: Translate,
) =>
  [
    row.name,
    row.unread ? t("chatUnreadDivider") : "",
    cutPreview(row.preview),
    row.time,
  ]
    .filter(Boolean)
    .join(", ");

/** Words a mentioned contact as its name a token as its amount and a payment request as one, for a label that can't show their pills. */
export const useDescribeEntity = (): DescribeEntity => {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const getContactInfo = useNpubMessageContactInfo();
  return useCallback(
    (entity) => {
      if (/^(nostr:)?npub1/i.test(entity)) {
        const npub = normalizeNpubIdentifier(entity);
        const name = npub && getContactInfo(npub)?.displayName;
        return name && name !== formatShortNpub(npub)
          ? name
          : t("unknownContactTitle");
      }
      if (/^creq/i.test(entity)) return t("requestPaymentLabel");
      const token = getCashuTokenMessageInfo(entity);
      if (token) return formatDisplayedAmountText(token.amount ?? 0);
      // A token that doesn't parse, unlike the plain word "cashu".
      return /^cashu[ab].{20}/i.test(entity) ? t("cashuToken") : null;
    },
    [formatDisplayedAmountText, getContactInfo, t],
  );
};
