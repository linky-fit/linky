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
  Text,
  useTourTarget,
} from "@linky-fit/ui";
import { memo, type ReactNode } from "react";
import { CashuTokenPill, MessageEntityPreview } from "../chat/MessagePills";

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
  readonly onSelect: (contact: DisplayContact) => void;
}

/** A contact in the list: avatar, name, status and the conversation's last message. */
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
  onSelect,
}: ContactListRowProps) {
  const cardTarget = useTourTarget("contact-card");
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { getMintIconUrl, markMintIconFailed } = useMintIcons();
  const getNpubMessageContactInfo = useNpubMessageContactInfo();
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
      <MessageEntityPreview
        content={entityText}
        direction={direction}
        getCashuTokenMessageInfo={() => tokenInfo}
        getMintIconUrl={getMintIconUrl}
        getNpubMessageContactInfo={getNpubMessageContactInfo}
      />
    );
  else if (tokenInfo)
    previewContent = (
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
        selected={active}
        onPress={() => onSelect(contact)}
      />
    </Stack>
  );
});
