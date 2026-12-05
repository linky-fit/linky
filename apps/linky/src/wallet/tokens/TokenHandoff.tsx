import type { ContactId } from "@linky-fit/linksync";
import type { TokenTransfer } from "@linky-fit/linkshu";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { Button, Stack, Text } from "@linky-fit/ui";
import { useNavigate } from "../../navigation/navigate";

export interface TokenContact {
  readonly id: ContactId;
  readonly name?: string | null;
}

/** Where a token went: the conversations that carried it, or how it left otherwise. */
export function TokenHandoff({
  transfer,
  chats,
  contacts,
}: {
  readonly transfer: TokenTransfer;
  readonly chats: ReadonlyArray<LocalNostrMessage>;
  readonly contacts: ReadonlyArray<TokenContact>;
}) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const location =
    transfer.status === "externalized"
      ? "cashuHandoffNfc"
      : transfer.kind === "receive"
        ? "cashuHandoffReceived"
        : transfer.status === "issued"
          ? "cashuHandoffIssued"
          : transfer.status === "returned"
            ? "cashuHandoffReclaimed"
            : "cashuHandoffUnknown";
  const chatLabel = (message: LocalNostrMessage) =>
    `${t(
      message.direction === "in"
        ? "cashuReceivedInChat"
        : message.status === "pending"
          ? "cashuQueuedInChat"
          : "cashuSentInChat",
    )} · ${
      contacts.find((contact) => contact.id === message.contactId)?.name ||
      t("cashuChatContact")
    }`;
  return (
    <Stack alignItems="flex-start" gap="$xs">
      {chats.length === 0 ? (
        <Text>{t(location)}</Text>
      ) : (
        chats.map((message) => (
          <Button
            key={message.id}
            variant="ghost"
            size="sm"
            icon="MessageCircle"
            onPress={() => push({ kind: "chat", id: message.contactId })}
          >
            {chatLabel(message)}
          </Button>
        ))
      )}
      {chats.length > 0 && transfer.status === "externalized" ? (
        <Text>{t("cashuHandoffNfc")}</Text>
      ) : null}
    </Stack>
  );
}
