import { RumorId } from "@linky-fit/linkstr";
import { RegistryContext } from "@linky-fit/linkstr-react";
import * as Lsync from "@linky-fit/linksync";
import { useInboxMessageState } from "@linky-fit/linky-core/react/messages";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/index";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { act, useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { makeTestAppRegistry, openTestEvolu } from "../../test/webAppRegistry";
const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));
describe("useInboxMessageState", () => {
  it("shows one message when an older random-id row holds the same rumor", async () => {
    const { store } = makeTestLinkyStore();
    const conversations = Lsync.makeConversationsRepository(store);
    const unknownSenders = Lsync.makeUnknownSendersRepository(store);
    const contactId = Lsync.createId<"Contact">();
    const rumorId = RumorId.make("a".repeat(64));
    const row = {
      conversationId: Lsync.directConversationIdFor(contactId),
      direction: "in",
      content: "hello",
      wrapId: rumorId,
      rumorId,
      createdAtSec: 100,
      status: "sent",
    };
    await Effect.runPromise(
      Effect.all([
        Lsync.makeContactsRepository(store).insert({
          id: contactId,
          name: "Contact",
        }),
        conversations.ensureDirect(contactId),
        conversations.messages.insert({
          ...row,
          id: Lsync.createId<"Message">(),
        }),
        conversations.messages.insert({
          ...row,
          id: Lsync.nostrMessageIdFor(rumorId),
        }),
      ]),
    );
    openLinkyStore.mockResolvedValue(store);
    const registry = makeTestAppRegistry();
    await openTestEvolu(registry);
    await Effect.runPromise(AtomRegistry.getResult(registry, chatWritesAtom));
    const box: { current: ReturnType<typeof useInboxMessageState> | null } = {
      current: null,
    };
    const Probe = () => {
      const next = useInboxMessageState({ conversations, unknownSenders });
      useEffect(() => void (box.current = next), [next]);
      return null;
    };
    const view = await renderIntoDocument(
      <RegistryContext.Provider value={registry}>
        <Probe />
      </RegistryContext.Provider>,
    );
    expect(box.current?.nostrMessagesLocal).toHaveLength(1);
    await act(async () => {
      box.current?.appendLocalNostrMessage({
        contactId,
        content: "hello",
        createdAtSec: 100,
        direction: "in",
        pubkey: "peer",
        rumorId,
        status: "sent",
        wrapId: rumorId,
      });
    });
    expect(await Effect.runPromise(conversations.messages.all)).toHaveLength(2);
    await view.unmount();
  });
});
