import { useAtomValue } from "@linky-fit/linkstr-react";
import { createId, makeConversationsRepository } from "@linky-fit/linksync";
import { unreadByContactIdAtom } from "@linky-fit/linky-core/state/contacts/contactsList";
import { bankPaymentOfferMessagesAtom } from "@linky-fit/linky-core/state/messages/bankOffers";
import { chatMessagesAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import {
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { expect, it } from "vitest";
import { render } from "../../test/render";
import { useObserveOpenChat, useOpenChatReadSync } from "./openChat";

it("advances the read cursor when the only incoming row is a visible proxy offer", async () => {
  const id = createId<"Contact">();
  const offer: LocalNostrMessage = {
    contactId: id,
    content: "Accepted by someone else",
    createdAtSec: 100,
    direction: "in",
    id: `bank-payment-offer:${id}:offer-1`,
    localOnly: true,
    pubkey: "peer",
    rumorId: null,
    wrapId: "snapshot",
  };
  const otherOffer = {
    ...offer,
    contactId: createId<"Contact">(),
    id: "another-offer",
    createdAtSec: 90,
  };
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [sessionAtom, signedInSession()],
      [bankPaymentOfferMessagesAtom, [otherOffer, offer]],
    ],
  });
  const conversations = makeConversationsRepository(makeTestLinkyStore().store);
  const Probe = () => {
    const observe = useObserveOpenChat(id);
    useOpenChatReadSync({
      chatMessages: useAtomValue(chatMessagesAtom(id)),
      conversations,
      documentVisible: true,
      hydrated: true,
      route: { kind: "chat", id },
      selectedContact: { id },
      seenReceiptsEnabledAtSec: null,
      sentReceipts: undefined,
    });
    return <button onClick={() => observe([offer.id])} />;
  };
  const container = await render(<Probe />, registry);
  expect(registry.get(unreadByContactIdAtom).get(id)).toBe(offer.createdAtSec);
  expect(await Effect.runPromise(conversations.all)).toHaveLength(0);
  await act(async () => container.querySelector("button")!.click());
  expect(await Effect.runPromise(conversations.all)).toMatchObject([
    { lastSeenAtSec: offer.createdAtSec },
  ]);
});
