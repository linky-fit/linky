import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { createId, makeContactsRepository } from "@linky-fit/linksync";
import { useDedupeContacts } from "@linky-fit/linky-core/react/contacts/useDedupeContacts";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import type { PushToast } from "@linky-fit/linky-core/state/shell/toasts";
import {
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { getContactGroups } from "@linky-fit/linky-core/utils/contactGroups";
import { Effect } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { beforeEach, expect, it, vi } from "vitest";
import { buttonNamed, press } from "../../test/dom";
import { render } from "../../test/render";

const shell = vi.hoisted(() => ({
  pushToast: vi.fn<PushToast>(() => () => {}),
  setStatus: vi.fn(),
}));
vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../../test/shellHooks")).shellHooksMock(shell),
);

beforeEach(() => vi.clearAllMocks());

const storeWith = async (
  rows: ReadonlyArray<{ name: string; npub: string; groups: string[] }>,
) => {
  const { store } = makeTestLinkyStore();
  const contacts = makeContactsRepository(store);
  for (const { groups, ...row } of rows)
    await Effect.runPromise(
      contacts.insert({
        id: createId<"Contact">(),
        ...row,
        groupNamesJson: JSON.stringify(groups),
      }),
    );
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [sessionAtom, signedInSession()],
      [linkyStoreAtom, AsyncResult.success(store)],
    ],
  });
  return { contacts, registry };
};

function Dedupe() {
  const { dedupeContacts } = useDedupeContacts();
  return <button onClick={() => void dedupeContacts()}>Merge</button>;
}

it("merges duplicates but leaves apart the ones whose groups do not fit together", async () => {
  const [long, short] = [makeIdentity(), makeIdentity()].map(({ pubkey }) =>
    encodeNpub(pubkey),
  );
  const { contacts, registry } = await storeWith([
    { name: "Alice", npub: long!, groups: ["a".repeat(600)] },
    { name: "Alice", npub: long!, groups: ["b".repeat(600)] },
    { name: "Bob", npub: short!, groups: ["Work"] },
    { name: "Bob", npub: short!, groups: ["Family"] },
  ]);
  const view = await render(<Dedupe />, registry);

  await press(buttonNamed(view, "Merge"));

  await vi.waitFor(() =>
    expect(shell.pushToast.mock.calls.map(([message]) => message)).toEqual([
      "dedupeContactsResult",
      "dedupeContactsGroupsTooLong",
    ]),
  );
  const groupsOf = async (npub: string) =>
    (await Effect.runPromise(contacts.all))
      .filter((contact) => contact.npub === npub)
      .map((contact) => getContactGroups(contact).sort())
      .sort();
  expect(await groupsOf(long!)).toEqual([["a".repeat(600)], ["b".repeat(600)]]);
  expect(await groupsOf(short!)).toEqual([["Family", "Work"]]);
});
