// @vitest-environment jsdom
import { createId, type ContactId } from "@linky-fit/linksync";
import { Effect, Exit } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry,
  openTestEvolu,
} from "../../../testUtils/appRegistry";
import { signedInSession } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import type { NewLocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import {
  appOwnerIdAtom,
  conversationsRepositoryAtom,
  SessionSignedOut,
} from "@linky-fit/linky-core/state/session/store";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";

const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));

const result = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Parameters<typeof AtomRegistry.getResult<A, E>>[1],
) => Effect.runPromise(AtomRegistry.getResult(registry, atom));

const boot = async () => {
  openLinkyStore.mockResolvedValue(makeTestLinkyStore().store);
  const registry = makeTestAppRegistry({ session: signedInSession() });
  await openTestEvolu(registry);
  return {
    appOwnerId: await result(registry, appOwnerIdAtom),
    conversations: await result(registry, conversationsRepositoryAtom),
    registry,
    writes: await result(registry, chatWritesAtom),
  };
};

const outgoing = (contactId: ContactId): NewLocalNostrMessage => ({
  contactId,
  content: "hello",
  createdAtSec: 100,
  direction: "out",
  pubkey: "",
  rumorId: null,
  status: "pending",
  wrapId: "pending:hello",
});

describe("chatWritesAtom", () => {
  it("fails while signed out", async () => {
    const registry = makeTestAppRegistry({ session: { _tag: "SignedOut" } });
    expect(
      await Effect.runPromiseExit(
        AtomRegistry.getResult(registry, chatWritesAtom),
      ),
    ).toEqual(Exit.fail(new SessionSignedOut()));
  });

  it("stores a message appended twice before the store is read back once, and tells listeners", async () => {
    const { conversations, writes } = await boot();
    const contactId = createId<"Contact">();
    const appendedTo = vi.fn();
    const stopListening = writes.onMessageAppended(appendedTo);

    const first = writes.appendLocalNostrMessage(outgoing(contactId));
    const again = writes.appendLocalNostrMessage(outgoing(contactId));
    await first.written;
    stopListening();

    expect(again.id).toBe(first.id);
    expect(await Effect.runPromise(conversations.messages.all)).toHaveLength(1);
    expect(appendedTo.mock.calls).toEqual([[contactId]]);
  });

  it("applies an update issued right after the insert", async () => {
    const { conversations, writes } = await boot();
    const appended = writes.appendLocalNostrMessage(
      outgoing(createId<"Contact">()),
    );

    const updated = await writes.updateLocalNostrMessage(appended.id, {
      status: "sent",
    });

    expect(updated).toEqual({ ok: true });
    const [row] = await Effect.runPromise(conversations.messages.all);
    expect(row?.status).toBe("sent");
  });
});
