import {
  ClientId,
  EnqueueReceipt,
  OutboxJobId,
  outboxRumorId,
  Pubkey,
  RumorId,
  UnixSeconds,
} from "@linky-fit/linkstr";
import {
  RegistryContext,
  type EnqueueOutboxInput,
} from "@linky-fit/linkstr-react";
import {
  createId,
  directConversationIdFor,
  makeContactsRepository,
  makeConversationsRepository,
  makeUnknownSendersRepository,
  nostrReactionIdFor,
} from "@linky-fit/linksync";
import { DELETED_MESSAGE_CONTENT } from "@linky-fit/linky-core/lib/deletedMessage";
import { useMessageWrites } from "@linky-fit/linky-core/react/messages/useMessageWrites";
import { useSendReaction } from "@linky-fit/linky-core/react/messages/useSendReaction";
import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { Effect, Exit } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { getPublicKey, nip19 } from "nostr-tools";
import { act, useEffect } from "react";
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { makeTestAppRegistry, openTestEvolu } from "../../test/webAppRegistry";

const { enqueueOutbox, openLinkyStore } = vi.hoisted(() => ({
  enqueueOutbox:
    vi.fn<(input: EnqueueOutboxInput) => Promise<Exit.Exit<EnqueueReceipt>>>(),
  openLinkyStore: vi.fn(),
}));

vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({ enqueueOutbox }),
}));
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));

const ME = Pubkey.make(getPublicKey(createSecretKey(1)));
const PEER = getPublicKey(createSecretKey(2));
const MESSAGE = "44".repeat(32);
const OLD_REACTION = "55".repeat(32);
const NOW = 1_730_000_000;

/** A chat on a real store, whose message already carries my 👍. */
const setup = async () => {
  const { store } = makeTestLinkyStore();
  const conversations = makeConversationsRepository(store);
  const unknownSenders = makeUnknownSendersRepository(store);
  const contact = { id: createId<"Contact">(), npub: nip19.npubEncode(PEER) };
  await Effect.runPromise(
    makeContactsRepository(store).insert({ ...contact, name: "Peer" }),
  );
  openLinkyStore.mockResolvedValue(store);
  const registry = makeTestAppRegistry();
  await openTestEvolu(registry);
  const chatWrites = await Effect.runPromise(
    AtomRegistry.getResult(registry, chatWritesAtom),
  );
  await chatWrites.appendLocalNostrMessage({
    contactId: contact.id,
    content: "hello",
    createdAtSec: NOW - 10,
    direction: "in",
    pubkey: PEER,
    rumorId: MESSAGE,
    status: "sent",
    wrapId: MESSAGE,
  }).written;

  const setStatus = vi.fn();
  const removeFailure = vi.fn<() => WriteOutcome | null>(() => null);
  const chat: {
    append: ReturnType<typeof useMessageWrites>["appendLocalNostrReaction"];
    react: (emoji: string) => Promise<void>;
    showDeleted: ReturnType<typeof useMessageWrites>["showMessageDeleted"];
  } = {
    append: () => {
      throw new Error("not rendered");
    },
    react: async () => {},
    showDeleted: () => {
      throw new Error("not rendered");
    },
  };
  const Harness = () => {
    const writes = useMessageWrites({ conversations, unknownSenders });
    const send = useSendReaction({
      appendLocalNostrReaction: writes.appendLocalNostrReaction,
      currentNsec: nip19.nsecEncode(createSecretKey(1)),
      readStoredReactions: writes.readStoredReactions,
      removeNostrReaction: async (id) =>
        removeFailure() ?? (await writes.removeNostrReaction(id)),
      route: { kind: "chat" },
      selectedContact: contact,
      setStatus,
      t: (key) => key,
    });
    useEffect(() => {
      chat.append = writes.appendLocalNostrReaction;
      chat.showDeleted = writes.showMessageDeleted;
      chat.react = (emoji) =>
        send({
          emoji,
          messageAuthorPubkey: PEER,
          messageRumorId: MESSAGE,
          targetKind: "text",
        });
    }, [send, writes.appendLocalNostrReaction, writes.showMessageDeleted]);
    return null;
  };
  await renderIntoDocument(
    <RegistryContext.Provider value={registry}>
      <Harness />
    </RegistryContext.Provider>,
  );
  await act(async () => {
    await chat.append({
      createdAtSec: NOW,
      emoji: "👍",
      messageId: MESSAGE,
      reactorPubkey: ME,
      status: "sent",
      wrapId: OLD_REACTION,
    }).written;
  });

  const stored = () => Effect.runPromise(conversations.reactions.all);
  const storedEmojis = async () => (await stored()).map((row) => row.emoji);
  /** Picks the emojis without a pause; each waits for the one before. */
  const pick = (...emojis: string[]) =>
    act(async () => {
      for (const emoji of emojis) void chat.react(emoji);
    });
  return {
    chat,
    chatWrites,
    contact,
    conversations,
    pick,
    removeFailure,
    setStatus,
    stored,
    storedEmojis,
  };
};

