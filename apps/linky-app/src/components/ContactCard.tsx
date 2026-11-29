import { ContactRow, Row, Stack, Text } from "@linky-fit/ui";
import type { MintIcon } from "@linky-fit/linky-core/utils/mint";
import React from "react";
import { useDisplayAmounts, useTranslation } from "../app/hooks/shell";
import {
  chatMessagePlainText,
  formatChatMessagePreviewText,
} from "@linky-fit/linky-core/lib/chatMessageDisplay";
import { hasMessageEntityPreview } from "@linky-fit/linky-core/lib/messageEntityPreview";
import type { CashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import type {
  ContactRowLike,
  LocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";
import { parseProfileGeneralStatus } from "@linky-fit/linky-core/lib/nostrStatus";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import { getContactName } from "@linky-fit/linky-core/utils/contactName";
import {
  formatContactMessageTimestamp,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import { CashuTokenPill } from "./CashuTokenPill";
import type { NpubMessageContactInfo } from "./ChatMessage";
import {
  type MessageDirection,
  MessageDirectionIcon,
  MessageEntityPreview,
} from "./MessageEntityPreview";

interface ContactCardProps {
  avatarUrl: string | null;
  contact: ContactRowLike;
  nameLabel: string;
  getMintIconUrl: (
    url: string | null | undefined,
  ) => Pick<MintIcon, "url"> & Partial<Omit<MintIcon, "url">>;
  getNpubMessageContactInfo: (npub: string) => NpubMessageContactInfo | null;
  hasAttention: boolean;
  isActive?: boolean;
  lastMessage?: LocalNostrMessage | null;
  onMintIconError: (url: string) => void;
  onSelect: (contact: ContactRowLike) => void;
  statusText?: string | null;
  tokenInfo: CashuTokenMessageInfo | null;
  isUnknownContact?: boolean;
}

export const ContactCard: React.FC<ContactCardProps> = React.memo(
  ({
    avatarUrl,
    contact,
    nameLabel,
    getMintIconUrl,
    getNpubMessageContactInfo,
    hasAttention,
    isActive = false,
    lastMessage,
    onMintIconError,
    onSelect,
    statusText,
    tokenInfo,
    isUnknownContact = false,
  }) => {
    const { t } = useTranslation();
    const { formatDisplayedAmountText } = useDisplayAmounts();
    const displayName =
      nameLabel ||
      formatShortNpub(contact.npub ?? "") ||
      (contact.lnAddress ?? "").trim();
    // The offered currencies belong on the contact's page, not in the list.
    const contactStatus = parseProfileGeneralStatus(statusText).text;
    const lastText = (lastMessage?.content ?? "").trim();
    const rawDirection = (lastMessage?.direction ?? "").trim();
    const previewDirection =
      rawDirection === "in" || rawDirection === "out" ? rawDirection : null;
    const displayText = formatChatMessagePreviewText({
      content: lastText,
      deleted: lastMessage ? isDeletedMessage(lastMessage) : false,
      direction: previewDirection,
      formatDisplayedAmountText,
      t,
    });
    const preview =
      displayText.length > 40 ? `${displayText.slice(0, 40)}…` : displayText;
    const lastTime = lastMessage
      ? formatContactMessageTimestamp(lastMessage.createdAtSec)
      : "";

    const entityText = chatMessagePlainText(lastText);
    const previewContent = hasMessageEntityPreview(entityText) ? (
      <MessageEntityPreview
        content={entityText}
        direction={previewDirection}
        getCashuTokenMessageInfo={() => tokenInfo}
        getMintIconUrl={getMintIconUrl}
        getNpubMessageContactInfo={getNpubMessageContactInfo}
      />
    ) : tokenInfo ? (
      <TokenPreview
        tokenInfo={tokenInfo}
        direction={previewDirection}
        formatDisplayedAmountText={formatDisplayedAmountText}
        getMintIconUrl={getMintIconUrl}
        onIconError={onMintIconError}
      />
    ) : preview ? (
      <Row gap="$xs">
        {previewDirection ? (
          <MessageDirectionIcon direction={previewDirection} />
        ) : null}
        <Text
          variant="caption"
          color="$colorMuted"
          numberOfLines={1}
          flexShrink={1}
        >
          {preview}
        </Text>
      </Row>
    ) : null;

    return (
      <Stack
        data-guide="contact-card"
        data-guide-contact-id={String(contact.id)}
        data-unread={hasAttention || undefined}
      >
        <ContactRow
          name={displayName}
          avatarName={getContactName(contact) || displayName}
          avatarUri={avatarUrl ?? undefined}
          status={contactStatus || undefined}
          preview={previewContent}
          time={lastTime || undefined}
          unread={hasAttention}
          badge={isUnknownContact ? "?" : undefined}
          selected={isActive}
          onPress={() => onSelect(contact)}
        />
      </Stack>
    );
  },
);

interface TokenPreviewProps {
  direction: MessageDirection | null;
  formatDisplayedAmountText: (amountSat: number) => string;
  getMintIconUrl: (
    url: string | null | undefined,
  ) => Pick<MintIcon, "url"> & Partial<Omit<MintIcon, "url">>;
  onIconError: (url: string) => void;
  tokenInfo: CashuTokenMessageInfo;
}

const TokenPreview: React.FC<TokenPreviewProps> = ({
  direction,
  formatDisplayedAmountText,
  getMintIconUrl,
  onIconError,
  tokenInfo,
}) => {
  const amountText = formatDisplayedAmountText(tokenInfo.amount ?? 0);
  return (
    <Row gap="$xs">
      {direction ? <MessageDirectionIcon direction={direction} /> : null}
      <CashuTokenPill
        size="sm"
        mintIcon={getMintIconUrl(tokenInfo.mintUrl)}
        label={amountText}
        accessibilityLabel={amountText}
        tone={
          !tokenInfo.isValid || tokenInfo.isHiddenTestMint
            ? "neutral"
            : "accent"
        }
        onMintIconError={onIconError}
      />
    </Row>
  );
};
