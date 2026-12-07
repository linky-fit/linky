import { createId } from "../model/ids";
import { linkyStore, runNow } from "../testing/linky";
import { makeContactsRepository } from "./contacts";
import { makeConversationsRepository } from "./conversations";

describe("contacts repository", () => {
  it("keeps a contact edited after a rotation in the active shard", () => {
    const { db, store } = linkyStore();
    const contacts = makeContactsRepository(store);
    const id = createId<"Contact">();
    runNow(contacts.insert({ id, name: "Alice" }));
    runNow(store.rotate("contacts"));
    runNow(contacts.update(id, { name: "Alicia" }));
    const copies = runNow(db.readTable("contact"));
    expect(copies).toHaveLength(2);
    expect(runNow(contacts.all)).toMatchObject([
      { name: "Alicia", ownerId: store.shardOwner("contacts", 1).id },
    ]);
  });

  it("unarchives a contact and the conversation an older version archived", () => {
    const { store } = linkyStore();
    const contacts = makeContactsRepository(store);
    const conversations = makeConversationsRepository(store);
    const id = createId<"Contact">();
    runNow(contacts.insert({ id }));
    const chat = runNow(conversations.ensureDirect(id));
    runNow(conversations.update(chat.id, { archivedAtSec: 20 }));
    runNow(contacts.archive(id, 30));
    expect(runNow(contacts.byId(id))).toMatchObject({ archivedAtSec: 30 });

    runNow(contacts.unarchive(id));
    expect(runNow(contacts.byId(id))).toMatchObject({ archivedAtSec: null });
    expect(runNow(conversations.byId(chat.id))).toMatchObject({
      archivedAtSec: null,
    });
  });
});
