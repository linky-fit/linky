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
import {
  localMessagesAtom,
  localMessagesSettledAtom,
  messagesByContactAtom,
} from "./readModel";

/** A registry over a store whose one conversation holds a message per text, oldest first. */
const registryWithMessages = async (texts: ReadonlyArray<string>) => {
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
    Effect.forEach(texts, (content, index) =>
      conversations.messages.insert({
        id: createId<"Message">(),
        conversationId: conversation.id,
        direction: "in",
        content,
        wrapId: `wrap-${index}`,
        createdAtSec: 1_700_000_100 + index,
      }),
    ),
  );
  return AtomRegistry.make({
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
};

it("settles only once the stored messages are readable", async () => {
  const registry = await registryWithMessages(["hello"]);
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

it("counts a message of a backlog as recent although a hundred newer ones came with it", async () => {
  const registry = await registryWithMessages([
    "a token",
    ...Array.from({ length: 120 }, (_, index) => `newer ${index}`),
  ]);
  registry.mount(messagesByContactAtom);
  await vi.waitFor(() =>
    expect(
      registry.get(messagesByContactAtom).recentMessages.at(-1)?.content,
    ).toBe("a token"),
  );
});
