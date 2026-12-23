import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  createId,
  makeContactsRepository,
  ShardDbError,
} from "@linky-fit/linksync";
import {
  useBlockEditedContact,
  useDeleteContact,
} from "@linky-fit/linky-core/react/contacts/useContactActions";
import { useDedupeContacts } from "@linky-fit/linky-core/react/contacts/useDedupeContacts";
import { useSaveNpubContact } from "@linky-fit/linky-core/react/contacts/useSaveNpubContact";
import {
  contactsCommandsAtom,
  type ContactsCommands,
} from "@linky-fit/linky-core/state/contacts/commands";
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
  commands?: ContactsCommands,
) => {
  const { store } = makeTestLinkyStore();
  const contacts = makeContactsRepository(store);
  const ids = rows.map(() => createId<"Contact">());
  for (const [index, { groups, ...row }] of rows.entries())
    await Effect.runPromise(
      contacts.insert({
        id: ids[index]!,
        ...row,
        groupNamesJson: JSON.stringify(groups),
      }),
    );
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [sessionAtom, signedInSession()],
      [linkyStoreAtom, AsyncResult.success(store)],
      ...(commands
        ? [[contactsCommandsAtom, AsyncResult.success(commands)] as const]
        : []),
    ],
  });
  return { contacts, ids, registry, store };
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

it("explains a failed delete, block and undo without the raw error", async () => {
  const failed = { ok: false, error: "invalid archivedAtSec" } as const;
  const deleteContact = vi.fn<ContactsCommands["deleteContact"]>(
    async () => failed,
  );
  const { ids, registry } = await storeWith(
    [{ name: "Alice", npub: encodeNpub(makeIdentity().pubkey), groups: [] }],
    { deleteContact, restoreContact: async () => failed },
  );
  const [id] = ids;
  const navigate = vi.fn();
  function Actions() {
    const remove = useDeleteContact(navigate);
    const block = useBlockEditedContact(id!, navigate);
    return (
      <>
        <button onClick={() => void remove(id!)}>Delete</button>
        <button onClick={() => block?.()}>Block</button>
      </>
    );
  }
  const view = await render(<Actions />, registry);

  await press(buttonNamed(view, "Delete"));
  expect(shell.setStatus).toHaveBeenLastCalledWith("contactDeleteFailed");
  await press(buttonNamed(view, "Block"));
  expect(shell.setStatus).toHaveBeenLastCalledWith("contactBlockFailed");
  expect(navigate).not.toHaveBeenCalled();

  deleteContact.mockResolvedValue({ ok: true });
  await press(buttonNamed(view, "Delete"));
  shell.pushToast.mock.lastCall?.[1]?.actions?.[0]?.onClick();
  await vi.waitFor(() =>
    expect(shell.setStatus).toHaveBeenLastCalledWith("contactRestoreFailed"),
  );
});

it("does not call a merge done when a duplicate could not be removed", async () => {
  const npub = encodeNpub(makeIdentity().pubkey);
  const { registry, store } = await storeWith([
    { name: "Alice", npub, groups: ["Work"] },
    { name: "Alice", npub, groups: ["Work"] },
  ]);
  vi.spyOn(store, "remove").mockReturnValue(
    Effect.fail(new ShardDbError({ table: "contact", message: "disk full" })),
  );
  const view = await render(<Dedupe />, registry);

  await press(buttonNamed(view, "Merge"));

  await vi.waitFor(() =>
    expect(shell.pushToast.mock.calls).toEqual([["dedupeContactsFailed"]]),
  );
});

it("says so when saving a deleted contact again could not bring it back", async () => {
  const npub = encodeNpub(makeIdentity().pubkey);
  const { contacts, ids, registry } = await storeWith(
    [{ name: "Alice", npub, groups: [] }],
    {
      deleteContact: async () => ({ ok: true }),
      restoreContact: async () => ({ ok: false, error: "disk full" }),
    },
  );
  await Effect.runPromise(contacts.archive(ids[0]!, 1));
  function Save() {
    const save = useSaveNpubContact();
    return <button onClick={() => save(npub)}>Save</button>;
  }
  const view = await render(<Save />, registry);

  await press(buttonNamed(view, "Save"));

  await vi.waitFor(() =>
    expect(shell.setStatus).toHaveBeenCalledExactlyOnceWith(
      "contactSaveFailed",
    ),
  );
});
