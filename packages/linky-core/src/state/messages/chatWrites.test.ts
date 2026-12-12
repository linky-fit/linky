import * as N from "@linky-fit/linkstr";
import * as S from "@linky-fit/linksync";
import { Effect } from "effect";
import { getPublicKey } from "nostr-tools";
import { describe, expect, it } from "vitest";
import { applyChatMessageReceived } from "../../lib/chatInbox";
import { makeTestLinkyStore } from "../../testing/linkyStore";
import { createSecretKey } from "../../testing/nostrKeys";
import { makeChatWrites } from "./chatWrites";
const cid = S.createId<"Contact">();
const pk = getPublicKey(createSecretKey(2));
describe("chatWrites", () => {
  it("stores a redelivered message whose first insert failed", async () => {
    const { store } = makeTestLinkyStore();
    const real = S.makeConversationsRepository(store);
    let fail = true;
    const conversations: S.ConversationsRepository = {
      ...real,
      messages: {
        ...real.messages,
        insertIfAbsent: (r) =>
          fail
            ? ((fail = false), Effect.die(new Error("quota")))
            : real.messages.insertIfAbsent(r),
      },
    };
    const w = makeChatWrites({
      conversations,
      unknownSenders: S.makeUnknownSendersRepository(store),
    });
    const msg = new N.ChatMessageReceived({
      messageId: N.RumorId.make("a".repeat(64)),
      from: N.Pubkey.make(pk),
      body: new N.TextBody({ text: "hello" }),
      replyTo: null,
      root: null,
      editOf: null,
      clientId: null,
      sentAt: N.UnixSeconds.make(1_700_000_100),
    });
    const deliver = () =>
      applyChatMessageReceived(msg, {
        appendLocalNostrMessage: w.appendLocalNostrMessage,
        identitySinceSec: null,
        isBlockedPubkey: () => false,
        logPayStep: () => {},
        markLocalNostrMessageDeleted: () => Promise.resolve({ ok: true }),
        messages: w.latestMessages(),
        resolveContactId: () => cid,
        updateLocalNostrMessage: w.updateLocalNostrMessage,
        visibleSinceSec: null,
        writtenOf: w.writtenOf,
      });
    expect((await deliver().written).ok).toBe(false);
    expect(await deliver().written).toEqual({ ok: true });
    expect(await Effect.runPromise(real.messages.all)).toHaveLength(1);
  });
  it("maintains sorted order and deduplicates burst inserts across out-of-order timestamps", async () => {
    const { store } = makeTestLinkyStore();
    const w = makeChatWrites({
      conversations: S.makeConversationsRepository(store),
      unknownSenders: S.makeUnknownSendersRepository(store),
    });
    const add = (i: number, s: number) =>
      w.appendLocalNostrMessage({
        contactId: cid,
        content: `m-${i}`,
        createdAtSec: 1_700_000_000 + s,
        direction: "in",
        pubkey: pk,
        rumorId: String(i).repeat(64),
        status: "sent",
        wrapId: String(i).repeat(64),
      });
    const res = [500, 100, 300, 200, 400].map((s, i) => add(i, s));
    expect(add(2, 300).id).toBe(res[2]!.id);
    await Promise.all(res.map((r) => r.written));
    expect(w.latestMessages().map((m) => m.createdAtSec)).toEqual(
      [100, 200, 300, 400, 500].map((s) => 1_700_000_000 + s),
    );
  });
});