const enqueued = () =>
  enqueueOutbox.mock.calls.flatMap(([{ op }]) =>
    op._tag === "reaction" ? [op] : [],
  );
const enqueuedIds = () => enqueued().map((op) => outboxRumorId(op, ME));
const retractedIds = () =>
  enqueueOutbox.mock.calls.flatMap(([{ op }]) =>
    op._tag === "reaction.retract" ? op.draft.reactionIds : [],
  );

describe("showMessageDeleted", () => {
  it("succeeds although a reaction under the placeholder could not be removed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { chat, chatWrites, conversations, stored } = await setup();
    vi.spyOn(conversations.reactions, "remove").mockReturnValue(
      Effect.die(new Error("disk full")),
    );
    const [message] = chatWrites.latestMessages();
    assert(message);

    expect(await chat.showDeleted(message)).toEqual({ ok: true });
    expect(await Effect.runPromise(conversations.messages.all)).toMatchObject([
      { content: DELETED_MESSAGE_CONTENT },
    ]);
    expect(await stored()).toHaveLength(1);
    vi.restoreAllMocks();
  });
});

describe("useSendReaction", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
    enqueueOutbox.mockReset().mockImplementation(async ({ op, ref }) =>
      Exit.succeed(
        new EnqueueReceipt({
          jobId: OutboxJobId.make("job-1"),
          ref,
          rumorId: RumorId.make("33".repeat(32)),
          clientId: ClientId.make("client-1"),
          sentAt: UnixSeconds.make(op.draft.sentAt ?? NOW),
        }),
      ),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows the new emoji and enqueues it before the old one's retraction", async () => {
    const { pick, setStatus, stored } = await setup();

    await pick("❤️");

    await vi.waitFor(() => expect(enqueueOutbox).toHaveBeenCalledTimes(2));
    expect(enqueueOutbox.mock.calls.map(([{ op }]) => op._tag)).toEqual([
      "reaction",
      "reaction.retract",
    ]);
    expect(await stored()).toMatchObject([
      { emoji: "❤️", status: "pending", wrapId: enqueuedIds()[0] },
    ]);
    expect(retractedIds()).toEqual([OLD_REACTION]);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("keeps only the last of several quick picks and retracts the others", async () => {
    const { pick, storedEmojis } = await setup();

    await pick("❤️", "🔥", "👍");

    await vi.waitFor(async () => expect(await storedEmojis()).toEqual(["👍"]));
    expect(enqueued()).toHaveLength(3);
    expect(retractedIds()).toEqual([
      OLD_REACTION,
      ...enqueuedIds().slice(0, 2),
    ]);
    expect(enqueued().map(({ draft }) => draft.sentAt)).toEqual([
      NOW + 1,
      NOW + 2,
      NOW + 3,
    ]);
  });

  it("dates a new emoji after one just taken back, whose retraction may be lost", async () => {
    const { pick, storedEmojis } = await setup();

    await pick("❤️", "❤️", "🔥");

    await vi.waitFor(() => expect(enqueued()).toHaveLength(2));
    expect(await storedEmojis()).toEqual(["🔥"]);
    expect(enqueued().map(({ draft }) => draft.sentAt)).toEqual([
      NOW + 1,
      NOW + 2,
    ]);
  });

  it("adds an emoji again although a removed copy of it lingers in an older row", async () => {
    const { contact, conversations, pick } = await setup();
    const wrapId = RumorId.make("66".repeat(32));
    await Effect.runPromise(
      Effect.andThen(
        conversations.reactions.insert({
          id: createId<"Reaction">(),
          conversationId: directConversationIdFor(contact.id),
          messageId: MESSAGE,
          reactorPubkey: ME,
          emoji: "🔥",
          createdAtSec: NOW + 5,
          status: "sent",
          wrapId,
        }),
        // Another device stored the removal before it had the reaction.
        conversations.reactions.removeIfAbsent({
          id: nostrReactionIdFor(wrapId, ME),
          reactorPubkey: ME,
          wrapId,
        }),
      ),
    );

    await pick("🔥");

    await vi.waitFor(() => expect(enqueued()).toHaveLength(1));
    expect(retractedIds()).toEqual([OLD_REACTION]);
  });

  it("queues the retraction and says so when a reaction is removed offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { pick, setStatus, storedEmojis } = await setup();

    await pick("👍");

    await vi.waitFor(() =>
      expect(setStatus.mock.calls).toEqual([["chatQueued"]]),
    );
    expect(await storedEmojis()).toEqual([]);
    expect(retractedIds()).toEqual([OLD_REACTION]);
  });

  it("keeps a reaction whose retraction the outbox could not store, so the next pick retracts it", async () => {
    enqueueOutbox.mockResolvedValueOnce(Exit.die("storage full"));
    const { pick, setStatus, storedEmojis } = await setup();

    await pick("👍");

    await vi.waitFor(() => expect(setStatus).toHaveBeenCalledOnce());
    expect(setStatus.mock.calls).toEqual([["chatReactionFailed"]]);
    expect(await storedEmojis()).toEqual(["👍"]);

    enqueueOutbox.mockClear();
    await pick("👍");

    await vi.waitFor(async () => expect(await storedEmojis()).toEqual([]));
    expect(retractedIds()).toEqual([OLD_REACTION]);
  });

  it("keeps the old emoji when the outbox could not store the new one", async () => {
    enqueueOutbox.mockResolvedValueOnce(Exit.die("storage full"));
    const { pick, setStatus, storedEmojis } = await setup();

    await pick("❤️");

    await vi.waitFor(() => expect(setStatus).toHaveBeenCalledOnce());
    expect(await storedEmojis()).toEqual(["👍"]);
    expect(retractedIds()).toEqual([]);
  });

  it("says a new emoji still shows when it could be neither queued nor removed again", async () => {
    enqueueOutbox.mockResolvedValueOnce(Exit.die("storage full"));
    const { pick, removeFailure, setStatus } = await setup();
    removeFailure.mockReturnValueOnce({ ok: false, error: "disk full" });

    await pick("❤️");

    await vi.waitFor(() =>
      expect(setStatus.mock.calls).toEqual([["chatReactionLeftShown"]]),
    );
    expect(retractedIds()).toEqual([]);
  });

  it("retracts the old emoji with the next pick when only its retraction could not be stored", async () => {
    const { pick, setStatus, storedEmojis } = await setup();
    const enqueue = enqueueOutbox.getMockImplementation();
    assert(enqueue);
    enqueueOutbox.mockImplementationOnce(enqueue);
    enqueueOutbox.mockResolvedValueOnce(Exit.die("storage full"));

    await pick("❤️");

    // Both sides show the new emoji already, so there is nothing to tell the user.
    await vi.waitFor(() => expect(enqueueOutbox).toHaveBeenCalledTimes(2));
    expect((await storedEmojis()).sort()).toEqual(["❤️", "👍"].sort());
    expect(setStatus).not.toHaveBeenCalled();
    enqueueOutbox.mockClear();
    await pick("❤️");

    await vi.waitFor(async () => expect(await storedEmojis()).toEqual([]));
    expect(retractedIds()).toHaveLength(2);
    expect(retractedIds()).toContain(OLD_REACTION);
  });

  it("says when only this device could not remove a reaction, and removes it with the next pick", async () => {
    const { pick, removeFailure, setStatus, storedEmojis } = await setup();
    removeFailure.mockReturnValueOnce({ ok: false, error: "disk full" });

    await pick("👍");

    await vi.waitFor(() =>
      expect(setStatus.mock.calls).toEqual([["chatReactionNotRemoved"]]),
    );
    expect(await storedEmojis()).toEqual(["👍"]);

    await pick("👍");

    await vi.waitFor(async () => expect(await storedEmojis()).toEqual([]));
  });

  it("only removes the reaction when the same emoji is picked again", async () => {
    const { pick, storedEmojis } = await setup();

    await pick("👍");

    await vi.waitFor(() => expect(retractedIds()).toEqual([OLD_REACTION]));
    expect(await storedEmojis()).toEqual([]);
    expect(enqueued()).toEqual([]);
  });
});
