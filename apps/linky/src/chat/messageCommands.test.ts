// @vitest-environment jsdom
import {
  createId,
  directConversationIdFor,
  type ContactId,
  type ConversationId,
} from "@linky-fit/linksync";
import { Pubkey } from "@linky-fit/linkstr";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry,
  openTestEvolu,
  signedInSession,
} from "../../test/webAppRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { UNKNOWN_CONTACT_ID_PREFIX } from "@linky-fit/linky-core/utils/constants";
import {
  toMessageWriteRow,
  toUnknownSenderWriteRow,
} from "@linky-fit/linky-core/lib/messageRows";
import type { NewLocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import {
  contactsRepositoryAtom,
  conversationsRepositoryAtom,
  unknownSendersRepositoryAtom,
} from "@linky-fit/linky-core/state/session/store";
import { messagesCommandsAtom } from "@linky-fit/linky-core/state/messages/commands";

const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));
const reportAppLog = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({ reportAppLog }));

const UNKNOWN_SENDER = Pubkey.make("a1".repeat(32));

const result = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Parameters<typeof AtomRegistry.getResult<A, E>>[1],
) => Effect.runPromise(AtomRegistry.getResult(registry, atom));

const boot = async () => {
  openLinkyStore.mockResolvedValue(makeTestLinkyStore().store);
  const registry = makeTestAppRegistry({ session: signedInSession() });
  await openTestEvolu(registry);
  return {
    commands: await result(registry, messagesCommandsAtom),
    contacts: await result(registry, contactsRepositoryAtom),
    conversations: await result(registry, conversationsRepositoryAtom),
    unknownSenders: await result(registry, unknownSendersRepositoryAtom),
  };
};

type Booted = Awaited<ReturnType<typeof boot>>;

const message = (
  contactId: string,
  content: string,
  wrapId: string,
): NewLocalNostrMessage => ({
  contactId,
  content,
  createdAtSec: 100,
  direction: "in",
  pubkey: UNKNOWN_SENDER,
  rumorId: null,
  wrapId,
});

const addContact = async ({ contacts }: Booted): Promise<ContactId> => {
  const id = createId<"Contact">();
  await Effect.runPromise(contacts.insert({ id, name: "Alice" }));
  return id;
};

const addMessage = async (
  { conversations }: Booted,
  contactId: ContactId,
  content: string,
) => {
  const wrapId = `wrap-${content}`;
  const row = toMessageWriteRow(
    createId<"Message">(),
    directConversationIdFor(contactId),
    message(contactId, content, wrapId),
    wrapId,
  );
  if (!row) throw new Error("unstorable message");
  await Effect.runPromise(
    Effect.andThen(
      conversations.ensureDirect(contactId),
      conversations.messages.insert(row),
    ),
  );
};

const conversationsOfMessages = async ({ conversations }: Booted) =>
  (await Effect.runPromise(conversations.messages.all)).map(
    (row) => row.conversationId,
  );

beforeEach(() => reportAppLog.mockClear());

describe("reassignContactMessages", () => {
  it("moves a duplicate contact's messages to the kept contact", async () => {
    const booted = await boot();
    const duplicate = await addContact(booted);
    const kept = await addContact(booted);
    await addMessage(booted, duplicate, "one");
    await addMessage(booted, duplicate, "two");
    await addMessage(booted, kept, "three");

    const moved = await booted.commands.reassignContactMessages(
      duplicate,
      kept,
    );

    expect(moved).toBe(2);
    expect(new Set(await conversationsOfMessages(booted))).toEqual(
      new Set<ConversationId>([directConversationIdFor(kept)]),
    );
  });

  it("moves an unknown sender's messages into their contact's conversation", async () => {
    const booted = await boot();
    const contactId = await addContact(booted);
    const unknownContactId = `${UNKNOWN_CONTACT_ID_PREFIX}${UNKNOWN_SENDER}`;
    const row = toUnknownSenderWriteRow(
      createId<"Message">(),
      UNKNOWN_SENDER,
      message(unknownContactId, "hello", "wrap-unknown"),
      "wrap-unknown",
    );
    if (!row) throw new Error("unstorable message");
    await Effect.runPromise(booted.unknownSenders.insert(row));

    const moved = await booted.commands.reassignContactMessages(
      unknownContactId,
      contactId,
    );

    expect(moved).toBe(1);
    expect(await Effect.runPromise(booted.unknownSenders.all)).toEqual([]);
    expect(await conversationsOfMessages(booted)).toEqual([
      directConversationIdFor(contactId),
    ]);
    expect(reportAppLog).toHaveBeenCalledWith(
      expect.objectContaining({ tag: "unknownSenders.movedToContact" }),
    );
  });
});
