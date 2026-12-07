// @vitest-environment jsdom
import { encodeNpub } from "@linky-fit/linkstr";
import { createId, type ContactId } from "@linky-fit/linksync";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { AsyncResult, Atom } from "effect/reactivity";
import React, { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { makeTestAppRegistry } from "../../test/webAppRegistry";
import { renderIntoDocument as renderBare } from "../../test/renderIntoDocument";
import { readBlockList } from "@linky-fit/linky-core/lib/blockList";
import { localStorageKv } from "../platform/browserStorage.web";
import type { PushToastOptions } from "@linky-fit/linky-core/state/shell/toasts";

interface TestContact {
  id: ContactId;
  npub?: string;
  archivedAtSec?: number | undefined;
}

const mocks = vi.hoisted(() => {
  const contacts = new Array<TestContact>();
  const setDeleted = (id: ContactId, archivedAtSec: number | undefined) => {
    const index = contacts.findIndex((contact) => contact.id === id);
    const contact = contacts[index];
    if (contact) contacts[index] = { ...contact, archivedAtSec };
  };
  return {
    contacts,
    setDeleted,
    deleteContact: vi.fn(async (id: ContactId) => {
      setDeleted(id, 100);
      return { ok: true as const };
    }),
    restoreContact: vi.fn(async (id: ContactId) => {
      setDeleted(id, undefined);
      return { ok: true as const };
    }),
    pushToast: vi.fn<(message: string, options?: PushToastOptions) => void>(),
    syncMuteList: vi.fn(async () => true),
  };
});

vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../../test/shellHooks")).shellHooksMock({
    pushToast: (message, options) => mocks.pushToast(message, options),
  }),
);
vi.mock("@linky-fit/linky-core/react/contacts/useDisplayContacts", () => ({
  useContacts: () => mocks.contacts,
}));
vi.mock(
  "@linky-fit/linky-core/state/contacts/readModel",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/state/contacts/readModel")
    >()),
    contactsAtom: Atom.make(() => mocks.contacts),
  }),
);
vi.mock("@linky-fit/linky-core/state/contacts/commands", () => ({
  contactsCommandsAtom: Atom.make(
    AsyncResult.success({
      deleteContact: mocks.deleteContact,
      restoreContact: mocks.restoreContact,
    }),
  ),
}));
vi.mock("@linky-fit/linky-core/state/contacts/muteList", () => ({
  syncMuteListAtom: Atom.make(() => mocks.syncMuteList),
}));
vi.mock(
  "@linky-fit/linky-core/state/session/session",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/state/session/session")
    >()),
    currentNsecAtom: Atom.make("nsec1test"),
  }),
);

import { useBlockEditedContact as useBlockEditedContactVia } from "@linky-fit/linky-core/react/contacts/useContactActions";
import type { ContactsNavigate } from "@linky-fit/linky-core/react/contacts/contactsDestination";

/** Where an action leaves the user; `useContactsNavigate`'s own test covers the screens each destination opens. */
const navigateTo = vi.fn<ContactsNavigate>();
const useBlockEditedContact = (id: ContactId | null) =>
  useBlockEditedContactVia(id, navigateTo);

const renderIntoDocument = (element: React.ReactElement) =>
  renderBare(
    <RegistryContext.Provider value={makeTestAppRegistry()}>
      {element}
    </RegistryContext.Provider>,
  );

const peer = makeIdentity();
const withNpub = { id: createId<"Contact">(), npub: encodeNpub(peer.pubkey) };
const lightningOnly = { id: createId<"Contact">() };

const lastToast = () => {
  const [message, options] = mocks.pushToast.mock.calls.at(-1) ?? [];
  return {
    message,
    press: (label: string) =>
      options?.actions?.find((action) => action.label === label)?.onClick(),
  };
};

const renderHooks = async (editedId: ContactId) => {
  const hooks: {
    blockEdited?: ReturnType<typeof useBlockEditedContact>;
  } = {};
  const Probe = () => {
    const blockEdited = useBlockEditedContact(editedId);
    React.useEffect(() => {
      hooks.blockEdited = blockEdited;
    });
    return null;
  };
  const view = await renderIntoDocument(
    <React.Suspense>
      <Probe />
    </React.Suspense>,
  );
  return { hooks, unmount: view.unmount };
};

describe("contact block actions", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.contacts.splice(0, mocks.contacts.length, withNpub, lightningOnly);
    vi.clearAllMocks();
  });

  it("blocks and deletes the edited contact, and its undo restores both", async () => {
    const { hooks, unmount } = await renderHooks(withNpub.id);
    await act(async () => hooks.blockEdited!());

    expect(mocks.deleteContact).toHaveBeenCalledWith(withNpub.id);
    expect(readBlockList(localStorageKv)).toEqual([peer.pubkey]);

    await act(async () => lastToast().press("undo"));
    expect(readBlockList(localStorageKv)).toEqual([]);
    expect(mocks.restoreContact).toHaveBeenCalledWith(withNpub.id);
    await unmount();
  });
});
