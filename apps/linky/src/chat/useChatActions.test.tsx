import { useAtomValue } from "@linky-fit/linkstr-react";
import { DELETED_MESSAGE_CONTENT } from "@linky-fit/linky-core/lib/deletedMessage";
import { en } from "@linky-fit/linky-core/i18n/en";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import type { ChatSelectedContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import type {
  EditChatContext,
  ReplyContext,
} from "@linky-fit/linky-core/state/messages/chat";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { ChatComposer } from "./ChatComposer";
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

const deletedIdsAtom = Atom.make<ReadonlyArray<string>>([]);
const shownAs = (
  deletedIds: ReadonlyArray<string>,
  messages: ReadonlyArray<LocalNostrMessage>,
) =>
  messages.map((shown) =>
    deletedIds.includes(shown.id)
      ? { ...shown, content: DELETED_MESSAGE_CONTENT, deletedAtSec: 1 }
      : shown,
  );

type Actions = ReturnType<typeof useChatActions>;
const mounted = new Map<string, Actions>();

function Conversation({
  chatId,
}: {
  readonly chatId: keyof typeof messagesOf;
}) {
  const deletedIds = useAtomValue(deletedIdsAtom);
  mounted.set(
    chatId,
    useChatActions(
      chatId,
      contactOf(chatId),
      shownAs(deletedIds, messagesOf[chatId]),
      () => {},
    ),
  );
  return null;
}

/** A conversation's composer, wired to its actions as the chat screen wires them. */
function ConversationComposer({
  chatId,
}: {
  readonly chatId: keyof typeof messagesOf;
}) {
  const deletedIds = useAtomValue(deletedIdsAtom);
  const actions = useChatActions(
    chatId,
    contactOf(chatId),
    shownAs(deletedIds, messagesOf[chatId]),
    () => {},
  );
  mounted.set(chatId, actions);
  const { composer } = actions;
  return (
    <ChatComposer
      draft={composer.text}
      setDraft={composer.setText}
      sendBusy={actions.chatSendIsBusy}
      onSend={actions.send}
      canSend={!actions.chatSendIsBusy && Boolean(composer.text.trim())}
      replyContext={composer.replyContext}
      replyPreviewText=""
      onCancelReply={composer.onCancelReply}
      editContext={composer.editContext}
      onCancelEdit={composer.onCancelEdit}
      mentionContacts={[]}
      ownNpub={null}
      listing={{
        attached: actions.listing.attached,
        mentionable: [],
        attach: actions.listing.attach,
        clear: actions.listing.clear,
      }}
      payment={{
        canPay: false,
        canRequest: false,
        canStartPay: false,
        busy: false,
        isFeedbackContact: false,
        pay: () => {},
        request: () => {},
      }}
      onAttach={() => {}}
      getCashuTokenMessageInfo={() => null}
      getMintIconUrl={() => ({
        failed: false,
        host: null,
        origin: null,
        url: null,
      })}
      getNpubMessageContactInfo={() => null}
    />
  );
}

/** Both conversations mounted at once, as when one stays under the other on the stack. */
const renderBoth = (registry = makeTestAppRegistry()) =>
  render(
    <>
      <Conversation chatId={A} />
      <Conversation chatId={B} />
    </>,
    registry,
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

afterEach(() => {
  vi.useRealTimers();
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

  it("ends at send without sending when its message was deleted meanwhile, telling the user and leaving the typed text in the field", async () => {
    const registry = makeTestAppRegistry();
    await renderBoth(registry);
    await run(() => chat(A).composer.onEditChatMessage(messagesOf[A][1]!));
    await run(() => chat(A).composer.setText("edited"));

    await run(() => registry.set(deletedIdsAtom, ["a2"]));
    await run(() => chat(A).send());

    expect(outgoing.edited).toEqual([]);
    expect(outgoing.sent).toEqual([]);
    expect(chat(A).composer.editContext).toBeNull();
    expect(chat(A).composer.text).toBe("edited");
    expect(registry.get(toastsAtom).map(({ message }) => message)).toEqual([
      en.chatEditNoLongerPossible,
    ]);
  });

  it("puts the text of an edit that can no longer be sent after the chat's draft", async () => {
    const registry = makeTestAppRegistry();
    await renderBoth(registry);
    await run(() => chat(A).composer.setText("unsent"));
    await run(() => chat(A).composer.onEditChatMessage(messagesOf[A][1]!));
    await run(() => chat(A).composer.setText("edited"));

    await run(() => registry.set(deletedIdsAtom, ["a2"]));
    await run(() => chat(A).send());

    expect(outgoing.sent).toEqual([]);
    expect(chat(A).composer.text).toBe("unsent\nedited");
  });

  it("does not send the recovered text on the second press of a double tap on Save, only on a later press", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const registry = makeTestAppRegistry();
    const container = await render(
      <ConversationComposer chatId={A} />,
      registry,
    );
    await run(() => chat(A).composer.setText("unsent"));
    await run(() => chat(A).composer.onEditChatMessage(messagesOf[A][1]!));
    await run(() => chat(A).composer.setText("edited"));
    await run(() => registry.set(deletedIdsAtom, ["a2"]));

    await press(byTestId(container, "chat-send"));
    await press(byTestId(container, "chat-send"));

    expect(outgoing.sent).toEqual([]);
    expect(outgoing.edited).toEqual([]);
    expect(chat(A).composer.text).toBe("unsent\nedited");

    vi.setSystemTime(Date.now() + 1_000);
    await press(byTestId(container, "chat-send"));
    expect(outgoing.sent).toEqual([
      { to: A, text: "unsent\nedited", reply: null },
    ]);
  });
});
