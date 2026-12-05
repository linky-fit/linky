// @vitest-environment jsdom
import { createId } from "@linky-fit/linksync";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry,
  openTestEvolu,
} from "../../../testUtils/appRegistry";
import { signedInSession } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { serializeContactGroups } from "@linky-fit/linky-core/utils/contactGroups";
import {
  contactsRepositoryAtom,
  conversationsRepositoryAtom,
} from "@linky-fit/linky-core/state/session/store";
import {
  contactGroupsAtom,
  contactsAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";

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

describe("contacts read model", () => {
  it("follows contact writes with their read cursor, and counts the groups of unarchived contacts", async () => {
    openLinkyStore.mockResolvedValue(makeTestLinkyStore().store);
    const registry = makeTestAppRegistry({ session: signedInSession() });
    await openTestEvolu(registry);
    const contacts = await result(registry, contactsRepositoryAtom);
    const conversations = await result(registry, conversationsRepositoryAtom);
    const unsubscribe = registry.subscribe(contactGroupsAtom, () => {});
    const alice = createId<"Contact">();
    const bob = createId<"Contact">();
    const team = serializeContactGroups(["Team"]);

    await Effect.runPromise(
      contacts.insert({ id: alice, name: "Alice", groupNamesJson: team }),
    );
    await Effect.runPromise(
      contacts.insert({
        id: bob,
        name: "Bob",
        groupNamesJson: team,
        archivedAtSec: 10,
      }),
    );
    await Effect.runPromise(
      Effect.flatMap(conversations.ensureDirect(alice), (chat) =>
        conversations.markSeen(chat.id, 42),
      ),
    );

    await vi.waitFor(() =>
      expect(
        registry
          .get(contactsAtom)
          .map(({ id, chatLastSeenAtSec }) => [id, chatLastSeenAtSec]),
      ).toEqual(
        expect.arrayContaining([
          [alice, 42],
          [bob, null],
        ]),
      ),
    );
    expect(registry.get(contactGroupsAtom)).toEqual({
      groupCounts: new Map([["Team", 1]]),
      groupNames: ["Team"],
      ungroupedCount: 0,
    });
    unsubscribe();
  });
});
