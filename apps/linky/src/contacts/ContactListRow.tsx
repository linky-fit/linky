import type { Pubkey } from "@linky-fit/linkstr";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { DisplayContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { hasMessageEntityPreview } from "@linky-fit/linky-core/lib/messageEntityPreview";
import type { CashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useNpubMessageContactInfo } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useMintIcons } from "@linky-fit/linky-core/react/wallet/useMintInfo";
import {
  ContactRow,
  Icon,
  Row,
  Stack,
  SwipeRow,
  Text,
  useTourTarget,
} from "@linky-fit/ui";
import { memo, useCallback, useMemo, type ReactNode } from "react";
import { CashuTokenPill, MessageEntityPreview } from "../chat/MessagePills";
import { usePinAction } from "./conversationPin";

export interface ContactListRowProps {
  readonly contact: DisplayContact;
  readonly name: string;
  readonly avatarName: string;
  readonly avatarUrl: string | null;
  readonly status: string | null;
  readonly preview: string;
  readonly direction: "in" | "out" | null;
  /** The last message's text, whose contacts and tokens show as pills. */
  readonly entityText: string;
  /** The token the last message is, when it is one. */
  readonly tokenInfo: CashuTokenMessageInfo | null;
  readonly time: string;
  readonly unread: boolean;
  readonly active: boolean;
  /** The conversation's peer, which pinning names; null for a contact without a key. */
  readonly peer: Pubkey | null;
  readonly pinned: boolean;
  readonly onSelect: (contact: DisplayContact) => void;
}

function EntityRowPreview({
  content,
  direction,
  tokenInfo,
}: {
  readonly content: string;
  readonly direction: "in" | "out" | null;
  readonly tokenInfo: CashuTokenMessageInfo | null;
}) {
  const { getMintIconUrl } = useMintIcons();
  const getNpubMessageContactInfo = useNpubMessageContactInfo();
  const getTokenInfo = useCallback(() => tokenInfo, [tokenInfo]);
  return (
    <MessageEntityPreview
      content={content}
      direction={direction}
      getCashuTokenMessageInfo={getTokenInfo}
      getMintIconUrl={getMintIconUrl}
      getNpubMessageContactInfo={getNpubMessageContactInfo}
    />
  );
}

function TokenRowPreview({
  directionIcon,
  tokenInfo,
}: {
  readonly directionIcon: ReactNode;
  readonly tokenInfo: CashuTokenMessageInfo;
}) {
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { getMintIconUrl, markMintIconFailed } = useMintIcons();
  return (
    <Row gap="$xs">
      {directionIcon}
      <CashuTokenPill
        size="sm"
        mintIcon={getMintIconUrl(tokenInfo.mintUrl)}
        label={formatDisplayedAmountText(tokenInfo.amount ?? 0)}
        tone={
          !tokenInfo.isValid || tokenInfo.isHiddenTestMint
            ? "neutral"
            : "accent"
        }
        onMintIconError={markMintIconFailed}
      />
    </Row>
  );
}

/** A contact in the list: avatar, name, status and the conversation's last message; swiping it right pins or unpins it. */
export const ContactListRow = memo(function ContactListRow({
  contact,
  name,
  avatarName,
  avatarUrl,
  status,
  preview,
  direction,
  entityText,
  tokenInfo,
  time,
  unread,
  active,
  peer,
  pinned,
  onSelect,
}: ContactListRowProps) {
  const { t } = useTranslation();
  const peers = useMemo(() => (peer ? [peer] : []), [peer]);
  const swipeRight = usePinAction(peers, pinned);
  const cardTarget = useTourTarget("contact-card");
  const handlePress = useCallback(() => onSelect(contact), [contact, onSelect]);
  const directionIcon = direction ? (
    <Icon
      name={direction === "out" ? "ArrowUpRight" : "ArrowDownRight"}
      size="sm"
      color="$colorMuted"
    />
  ) : null;
  let previewContent: ReactNode = undefined;
  if (hasMessageEntityPreview(entityText))
    previewContent = (
      <EntityRowPreview
        content={entityText}
        direction={direction}
        tokenInfo={tokenInfo}
      />
    );
  else if (tokenInfo)
    previewContent = (
      <TokenRowPreview directionIcon={directionIcon} tokenInfo={tokenInfo} />
    );
  else if (preview)
    previewContent = (
      <Row gap="$xs">
        {directionIcon}
        <Text
          variant="caption"
          color="$colorMuted"
          numberOfLines={1}
          flexShrink={1}
        >
          {preview}
        </Text>
      </Row>
    );
  return (
    <SwipeRow swipeRight={swipeRight}>
      <Stack
        ref={cardTarget}
        testID={`contact-row-${contact.isUnknownContact ? "unknown" : "saved"}`}
        data-unread={unread ? "true" : undefined}
      >
        <ContactRow
          name={name}
          avatarName={avatarName}
          avatarUri={avatarUrl ?? undefined}
          status={status ?? undefined}
          preview={previewContent}
          time={time || undefined}
          unread={unread}
          badge={contact.isUnknownContact ? "?" : undefined}
          pinned={pinned}
          pinnedLabel={t("conversationPinned")}
          selected={active}
          onPress={handlePress}
        />
      </Stack>
    </SwipeRow>
  );
});
