import {
  createId,
  makeConversationsRepository,
  type ContactId,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { act } from "react";
import { describe, expect, it } from "vitest";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { useChatReadCursorSync } from "@linky-fit/linky-core/react/messages/useChatReadCursorSync";

type Params = Parameters<typeof useChatReadCursorSync>[0];

const incoming = (createdAtSec: number): LocalNostrMessage => ({
  id: `m-${createdAtSec}`,
  contactId: "c",
  content: "hi",
  createdAtSec,
  direction: "in",
  pubkey: "peer",
  rumorId: `r-${createdAtSec}`,
  wrapId: `w-${createdAtSec}`,
});

const mount = async (params: Params) => {
  const Probe = ({ params }: { params: Params }) => {
    useChatReadCursorSync(params);
    return null;
  };
  return renderIntoDocument(<Probe params={params} />);
};

describe("useChatReadCursorSync", () => {
  it("writes the cursor to the contact's conversation in the messages scope only", async () => {
    const { db, store } = makeTestLinkyStore();
    const conversations = makeConversationsRepository(store);
    const contactId: ContactId = createId<"Contact">();
    const params: Params = {
      chatMessages: [incoming(100), incoming(200)],
      conversations,
      documentVisible: true,
      hydrated: true,
      route: { kind: "chat", id: contactId },
      selectedContact: { id: contactId, chatLastSeenAtSec: null },
    };
    const view = await mount(params);
    await act(async () => {
      await Promise.resolve();
    });

    const chat = await Effect.runPromise(conversations.forContact(contactId));
    expect(chat?.lastSeenAtSec).toBe(200);
    const contactsOwner = store.shardOwner("contacts", 0).id;
    const messagesOwner = store.shardOwner("messages", 0).id;
    expect(chat?.ownerId).toBe(messagesOwner);
    expect(chat?.ownerId).not.toBe(contactsOwner);
    expect(await Effect.runPromise(db.readTable("contact"))).toHaveLength(0);
    await view.unmount();
  });
});
