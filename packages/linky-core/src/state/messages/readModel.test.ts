import {
  createId,
  makeContactsRepository,
  makeConversationsRepository,
  NonEmptyString,
  NonEmptyString100,
  NonEmptyString1000,
  PositiveInt,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vitest";
import { signedInSession, testPlatformPorts } from "../../testing/appRegistry";
import { makeTestLinkyStore } from "../../testing/linkyStore";
import { platformAtom } from "../platform";
import { sessionAtom } from "../session/session";
import { linkyStoreAtom } from "../session/store";
import { walletOperationsAtom } from "../wallet/history";
import {
  contactMessagesAtom,
  isShownInChatAtom,
  localMessagesAtom,
  localMessagesSettledAtom,
} from "./readModel";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 10));

describe("read-model referential stability", () => {
  it("keeps contactMessagesAtom and isShownInChatAtom stable across markSeen and contact renames", async () => {
    const { store } = makeTestLinkyStore();
    const contacts = makeContactsRepository(store);
    const conversations = makeConversationsRepository(store);

    const contactId = createId<"Contact">();
    await Effect.runPromise(contacts.insert({ id: contactId, name: "Alice" }));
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
    const stopMessages = registry.mount(contactMessagesAtom);
    const stopShown = registry.mount(isShownInChatAtom);
    await flush();
    expect(storedWhenSettled).toEqual([1]);

    const beforeMessages = registry.get(contactMessagesAtom);
    const beforeShown = registry.get(isShownInChatAtom);
    expect(beforeMessages).toHaveLength(1);

    await Effect.runPromise(
      conversations.markSeen(conversation.id, 1_700_000_200),
    );
    await flush();
    expect(registry.get(contactMessagesAtom)).toBe(beforeMessages);

    await Effect.runPromise(
      contacts.update(contactId, { name: "Alice Renamed" }),
    );
    await flush();
    expect(registry.get(contactMessagesAtom)).toBe(beforeMessages);
    expect(registry.get(isShownInChatAtom)).toBe(beforeShown);

    stopMessages();
    stopShown();
  });

  it("keeps walletOperationsAtom reference stable when only proofs change", async () => {
    const { store } = makeTestLinkyStore();
    await Effect.runPromise(
      store.insert("cashu", "cashuOperation", {
        id: createId<"CashuOperation">(),
        kind: NonEmptyString100.orThrow("send"),
        status: NonEmptyString100.orThrow("issued"),
        mint: NonEmptyString1000.orThrow("https://mint.example"),
        unit: NonEmptyString100.orThrow("sat"),
        amount: PositiveInt.orThrow(8),
        createdAtSec: PositiveInt.orThrow(1_700_000_100),
        tokenText: NonEmptyString.orThrow("cashuBtest"),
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
    const stopOps = registry.mount(walletOperationsAtom);
    await vi.waitFor(() =>
      expect(registry.get(walletOperationsAtom)).toHaveLength(1),
    );

    const beforeOps = registry.get(walletOperationsAtom);
    await Effect.runPromise(
      store.insert("cashu", "cashuProof", {
        id: createId<"CashuProof">(),
        mint: NonEmptyString1000.orThrow("https://mint.example"),
        unit: NonEmptyString100.orThrow("sat"),
        keysetId: NonEmptyString100.orThrow("00ad268c4d1f5826"),
        amount: PositiveInt.orThrow(8),
        secret: NonEmptyString1000.orThrow("secret-proof-1"),
        c: NonEmptyString1000.orThrow("02" + "1".repeat(64)),
        state: NonEmptyString100.orThrow("ready"),
      }),
    );
    await flush();

    expect(registry.get(walletOperationsAtom)).toBe(beforeOps);
    stopOps();
  });
});
