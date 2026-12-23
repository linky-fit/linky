import {
  createId,
  makeContactsRepository,
  makeConversationsRepository,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vitest";
import { signedInSession, testPlatformPorts } from "../../testing/appRegistry";
import { makeTestLinkyStore } from "../../testing/linkyStore";
import { platformAtom } from "../platform";
import { sessionAtom } from "../session/session";
import { linkyStoreAtom } from "../session/store";
import { localMessagesAtom, localMessagesSettledAtom } from "./readModel";

it("settles only once the stored messages are readable", async () => {
  const { store } = makeTestLinkyStore();
  const contactId = createId<"Contact">();
  const conversations = makeConversationsRepository(store);
  await Effect.runPromise(
    makeContactsRepository(store).insert({ id: contactId, name: "Alice" }),
  );
  const conversation = await Effect.runPromise(
    conversations.ensureDirect(contactId),
  );
  await Effect.runPromise(
    conversations.messages.insert({
      id: createId<"Message">(),
      conversationId: conversation.id,
      direction: "in",
      content: "hello",
      wrapId: "wrap-1",
      createdAtSec: 1_700_000_100,
    }),
  );
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(platformAtom, testPlatformPorts()),
      Atom.initialValue(
        sessionAtom,
        signedInSession({
          cashuMnemonic:
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
        }),
      ),
      Atom.initialValue(linkyStoreAtom, AsyncResult.success(store)),
    ],
  });
  const storedWhenSettled: number[] = [];
  registry.subscribe(
    localMessagesSettledAtom,
    (settled) => {
      if (settled)
        storedWhenSettled.push(registry.get(localMessagesAtom).length);
    },
    { immediate: true },
  );
  await vi.waitFor(() => expect(storedWhenSettled).toEqual([1]));
});
