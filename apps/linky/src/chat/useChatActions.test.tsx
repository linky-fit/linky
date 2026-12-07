import { useAtomValue } from "@linky-fit/linkstr-react";
import { DELETED_MESSAGE_CONTENT } from "@linky-fit/linky-core/lib/deletedMessage";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import type { ChatSelectedContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import type {
  EditChatContext,
  ReplyContext,
} from "@linky-fit/linky-core/state/messages/chat";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import type { StagedFile } from "../platform/stagedFile";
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

const outgoing = vi.hoisted(
  (): {
    sent: Sent[];
    edited: Edited[];
    files: string[];
    upload: () => Promise<"enqueued" | "failed">;
  } => ({
    sent: [],
    edited: [],
    files: [],
    upload: async () => "enqueued",
  }),
);

vi.mock("@linky-fit/linky-core/react/messages/useSendChatMessage", () => ({
  useSendChatMessage:
    (params: {
      chatDraft: string;
      readReplyContext: () => ReplyContext | null;
      replyContext: ReplyContext | null;
      selectedContact: { id: string } | null;
    }) =>
    async (options?: { readonly imageFile?: { readonly id: string } }) => {
      if (options?.imageFile) {
        outgoing.files.push(options.imageFile.id);
        return outgoing.upload();
      }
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

beforeEach(() => {
  outgoing.sent = [];
  outgoing.edited = [];
  outgoing.files = [];
  outgoing.upload = async () => "enqueued";
  mounted.clear();
});

describe("a conversation's reply and edit", () => {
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
});

describe("a conversation's staged files", () => {
  const picked = (id: string): StagedFile => ({
    id,
    name: `${id}.png`,
    type: "image/png",
    size: 10,
    arrayBuffer: async () => new ArrayBuffer(10),
    previewUri: null,
    blob: null,
    uri: null,
  });

  it("keep a file whose upload failed for a retry or removal, and send no text after it", async () => {
    outgoing.upload = async () => "failed";
    await renderBoth();
    await run(() => chat(A).attachments.add([picked("one")]));
    await run(() => chat(A).composer.setText("caption"));

    await run(() => chat(A).send());
    expect(chat(A).attachments.files.map((file) => file.id)).toEqual(["one"]);
    expect(outgoing.sent).toEqual([]);

    outgoing.upload = async () => "enqueued";
    await run(() => chat(A).send());
    expect(outgoing.files).toEqual(["one", "one"]);
    expect(outgoing.sent).toEqual([{ to: A, text: "caption", reply: null }]);

    await run(() => chat(A).attachments.add([picked("three")]));
    await run(() => chat(A).attachments.remove(chat(A).attachments.files[0]!));
    expect(chat(A).attachments.files).toEqual([]);
  });
});
