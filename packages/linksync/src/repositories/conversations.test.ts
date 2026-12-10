import { createId, directConversationIdFor } from "@linky-fit/domain";
import { linkyStore, runNow } from "../testing/linky";
import { makeConversationsRepository } from "./conversations";

describe("conversations repository", () => {
  it("creates the direct conversation of a contact once, with a derived id", () => {
    const { store } = linkyStore();
    const conversations = makeConversationsRepository(store);
    const contactId = createId<"Contact">();
    const first = runNow(conversations.ensureDirect(contactId));
    const second = runNow(conversations.ensureDirect(contactId));
    expect(first.id).toBe(directConversationIdFor(contactId));
    expect(second.id).toBe(first.id);
    expect(runNow(conversations.all)).toHaveLength(1);
    expect(runNow(conversations.forContact(contactId))?.kind).toBe("direct");
  });

  it("keeps a removed reaction's tombstone readable", () => {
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
        wrapId: "wrap-removed",
      }),
    );
    runNow(conversations.reactions.remove(id));
    expect(runNow(conversations.reactions.all)).toHaveLength(0);
    expect(runNow(conversations.removedReactions).map((r) => r.wrapId)).toEqual(
      ["wrap-removed"],
    );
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

  it("takes an old conversation forward when its cursor moves after a rotation", () => {
    const { db, store } = linkyStore();
    const conversations = makeConversationsRepository(store);
    const { id } = runNow(conversations.ensureDirect(createId<"Contact">()));
    runNow(store.rotate("messages"));
    runNow(conversations.markSeen(id, 50));
    const live = runNow(conversations.all);
    expect(live).toHaveLength(1);
    expect(live[0]?.ownerId).toBe(store.shardOwner("messages", 1).id);
    const oldCopy = runNow(db.readTable("conversation")).find(
      (row) => row.ownerId === store.shardOwner("messages", 0).id,
    );
    expect(oldCopy?.isDeleted).toBe(1);
  });
});
