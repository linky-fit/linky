import { Pubkey, RumorId } from "@linky-fit/linkstr";
import {
  createId,
  directConversationIdFor,
  nostrMessageIdFor,
} from "../model/ids";
import { messageContentColumns } from "../model/schema";
import { createLinkyStore } from "../model/store";
import { linkyStore, runNow } from "../testing/linky";
import { makeConversationsRepository } from "./conversations";
import { makeUnknownSendersRepository } from "./unknownSenders";

const alice = Pubkey.make("a1".repeat(32));
const rumor = (n: number) => RumorId.make(n.toString(16).padStart(64, "0"));

const incoming = (from: Pubkey, n: number) => ({
  id: nostrMessageIdFor(rumor(n)),
  peerPubkey: from,
  direction: "in",
  content: `hi ${n}`,
  wrapId: rumor(n),
  rumorId: rumor(n),
  pubkey: from,
  createdAtSec: n,
});

const messagesFrom = (
  unknownSenders: ReturnType<typeof makeUnknownSendersRepository>,
  sender: string,
) => runNow(unknownSenders.all).filter((row) => row.peerPubkey === sender);

describe("unknown senders repository", () => {
  it("carries every message content column it holds onto the contact", () => {
    const { store } = linkyStore();
    const unknownSenders = makeUnknownSendersRepository(store);
    const conversations = makeConversationsRepository(store);
    runNow(
      unknownSenders.insert({
        ...incoming(alice, 1),
        clientId: "client-1",
        status: "sent",
        localOnly: "1",
        replyToId: rumor(9),
        replyToContent: "earlier",
        rootMessageId: rumor(8),
        editedAtSec: 5,
        editedFromId: rumor(7),
        isEdited: "1",
        originalContent: "hi",
        deletedAtSec: 6,
      }),
    );
    const [stored] = messagesFrom(unknownSenders, alice);
    const contactId = createId<"Contact">();

    runNow(unknownSenders.moveToContact(alice, contactId));

    const [moved] = runNow(
      conversations.messagesIn(directConversationIdFor(contactId)),
    );
    const contentOf = (row: object | undefined) =>
      Object.keys(messageContentColumns).map((column) =>
        row === undefined ? undefined : Reflect.get(row, column),
      );
    expect(contentOf(moved)).toEqual(contentOf(stored));
    expect(contentOf(moved)).not.toContain(null);
  });

  it("moves once when two devices move the same sender", () => {
    const { db, appOwner } = linkyStore();
    const deviceA = makeUnknownSendersRepository(
      createLinkyStore(db, appOwner),
    );
    const storeB = createLinkyStore(db, appOwner);
    const deviceB = makeUnknownSendersRepository(storeB);
    const contactId = createId<"Contact">();
    runNow(deviceA.insertIfAbsent(incoming(alice, 1)));
    const conversationsB = makeConversationsRepository(storeB);
    // B already holds the message from its own move whose removal has not synced.
    const { peerPubkey: _peerPubkey, ...messageColumns } = incoming(alice, 1);
    void _peerPubkey;
    runNow(
      conversationsB.messages.insertIfAbsent({
        ...messageColumns,
        content: "hi 1, edited on B",
        conversationId: directConversationIdFor(contactId),
      }),
    );

    expect(runNow(deviceA.moveToContact(alice, contactId))).toBe(1);
    expect(runNow(deviceB.moveToContact(alice, contactId))).toBe(0);

    expect(
      runNow(conversationsB.messages.all).map((row) => row.content),
    ).toEqual(["hi 1, edited on B"]);
    expect(runNow(deviceB.all)).toEqual([]);
  });
});
