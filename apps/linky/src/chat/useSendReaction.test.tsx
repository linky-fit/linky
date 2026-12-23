import {
  ClientId,
  EnqueueReceipt,
  OutboxJobId,
  outboxRumorId,
  Pubkey,
  RumorId,
  UnixSeconds,
  type RetractionDraft,
} from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import { NO_WRITE } from "@linky-fit/linky-core/lib/storeWrite";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import type { LocalNostrReaction } from "@linky-fit/linky-core/types/appTypes";
import { Exit } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";

const { enqueueOutbox, retractReaction } = vi.hoisted(() => ({
  enqueueOutbox:
    vi.fn<(input: EnqueueOutboxInput) => Promise<Exit.Exit<EnqueueReceipt>>>(),
  retractReaction:
    vi.fn<(draft: RetractionDraft) => Promise<Exit.Exit<void, string>>>(),
}));

vi.mock("@linky-fit/linkstr-react", () => ({
  useLinkstrCommands: () => ({ enqueueOutbox, retractReaction }),
}));

import { useSendReaction } from "@linky-fit/linky-core/react/messages/useSendReaction";

const ME = getPublicKey(createSecretKey(1));
const PEER = getPublicKey(createSecretKey(2));
const MESSAGE = "44".repeat(32);
const NOW = 1_730_000_000;
const OLD: LocalNostrReaction = {
  id: "old",
  messageId: MESSAGE,
  reactorPubkey: ME,
  emoji: "👍",
  createdAtSec: NOW,
  wrapId: "55".repeat(32),
  status: "sent",
};

/** A chat whose message already carries my 👍. */
const setup = async () => {
  const setStatus = vi.fn();
  const chat: {
    reactions: LocalNostrReaction[];
    react: (emoji: string) => Promise<void>;
  } = {
    reactions: [OLD],
    react: async () => {},
  };
  const Harness = () => {
    const [reactions, setReactions] = useState([OLD]);
    const send = useSendReaction({
      appendLocalNostrReaction: (reaction) => {
        const id = `row-${reaction.wrapId}`;
        setReactions((rows) => [...rows, { ...reaction, id }]);
        return { id, written: NO_WRITE };
      },
      currentNsec: nip19.nsecEncode(createSecretKey(1)),
      reactionsByMessageId: new Map([[MESSAGE, reactions]]),
      route: { kind: "chat" },
      selectedContact: { id: "contact-1", npub: nip19.npubEncode(PEER) },
      setStatus,
      softDeleteLocalNostrReaction: (id) =>
        setReactions((rows) => rows.filter((row) => row.id !== id)),
      t: (key) => key,
    });
    useEffect(() => {
      chat.reactions = reactions;
      chat.react = (emoji) =>
        send({
          emoji,
          messageAuthorPubkey: PEER,
          messageRumorId: MESSAGE,
          targetKind: "text",
        });
    }, [reactions, send]);
    return null;
  };
  await renderIntoDocument(<Harness />);
  // Not awaited: a test's retraction or enqueue may never settle.
  const react = (...emojis: string[]) =>
    act(async () => {
      for (const emoji of emojis) void chat.react(emoji);
    });
  return { chat, react, setStatus };
};

const enqueuedDrafts = () =>
  enqueueOutbox.mock.calls.flatMap(([{ op }]) =>
    op._tag === "reaction" ? [op] : [],
  );

describe("useSendReaction", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
    retractReaction.mockReset().mockReturnValue(new Promise(() => {}));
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
  });

  it("shows and enqueues the new emoji while the old one's retraction never settles", async () => {
    const { chat, react, setStatus } = await setup();

    await react("❤️");

    const [op] = enqueuedDrafts();
    expect(chat.reactions).toHaveLength(1);
    expect(chat.reactions[0]).toMatchObject({
      emoji: "❤️",
      status: "pending",
      wrapId: op && outboxRumorId(op, Pubkey.make(ME)),
    });
    expect(retractReaction.mock.calls[0]?.[0].reactionIds).toEqual([
      OLD.wrapId,
    ]);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("retracts every replaced emoji and orders the new ones when changed quickly", async () => {
    // Even an enqueue under way leaves the reaction retractable.
    enqueueOutbox.mockReturnValue(new Promise(() => {}));
    const { chat, react } = await setup();

    await react("❤️");
    const heart = chat.reactions[0]?.wrapId;
    await react("👍");

    expect(chat.reactions.map((reaction) => reaction.emoji)).toEqual(["👍"]);
    expect(
      retractReaction.mock.calls.map(([draft]) => draft.reactionIds),
    ).toEqual([[OLD.wrapId], [heart]]);
    expect(enqueuedDrafts().map(({ draft }) => draft.sentAt)).toEqual([
      NOW + 1,
      NOW + 2,
    ]);
  });

  it("keeps the last of two emojis picked before the first one is stored", async () => {
    const { chat, react } = await setup();

    await react("❤️", "👍");

    expect(chat.reactions.map((reaction) => reaction.emoji)).toEqual(["👍"]);
    expect(chat.reactions[0]?.id).not.toBe(OLD.id);
    expect(enqueuedDrafts().map(({ draft }) => draft.emoji)).toEqual([
      "❤️",
      "👍",
    ]);
  });

  it("says the change is queued when the retraction fails, and keeps the new emoji", async () => {
    retractReaction.mockResolvedValue(Exit.fail("no relay reachable"));
    const { chat, react, setStatus } = await setup();

    await react("❤️");

    expect(setStatus.mock.calls).toEqual([["chatQueued"]]);
    expect(chat.reactions.map((reaction) => reaction.emoji)).toEqual(["❤️"]);
  });

  it("only removes the reaction when the same emoji is picked again", async () => {
    const { chat, react } = await setup();

    await react("👍");

    expect(chat.reactions).toEqual([]);
    expect(retractReaction).toHaveBeenCalledTimes(1);
    expect(enqueueOutbox).not.toHaveBeenCalled();
  });
});
