import {
  Emoji,
  OwnReactionConfirmed,
  Pubkey,
  ReactionAdded,
  ReactionRetracted,
  RumorId,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { getPublicKey } from "nostr-tools";
import { describe, expect, it, vi } from "vitest";
import { createSecretKey } from "../testing/nostrKeys";
import { NO_WRITE } from "./storeWrite";
import { aggregateReactions } from "./chatReactions";
import type {
  LocalNostrMessage,
  LocalNostrReaction,
  NewLocalNostrReaction,
} from "../types/appTypes";
import {
  createReactionInboxSessionState,
  processReactionInboxEvent,
  reactionKey,
  storedReactionKey,
  type ReactionInboxContext,
} from "./reactionInbox";

const myPubkey = Pubkey.make(getPublicKey(createSecretKey(1)));
const peerPubkey = Pubkey.make(getPublicKey(createSecretKey(2)));
const otherPubkey = Pubkey.make(getPublicKey(createSecretKey(3)));
const TARGET_RUMOR_ID = RumorId.make("a".repeat(64));
const REACTION_ID = RumorId.make("b".repeat(64));
const SENT_AT = 1_700_000_010;

const createStoredMessage = (
  overrides: Partial<LocalNostrMessage> = {},
): LocalNostrMessage => ({
  contactId: "contact-1",
  content: "hello",
  createdAtSec: 1_700_000_000,
  direction: "in",
  id: "stored-message",
  pubkey: peerPubkey,
  rumorId: TARGET_RUMOR_ID,
  status: "sent",
  wrapId: "c".repeat(64),
  ...overrides,
});

const ownReactionConfirmed = (
  overrides: Partial<
    ConstructorParameters<typeof OwnReactionConfirmed>[0]
  > = {},
): OwnReactionConfirmed =>
  new OwnReactionConfirmed({
    reactionId: RumorId.make(REACTION_ID),
    target: RumorId.make(TARGET_RUMOR_ID),
    emoji: Emoji.make("👍"),
    clientId: null,
    sentAt: UnixSeconds.make(SENT_AT),
    ...overrides,
  });

interface HarnessOptions {
  blockedPubkeys?: readonly string[];
  identitySinceSec?: number | null;
  messages?: LocalNostrMessage[];
  reactions?: LocalNostrReaction[];
}

const createHarness = (options: HarnessOptions = {}) => {
  const messages = options.messages ?? [];
  const reactions = options.reactions ?? [];
  const knownReactionKeys = new Set(
    reactions.flatMap(
      (reaction) =>
        storedReactionKey(reaction.reactorPubkey, reaction.wrapId) ?? [],
    ),
  );
  const softDeleted: string[][] = [];
  const storedRetractions: Array<[string, string]> = [];
  const blockedPubkeys = new Set(options.blockedPubkeys ?? []);

  const appendLocalNostrReaction = vi.fn((reaction: NewLocalNostrReaction) => {
    const id = `reaction-${reactions.length + 1}`;
    reactions.push({ ...reaction, id, status: reaction.status ?? "sent" });
    const key = storedReactionKey(reaction.reactorPubkey, reaction.wrapId);
    if (key !== null) knownReactionKeys.add(key);
    return { id, written: NO_WRITE };
  });
  const updateLocalNostrReaction = vi.fn(
    (id: string, updates: Partial<LocalNostrReaction>) => {
      const reaction = reactions.find((candidate) => candidate.id === id);
      if (reaction) Object.assign(reaction, updates);
      const key =
        reaction && updates.wrapId
          ? storedReactionKey(reaction.reactorPubkey, updates.wrapId)
          : null;
      if (key !== null) knownReactionKeys.add(key);
      return NO_WRITE;
    },
  );
  const softDeleteLocalNostrReactionsByWrapIds = vi.fn(
    (wrapIds: readonly string[]) => {
      softDeleted.push([...wrapIds]);
      for (const wrapId of wrapIds) {
        const index = reactions.findIndex(
          (reaction) => reaction.wrapId === wrapId,
        );
        if (index !== -1) reactions.splice(index, 1);
      }
      return NO_WRITE;
    },
  );

  const ctx: ReactionInboxContext = {
    appendLocalNostrReaction,
    identitySinceSec: options.identitySinceSec ?? null,
    isBlockedPubkey: (pubkey) => blockedPubkeys.has(pubkey),
    knownReactionKeys,
    messages,
    myPubkey,
    reactions,
    softDeleteLocalNostrReactionsByWrapIds,
    state: createReactionInboxSessionState(),
    storeRetractedReaction: (reactionId, retractor) => {
      storedRetractions.push([reactionId, retractor]);
      knownReactionKeys.add(reactionKey(retractor, reactionId));
      return NO_WRITE;
    },
    updateLocalNostrReaction,
    visibleSinceSec: null,
  };

  return {
    appendLocalNostrReaction,
    ctx,
    knownReactionKeys,
    messages,
    reactions,
    softDeleted,
    storedRetractions,
  };
};

describe("processReactionInboxEvent", () => {
  it("soft-deletes only the retractor's rows", () => {
    const mine: LocalNostrReaction = {
      createdAtSec: 1,
      emoji: "👍",
      id: "reaction-mine",
      messageId: TARGET_RUMOR_ID,
      reactorPubkey: peerPubkey,
      wrapId: REACTION_ID,
    };
    const someoneElses: LocalNostrReaction = {
      createdAtSec: 2,
      emoji: "❤️",
      id: "reaction-other",
      messageId: TARGET_RUMOR_ID,
      reactorPubkey: otherPubkey,
      wrapId: "d".repeat(64),
    };
    const harness = createHarness({
      messages: [createStoredMessage()],
      reactions: [mine, someoneElses],
    });

    processReactionInboxEvent(
      new ReactionRetracted({
        reactionIds: [RumorId.make(REACTION_ID), RumorId.make("d".repeat(64))],
        from: Pubkey.make(peerPubkey),
        sentAt: UnixSeconds.make(SENT_AT),
      }),
      harness.ctx,
    );

    expect(harness.softDeleted).toEqual([[REACTION_ID]]);
    expect(harness.reactions).toEqual([someoneElses]);
    expect(harness.storedRetractions).toEqual([]);
  });

  it("does not let a peer's retraction suppress reactions they did not author", () => {
    const harness = createHarness({ messages: [createStoredMessage()] });

    processReactionInboxEvent(
      new ReactionRetracted({
        reactionIds: [RumorId.make(REACTION_ID)],
        from: Pubkey.make(peerPubkey),
        sentAt: UnixSeconds.make(SENT_AT),
      }),
      harness.ctx,
    );
    processReactionInboxEvent(ownReactionConfirmed(), harness.ctx);

    expect(harness.appendLocalNostrReaction).toHaveBeenCalledTimes(1);
    expect(harness.reactions[0]?.reactorPubkey).toBe(myPubkey);
  });

  // A peer going 👍 → ❤️ → 👍, whose retractions travel apart from the reactions.
  const [first, second, third] = ["1", "2", "3"].map((digit) =>
    RumorId.make(digit.repeat(64)),
  );
  const added = (reactionId: RumorId, emoji: string, sentAt: number) =>
    new ReactionAdded({
      reactionId,
      target: TARGET_RUMOR_ID,
      emoji: Emoji.make(emoji),
      from: peerPubkey,
      sentAt: UnixSeconds.make(sentAt),
    });
  const retracted = (reactionId: RumorId) =>
    new ReactionRetracted({
      reactionIds: [reactionId],
      from: peerPubkey,
      sentAt: UnixSeconds.make(SENT_AT),
    });
  const reactions = [
    added(first, "👍", SENT_AT),
    added(second, "❤️", SENT_AT + 1),
    added(third, "👍", SENT_AT + 2),
  ];
  const retractions = [retracted(first), retracted(second)];

  it.each([
    ["reactions first", [...reactions, ...retractions]],
    ["retractions first", [...retractions, ...reactions]],
    ["newest first", [...retractions, ...reactions].reverse()],
    ["no retraction at all", reactions],
  ])("shows a peer's latest emoji with %s", (_order, events) => {
    const harness = createHarness({ messages: [createStoredMessage()] });

    for (const event of events) processReactionInboxEvent(event, harness.ctx);

    expect(aggregateReactions(harness.reactions, myPubkey)).toEqual([
      { emoji: "👍", count: 1, reactedByMe: false },
    ]);
    expect(harness.reactions.map((reaction) => reaction.wrapId)).toContain(
      third,
    );
  });
});
