import type { SharedListing } from "@linky-fit/linkstr";
import { Atom } from "effect/reactivity";

/** The message being replied to. */
export interface ReplyContext {
  readonly rootMessageId: string | null;
  readonly replyToContent: string | null;
  readonly replyToId: string;
}

/** The own message being edited. */
export interface EditChatContext {
  readonly messageId: string;
  readonly originalContent: string;
  readonly rumorId: string;
}

/** Each chat's unsent text, by chat id, kept across navigation like the rest of the shell. */
export const chatDraftsAtom = Atom.keepAlive(
  Atom.make<Readonly<Record<string, string>>>({}),
);
/** Each chat's unsent attachments, by chat id. */
export const chatAttachmentsAtom = Atom.keepAlive(
  Atom.make<Readonly<Record<string, ReadonlyArray<File>>>>({}),
);

/** Sets chat `chatId`'s entry of a by-chat record, dropping it when `value` is empty. */
export const withChatEntry =
  <A extends string | ReadonlyArray<File>>(chatId: string, value: A) =>
  (current: Readonly<Record<string, A>>): Readonly<Record<string, A>> =>
    value.length === 0
      ? Object.fromEntries(
          Object.entries(current).filter(([id]) => id !== chatId),
        )
      : { ...current, [chatId]: value };

export const replyContextAtom = Atom.keepAlive(
  Atom.make<ReplyContext | null>(null),
);
export const editContextAtom = Atom.keepAlive(
  Atom.make<EditChatContext | null>(null),
);
/** True while a message or an edit is being sent; the composer refuses another. */
export const chatSendBusyAtom = Atom.keepAlive(Atom.make(false));

/** The listing attached to each chat's composer, by chat id; sending or dismissing it clears it. */
export const attachedListingsAtom = Atom.keepAlive(
  Atom.make<Readonly<Record<string, SharedListing>>>({}),
);
