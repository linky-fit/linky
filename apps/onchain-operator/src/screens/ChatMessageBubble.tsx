import { parseInlineEntities } from "@linky-fit/linky-core/lib/chatMessageLayout";
import {
  getCashuTokenMessageInfo,
  type CashuTokenMessageInfo,
} from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { isStandaloneCashuTokenMessage } from "@linky-fit/linky-core/lib/tokenText";
import {
  CashuTokenAmount,
  CashuTokenPill,
  MessageBubble,
  MessageLink,
  Text,
} from "@linky-fit/ui";
import type { ReactNode } from "react";
import { copy } from "../copy/en";
import type { ChatMessage, ChatRow } from "../domain/chat";
import { formatMessageTime, formatSats } from "../format";
import type { MintIcons } from "./useMintIcons";

const timeText = (message: ChatMessage, showTime: boolean): string => {
  if (message.direction === "in" || message.status === "sent")
    return showTime ? formatMessageTime(message.createdAtSec) : "";
  const status =
    message.status === "pending" ? copy.chats.sending : copy.chats.failed;
  return `${formatMessageTime(message.createdAtSec)} · ${status}`;
};

/** One chat message, its text, links and Cashu tokens laid out as Linky lays them out. */
export function ChatMessageBubble({
  row,
  message,
  mintIcons,
}: {
  readonly row: ChatRow;
  readonly message: ChatMessage;
  readonly mintIcons: MintIcons;
}) {
  const tokenPill = (
    info: CashuTokenMessageInfo,
    key: string | undefined,
    Component: typeof CashuTokenPill,
  ) => {
    const amountText = formatSats(info.amount ?? 0);
    return (
      <Component
        key={key}
        mintIcon={mintIcons.mintIcon(info.mintUrl)}
        label={amountText}
        accessibilityLabel={[amountText, info.mintDisplay]
          .filter(Boolean)
          .join(" · ")}
        hint={info.memo ?? undefined}
        tone="accent"
        onMintIconError={mintIcons.markFailed}
      />
    );
  };

  const standalone = isStandaloneCashuTokenMessage(message.text)
    ? getCashuTokenMessageInfo(message.text)
    : null;
  const segments: ReactNode[] = [];
  let hasInlinePill = false;
  if (!standalone)
    for (const entity of parseInlineEntities(message.text)) {
      if (entity.kind === "link") {
        // A share link such as https://linky.fit/cashu/#<token> carries the token itself.
        const linkToken = getCashuTokenMessageInfo(entity.displayText);
        if (linkToken) hasInlinePill = true;
        segments.push(
          linkToken ? (
            tokenPill(linkToken, `cashu-${entity.start}`, CashuTokenPill)
          ) : (
            <MessageLink key={`link-${entity.start}`} href={entity.url}>
              {entity.displayText}
            </MessageLink>
          ),
        );
        if (entity.trailingText) segments.push(entity.trailingText);
      } else if (entity.kind === "token") {
        const token = getCashuTokenMessageInfo(entity.text);
        if (token) hasInlinePill = true;
        segments.push(
          token
            ? tokenPill(token, `cashu-${entity.start}`, CashuTokenPill)
            : entity.text,
        );
      } else {
        segments.push(entity.text);
      }
    }

  const plain = !standalone && !hasInlinePill;
  const pending = message.direction === "out" && message.status === "pending";
  return (
    <MessageBubble
      testID="chat-bubble"
      data-direction={message.direction}
      direction={message.direction === "in" ? "incoming" : "outgoing"}
      groupPosition={row.groupPosition}
      pending={pending}
      plain={plain}
      textLabel={plain ? message.text : undefined}
      time={timeText(message, row.showTime)}
      timeTone={
        message.direction === "out" && message.status !== "sent"
          ? "warning"
          : "muted"
      }
      timeBelow={hasInlinePill}
    >
      {standalone ? (
        tokenPill(standalone, undefined, CashuTokenAmount)
      ) : plain ? (
        segments
      ) : (
        <Text userSelect="text">{segments}</Text>
      )}
    </MessageBubble>
  );
}
