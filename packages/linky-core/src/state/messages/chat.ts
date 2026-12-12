import type { SharedListing } from "@linky-fit/linkstr";
import { keep } from "../platform";
export interface ReplyContext {
  readonly rootMessageId: string | null;
  readonly replyToContent: string | null;
  readonly replyToId: string;
}
export interface EditChatContext {
  readonly messageId: string;
  readonly originalContent: string;
  readonly rumorId: string;
}
export const chatDraftsAtom = keep<Readonly<Record<string, string>>>({});
export const withChatEntry =
  <A extends string | ReadonlyArray<File>>(chatId: string, value: A) =>
  (current: Readonly<Record<string, A>>): Readonly<Record<string, A>> =>
    value.length === 0
      ? Object.fromEntries(
          Object.entries(current).filter(([id]) => id !== chatId),
        )
      : { ...current, [chatId]: value };
export const replyContextAtom = keep<ReplyContext | null>(null);
export const editContextAtom = keep<EditChatContext | null>(null);
export const chatSendBusyAtom = keep(false);
export const attachedListingsAtom = keep<
  Readonly<Record<string, SharedListing>>
>({});
