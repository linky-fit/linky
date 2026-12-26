import { createId } from "@linky-fit/domain";
import { RumorId } from "@linky-fit/linkstr";
import { Effect } from "effect";
import { makeInMemoryShardDb } from "../core";
import { nostrMessageIdFor } from "../model/ids";
import { linkyTableColumns, type LinkyDbSchema } from "../model/schema";
import { createLinkyStore } from "../model/store";
import { linkyStore, runNow } from "../testing/linky";
import { testAppOwner } from "../testing/toy";
import { makeConversationsRepository } from "./conversations";
import { makeGroupMessagesRepository } from "./groupMessages";

describe("conversations repository", () => {
  it("keeps peer receipts when a chat opens before its older shard arrives", async () => {
    const owner = testAppOwner();
    const db = makeInMemoryShardDb<LinkyDbSchema>(linkyTableColumns, {
      holdSync: true,
    });
    const store = createLinkyStore(db, owner, {
      holdWritesUntilHydrated: true,
      restoreFirst: ["contacts"],
    });
    runNow(store.reconcileSync());
    for (const id of db.usedOwners()) db.finishSync(id);
    const contact = createId<"Contact">();
    const opening = Effect.runPromise(
      makeConversationsRepository(store).ensureDirect(contact),
    );

    const source = createLinkyStore(db, owner);
    const chats = makeConversationsRepository(source);
    const { id } = runNow(chats.ensureDirect(contact));
    runNow(chats.setPeerSeen(id, { sinceSec: 10, atSec: 20 }));
    runNow(source.rotate("messages"));
    for (const shard of runNow(store.syncOwners())) db.finishSync(shard.id);

    expect(await opening).toMatchObject({
      peerSeenSinceSec: 10,
      peerSeenAtSec: 20,
    });
    expect(runNow(db.readTable("conversation"))).toHaveLength(1);
  });

  it("counts a group-only shard toward visible history without adding a direct message", () => {
    const { store } = linkyStore();
    const groups = makeGroupMessagesRepository(store);
    const conversations = makeConversationsRepository(store);
    const rumorId = RumorId.make("ab".repeat(32));
    const message = {
      id: nostrMessageIdFor(rumorId),
      rumorId,
      author: "alice",
      members: JSON.stringify(["alice", "bob", "carol"]),
      text: "Hello",
      sentAtSec: 1,
    };
    runNow(store.rotate("messages"));
    runNow(groups.insertIfAbsent(message));
    for (let i = 0; i < 3; i++) runNow(store.rotate("messages"));
    runNow(store.forget("messages"));

    expect(runNow(groups.insertIfAbsent(message))).toBe(false);
    expect(runNow(groups.all)).toMatchObject([{ ...message, subject: null }]);
    expect(runNow(conversations.messages.all)).toEqual([]);
    expect(runNow(conversations.visibleSinceSec)).not.toBeNull();
  });

  it("drops an older shard tombstone once a newer shard holds a live copy", () => {
    const { store } = linkyStore();
    const conversations = makeConversationsRepository(store);
    const chat = runNow(conversations.ensureDirect(createId<"Contact">()));
    const id = createId<"Reaction">();
    runNow(
      conversations.reactions.insert({
        id,
        conversationId: chat.id,
        messageId: "rumor",
        reactorPubkey: "pk",
        emoji: "👍",
        createdAtSec: 2,
        wrapId: "wrap-old",
      }),
    );
    runNow(conversations.reactions.remove(id));
    runNow(store.rotate("messages"));
    runNow(
      conversations.reactions.insert({
        id,
        conversationId: chat.id,
        messageId: "rumor",
        reactorPubkey: "pk",
        emoji: "👍",
        createdAtSec: 3,
        wrapId: "wrap-new",
      }),
    );
    expect(runNow(conversations.reactions.all).map((r) => r.wrapId)).toEqual([
      "wrap-new",
    ]);
    expect(runNow(conversations.removedReactions)).toEqual([]);
  });
  it("reads the highest cursor ever written after another device's stale write lowered it", () => {
    const { store } = linkyStore();
    const conversations = makeConversationsRepository(store);
    const contactId = createId<"Contact">();
    const { id } = runNow(conversations.ensureDirect(contactId));
    runNow(conversations.markSeen(id, 100));
    runNow(store.rotate("messages"));
    runNow(conversations.update(id, { lastSeenAtSec: 90 }));
    expect(runNow(conversations.all)[0]?.lastSeenAtSec).toBe(100);
    expect(runNow(conversations.forContact(contactId))?.lastSeenAtSec).toBe(
      100,
    );
  });
});
