import type { Pubkey, RumorId } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { publicationKey } from "@linky-fit/linky-core/lib/messagePublications";
import { messagePublicationsAtom } from "@linky-fit/linky-core/react/messages/useMessagePublications";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { formatDateTime } from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  Divider,
  Icon,
  ListRow,
  Row,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useCopyText } from "../contacts/clipboard";

interface Recipient {
  name: string;
  uri?: string | undefined;
  pubkey: Pubkey | null;
  seen: boolean;
}

export interface MessageDetailsData {
  id: RumorId | null;
  sentAt: number;
  edited: boolean;
  pending?: boolean;
  sender?: string;
  recipients: readonly Recipient[];
}

export function MessageDetails({
  data,
  onClose,
}: {
  data: MessageDetailsData;
  onClose: () => void;
}) {
  const { t, lang } = useTranslation();
  const copy = useCopyText();
  const history = useAtomValue(messagePublicationsAtom);
  const { id, sentAt, recipients, sender, pending, edited } = data;
  return (
    <Sheet
      open
      title={t("chatMessageDetails")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Stack gap="$md" testID="message-details">
        <Row gap="$sm" justifyContent="space-between">
          <Text variant="caption" color="$colorMuted" flexShrink={1}>
            {formatDateTime(sentAt * 1000, lang)}
          </Text>
          {recipients.length > 1 ? (
            <Text variant="label">
              {t("chatRead")}{" "}
              {recipients.filter((person) => person.seen).length}/
              {recipients.length}
            </Text>
          ) : null}
        </Row>
        {sender ? (
          <>
            <Text variant="label">{sender}</Text>
            <Text variant="caption" color="$colorMuted">
              {t("chatSenderOnly")}
            </Text>
          </>
        ) : null}
        {edited && !sender ? (
          <Text variant="caption" color="$colorMuted">
            {t("chatOriginalDetails")}
          </Text>
        ) : null}
        {recipients.map(({ name, uri, pubkey, seen }) => {
          const result = id && history[publicationKey(id, pubkey)];
          return (
            <Stack key={pubkey ?? "peer"} gap="$sm" testID="message-recipient">
              <Divider />
              <Row gap="$sm" alignItems="center">
                <Avatar name={name} uri={uri} size="sm" />
                <Text variant="label" flex={1}>
                  {name}
                </Text>
                <Row gap="$xs" alignItems="center">
                  {seen && <Icon name="CheckCheck" size="sm" />}
                  <Text
                    variant="caption"
                    color={seen ? "$color" : "$colorMuted"}
                  >
                    {t(seen ? "chatRead" : "chatNoReceipt")}
                  </Text>
                </Row>
              </Row>
              {result && (result.accepted.length || result.rejected.length) ? (
                (["accepted", "rejected"] as const).map((status) =>
                  result[status].length ? (
                    <Stack key={status} gap="$xs">
                      <Text
                        variant="caption"
                        color={
                          status === "accepted" ? "$colorMuted" : "$warningText"
                        }
                      >
                        {t(
                          status === "accepted"
                            ? "chatPublishedTo"
                            : "chatUnconfirmed",
                        )}
                      </Text>
                      {result[status].map((relay) => (
                        <Text
                          key={relay}
                          variant="caption"
                          userSelect="text"
                          mono
                        >
                          {relay}
                        </Text>
                      ))}
                    </Stack>
                  ) : null,
                )
              ) : (
                <Text variant="caption" color="$colorMuted">
                  {t(pending ? "chatPendingShort" : "chatNoRelayHistory")}
                </Text>
              )}
            </Stack>
          );
        })}
        {id && (
          <>
            <Divider />
            <ListRow
              icon="Copy"
              title={t("chatMessageId")}
              description={id}
              chevron={false}
              onPress={() => void copy(id)}
            />
          </>
        )}
      </Stack>
    </Sheet>
  );
}
