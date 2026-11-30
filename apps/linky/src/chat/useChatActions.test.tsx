import type { ChatSelectedContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import type {
  EditChatContext,
  ReplyContext,
} from "@linky-fit/linky-core/state/messages/chat";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { useChatActions } from "./useChatActions";

interface Sent {
  readonly to: string;
  readonly text: string;
  readonly reply: ReplyContext | null;
}
interface Edited {
  readonly to: string;
  readonly text: string;
  readonly edit: EditChatContext | null;
}

const outgoing = vi.hoisted((): { sent: Sent[]; edited: Edited[] } => ({
  sent: [],
  edited: [],
}));

vi.mock("@linky-fit/linky-core/react/messages/useSendChatMessage", () => ({
  useSendChatMessage:
    (params: {
      chatDraft: string;
      readReplyContext: () => ReplyContext | null;
      replyContext: ReplyContext | null;
      selectedContact: { id: string } | null;
    }) =>
    async () => {
      outgoing.sent.push({
        to: params.selectedContact?.id ?? "",
        text: params.chatDraft,
        reply: params.readReplyContext() ?? params.replyContext,
      });
    },
}));
vi.mock("@linky-fit/linky-core/react/messages/useEditChatMessage", () => ({
  useEditChatMessage:
    (params: {
      chatDraft: string;
      editContext: EditChatContext | null;
      selectedContact: { id: string } | null;
    }) =>
    async () => {
      outgoing.edited.push({
        to: params.selectedContact?.id ?? "",
        text: params.chatDraft,
        edit: params.editContext,
      });
    },
}));
vi.mock("@linky-fit/linky-core/state/messages/chatWrites", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    chatWritesAtom: Atom.make(
      AsyncResult.success({
        appendLocalNostrMessage: () => ({ id: "", written: Promise.resolve() }),
        updateLocalNostrMessage: () => Promise.resolve({ ok: true }),
      }),
    ),
  };
});
vi.mock("@linky-fit/linky-core/react/messages/useMessageWrites", () => ({
  useMessageWrites: () => ({}),
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useConversationsRepository: () => null,
  useUnknownSendersRepository: () => null,
}));
vi.mock("@linky-fit/linky-core/react/messages/useSendReaction", () => ({
  useSendReaction: () => async () => {},
}));
vi.mock("@linky-fit/linky-core/react/messages/useDeleteChatMessage", () => ({
  useDeleteChatMessage: () => async () => {},
}));
vi.mock("../contacts/clipboard", () => ({ useCopyText: () => async () => {} }));

const message = (
  chatId: string,
  id: string,
  direction: "in" | "out",
): LocalNostrMessage => ({
  id,
  contactId: chatId,
  direction,
  content: `text of ${id}`,
  wrapId: `wrap-${id}`,
  rumorId: id.padEnd(64, "0"),
  pubkey: "b".repeat(64),
  createdAtSec: 1_790_000_000,
  status: "sent",
});

const A = "chat-a";
const B = "chat-b";
const messagesOf = {
  [A]: [message(A, "a1", "in"), message(A, "a2", "out")],
  [B]: [message(B, "b1", "in"), message(B, "b2", "out")],
};
const contactOf = (chatId: string): ChatSelectedContact => ({
  id: chatId,
  npub: null,
});

type Actions = ReturnType<typeof useChatActions>;
const mounted = new Map<string, Actions>();

function Conversation({
  chatId,
}: {
  readonly chatId: keyof typeof messagesOf;
}) {
  mounted.set(
    chatId,
    useChatActions(chatId, contactOf(chatId), messagesOf[chatId], () => {}),
  );
  return null;
}

/** Both conversations mounted at once, as when one stays under the other on the stack. */
const renderBoth = () =>
  render(
    <>
      <Conversation chatId={A} />
      <Conversation chatId={B} />
    </>,
  );

const chat = (chatId: string): Actions => {
  const actions = mounted.get(chatId);
  if (actions === undefined) throw new Error(`${chatId} is not mounted`);
  return actions;
};
const run = (step: () => unknown) =>
  act(async () => {
    await step();
  });

beforeEach(() => {
  outgoing.sent = [];
  outgoing.edited = [];
  mounted.clear();
});

describe("a conversation's reply and edit", () => {
  it("stay in their conversation: another conversation sends its draft as a plain message", async () => {
    await renderBoth();
    await run(() => chat(B).composer.setText("hello B"));

    await run(() => chat(A).composer.onEditChatMessage(messagesOf[A][1]!));
    await run(() => chat(B).send());
    await run(() => chat(A).composer.onReplyToChatMessage(messagesOf[A][0]!));
    await run(() => chat(B).send());

    expect(outgoing.edited).toEqual([]);
    expect(outgoing.sent).toEqual([
      { to: B, text: "hello B", reply: null },
      { to: B, text: "hello B", reply: null },
    ]);
    expect(chat(B).composer.editContext).toBeNull();
    expect(chat(B).composer.replyContext).toBeNull();
    expect(chat(A).composer.replyContext?.replyToId).toBe(
      messagesOf[A][0]!.rumorId,
    );
  });

  it("are dropped at send when their message is not in the conversation", async () => {
    await renderBoth();
    await run(() => chat(B).composer.setText("hello B"));

    await run(() => chat(B).composer.onEditChatMessage(messagesOf[A][1]!));
    await run(() => chat(B).send());
    await run(() => chat(B).composer.onReplyToChatMessage(messagesOf[A][0]!));
    await run(() => chat(B).send());

    expect(outgoing.edited).toEqual([]);
    expect(outgoing.sent).toEqual([
      { to: B, text: "hello B", reply: null },
      { to: B, text: "hello B", reply: null },
    ]);
  });

  it("keep the edited text apart from the draft, which starting or cancelling an edit leaves as it was", async () => {
    await renderBoth();
    await run(() => chat(A).composer.setText("unsent"));

    await run(() => chat(A).composer.onEditChatMessage(messagesOf[A][1]!));
    expect(chat(A).composer.text).toBe("text of a2");
    await run(() => chat(A).composer.setText("edited"));
    expect(chat(A).composer.draft).toBe("unsent");
    await run(() => chat(A).send());

    expect(outgoing.edited).toEqual([
      {
        to: A,
        text: "edited",
        edit: expect.objectContaining({ messageId: "a2" }),
      },
    ]);
    expect(outgoing.sent).toEqual([]);

    await run(() => chat(A).composer.onCancelEdit());
    expect(chat(A).composer.text).toBe("unsent");
  });
});
