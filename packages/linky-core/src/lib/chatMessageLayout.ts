import type { LocalNostrMessage } from "../types/appTypes";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { normalizeMessageLinkMatch } from "./messageLinks";

/**
 * A piece of a message's text: plain text, a link, an npub or a possible
 * Cashu token. Whether a link or token shows as a pill depends on the wallet,
 * so the row decides that.
 */
export type InlineEntity =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "link";
      readonly start: number;
      readonly url: string;
      readonly displayText: string;
      readonly trailingText: string;
    }
  | {
      readonly kind: "npub";
      readonly start: number;
      readonly text: string;
      readonly npub: string;
    }
  | { readonly kind: "token"; readonly start: number; readonly text: string };

const MESSAGE_NPUB_PATTERN =
  /^(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?$/i;
const INLINE_ENTITY_PATTERN =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?|cashu[0-9A-Za-z_-]+={0,2}|(?:https?:\/\/|www\.)[^\s<>"']+/gi;

export const parseInlineEntities = (text: string): readonly InlineEntity[] => {
  const entities: InlineEntity[] = [];
  let cursor = 0;
  for (const match of text.matchAll(INLINE_ENTITY_PATTERN)) {
    const matched = match[0];
    const start = match.index;
    if (start > cursor)
      entities.push({ kind: "text", text: text.slice(cursor, start) });
    const link = normalizeMessageLinkMatch(matched);
    const npub = MESSAGE_NPUB_PATTERN.test(matched)
      ? normalizeNpubIdentifier(matched)
      : null;
    entities.push(
      link
        ? { kind: "link", start, ...link }
        : npub
          ? { kind: "npub", start, text: matched, npub }
          : { kind: "token", start, text: matched },
    );
    cursor = start + matched.length;
  }
  if (cursor < text.length)
    entities.push({ kind: "text", text: text.slice(cursor) });
  return entities;
};

/** Where a message sits in its run of messages from one side. */
export type ChatGroupPosition = "single" | "first" | "middle" | "last";

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
export const formatChatTime = (locale: string, sec: number): string => {
  let formatter = timeFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
    });
    timeFormatters.set(locale, formatter);
  }
  return formatter.format(sec * 1000);
};

const dayKeyOf = (sec: number): string => {
  const date = new Date(sec * 1000);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
};

const groupPositionOf = (
  joinsPrevious: boolean,
  joinsNext: boolean,
): ChatGroupPosition =>
  joinsPrevious
    ? joinsNext
      ? "middle"
      : "last"
    : joinsNext
      ? "first"
      : "single";

const RUN_GAP_SEC = 5 * 60;

type TimedMessage =
  | Pick<LocalNostrMessage, "direction" | "createdAtSec">
  | { from: string; sentAt: number; renamedTo?: string | null };

const sender = (message: TimedMessage) =>
  "from" in message
    ? message.renamedTo
      ? null
      : message.from
    : message.direction;
const timestamp = (message: TimedMessage) =>
  "sentAt" in message ? message.sentAt : message.createdAtSec || 0;

/** Neighbours are in reading order, even when the list is inverted. */
export function messageLayout(
  previous: TimedMessage | null,
  message: TimedMessage,
  next: TimedMessage | null,
) {
  const at = timestamp(message);
  const day = dayKeyOf(at);
  const startsDay = !previous || dayKeyOf(timestamp(previous)) !== day;
  const joinsPrevious =
    !startsDay &&
    sender(previous) === sender(message) &&
    at - timestamp(previous) < RUN_GAP_SEC;
  const joinsNext =
    !!next &&
    sender(next) === sender(message) &&
    timestamp(next) - at < RUN_GAP_SEC &&
    dayKeyOf(timestamp(next)) === day;
  return {
    startsDay,
    groupPosition: groupPositionOf(joinsPrevious, joinsNext),
    showTime:
      !joinsNext || Math.floor(timestamp(next) / 60) !== Math.floor(at / 60),
  };
}
