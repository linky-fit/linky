import type { DisplayContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { ContactRow, Icon, Row, Stack, Text } from "@linky-fit/ui";
import { memo } from "react";

export interface ContactListRowProps {
  readonly contact: DisplayContact;
  readonly name: string;
  readonly avatarName: string;
  readonly avatarUrl: string | null;
  readonly status: string | null;
  readonly preview: string;
  readonly direction: "in" | "out" | null;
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
  time,
  unread,
  active,
  onSelect,
}: ContactListRowProps) {
  return (
    <Stack
      testID={`contact-row-${contact.isUnknownContact ? "unknown" : "saved"}`}
    >
      <ContactRow
        name={name}
        avatarName={avatarName}
        avatarUri={avatarUrl ?? undefined}
        status={status ?? undefined}
        preview={
          preview ? (
            <Row gap="$xs">
              {direction ? (
                <Icon
                  name={direction === "out" ? "ArrowUpRight" : "ArrowDownRight"}
                  size="sm"
                  color="$colorMuted"
                />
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
          ) : undefined
        }
        time={time || undefined}
        unread={unread}
        badge={contact.isUnknownContact ? "?" : undefined}
        selected={active}
        onPress={() => onSelect(contact)}
      />
    </Stack>
  );
});
