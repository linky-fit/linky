import {
  createId,
  directConversationIdFor,
  makeContactsRepository,
  makeConversationsRepository,
  makeUnknownSendersRepository,
  nostrMessageIdFor,
  type ContactId,
  type LinkyStore,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import React, { act } from "react";
import { RumorId } from "@linky-fit/linkstr";
import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vitest";
import { makeTestAppRegistry, openTestEvolu } from "../../test/webAppRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type { NewLocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";

const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));

import { useInboxMessageState } from "@linky-fit/linky-core/react/messages/useInboxMessageState";
import { chatMessagesAtom } from "@linky-fit/linky-core/state/messages/readModel";
import type {
  ConversationsRepository,
  UnknownSendersRepository,
} from "@linky-fit/linksync";

type Route = { readonly kind: string; readonly id?: string };

/** The inbox state and the open conversation's messages, as MessagesSync and the chat screen read them. */
const useMessagesDomain = ({
  conversations,
  route,
  unknownSenders,
}: {
  readonly conversations: ConversationsRepository;
  readonly route: Route;
  readonly unknownSenders: UnknownSendersRepository;
}) => {
  const inbox = useInboxMessageState({ conversations, unknownSenders });
  const chatMessages = useAtomValue(
    chatMessagesAtom(route.kind === "chat" ? (route.id ?? null) : null),
  );
  return { ...inbox, chatMessages };
};

type MessagesDomain = ReturnType<typeof useMessagesDomain>;

const domainParams = (
  store: LinkyStore,
): Parameters<typeof useMessagesDomain>[0] => ({
  conversations: makeConversationsRepository(store),
  route: { kind: "contacts" },
  unknownSenders: makeUnknownSendersRepository(store),
});

/** A registry whose session store is `store`, with the chat writes already open. */
const storeRegistry = async (store: LinkyStore) => {
  openLinkyStore.mockResolvedValue(store);
  const registry = makeTestAppRegistry();
  await openTestEvolu(registry);
  const chatWrites = await Effect.runPromise(
    AtomRegistry.getResult(registry, chatWritesAtom),
  );
  return { chatWrites, registry };
};

const renderDomain = async (
  store: LinkyStore,
  contacts: ReadonlyArray<{ readonly id: ContactId }> = [],
  route: Route = { kind: "contacts" },
) => {
  const domainRef: { current: MessagesDomain | null } = { current: null };
  const params = { ...domainParams(store), route };
  for (const { id } of contacts)
    await Effect.runPromise(
      makeContactsRepository(store).insert({
        id,
        name: "Contact",
      }),
    );
  const { chatWrites, registry } = await storeRegistry(store);
  const Probe = () => {
    const domain = useMessagesDomain(params);
    React.useEffect(() => {
      domainRef.current = domain;
    }, [domain]);
    return null;
  };
  const view = await renderIntoDocument(
    <RegistryContext.Provider value={registry}>
      <Probe />
    </RegistryContext.Provider>,
  );
  const domain = (): MessagesDomain => {
    if (!domainRef.current) throw new Error("hook did not render");
    return domainRef.current;
  };
  return { chatWrites, domain, registry, view, ...params };
};

const rumorId = RumorId.make("a".repeat(64));

const fromNostr = (contactId: string): NewLocalNostrMessage => ({
  contactId,
  content: "hello",
  createdAtSec: 100,
  direction: "in",
  pubkey: "peer",
  rumorId,
  status: "sent",
  wrapId: rumorId,
});

describe("useMessagesDomain", () => {
  it("shows one message when an older random-id row holds the same rumor", async () => {
    const { store } = makeTestLinkyStore();
    const conversations = makeConversationsRepository(store);
    const contactId = createId<"Contact">();
    const conversationId = directConversationIdFor(contactId);
    const row = {
      conversationId,
      direction: "in",
      content: "hello",
      wrapId: rumorId,
      rumorId,
      createdAtSec: 100,
      status: "sent",
    };
    await Effect.runPromise(
      Effect.andThen(
        conversations.ensureDirect(contactId),
        Effect.andThen(
          conversations.messages.insert({ ...row, id: createId<"Message">() }),
          conversations.messages.insert({
            ...row,
            id: nostrMessageIdFor(rumorId),
          }),
        ),
      ),
    );
    const { domain, view } = await renderDomain(store, [{ id: contactId }]);

    expect(domain().nostrMessagesLocal).toHaveLength(1);
    await act(async () => {
      domain().appendLocalNostrMessage(fromNostr(contactId));
    });
    expect(await Effect.runPromise(conversations.messages.all)).toHaveLength(2);
    await view.unmount();
  });

  it("stores a reaction taken back and sent again within one second", async () => {
    const { store } = makeTestLinkyStore();
    const conversations = makeConversationsRepository(store);
    const contactId = createId<"Contact">();
    const { domain, view } = await renderDomain(store, [{ id: contactId }]);
    await act(async () => {
      domain().appendLocalNostrMessage(fromNostr(contactId));
    });

    for (const digit of ["1", "2"])
      await act(async () => {
        await domain().appendLocalNostrReaction({
          createdAtSec: 100,
          emoji: "👍",
          messageId: rumorId,
          reactorPubkey: "b".repeat(64),
          status: "sent",
          wrapId: digit.repeat(64),
        }).written;
      });

    expect(await Effect.runPromise(conversations.reactions.all)).toHaveLength(
      2,
    );
    await view.unmount();
  });
});
