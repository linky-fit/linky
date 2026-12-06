// @vitest-environment jsdom
import { encodeNpub, encodeNsec } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useNpubMessageContacts } from "@linky-fit/linky-core/react/contacts/useNpubMessageContacts";
import { useSaveNpubContact } from "@linky-fit/linky-core/react/contacts/useSaveNpubContact";
import { contactsRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { statusAtom } from "@linky-fit/linky-core/state/shell/status";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { act, useLayoutEffect, useMemo } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import {
  makeTestAppRegistry,
  openTestEvolu,
  signedInSession,
} from "../../test/webAppRegistry";

const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: vi.fn(),
}));

const me = makeIdentity();
const alice = encodeNpub(makeIdentity().pubkey);
const bob = encodeNpub(makeIdentity().pubkey);

const mount = async () => {
  openLinkyStore.mockResolvedValue(makeTestLinkyStore().store);
  const registry = makeTestAppRegistry({
    session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
  });
  await openTestEvolu(registry);
  const contacts = await Effect.runPromise(
    AtomRegistry.getResult(registry, contactsRepositoryAtom),
  );
  const hook: {
    current:
      | (ReturnType<typeof useNpubMessageContacts> & {
          save: ReturnType<typeof useSaveNpubContact>;
        })
      | null;
  } = { current: null };
  const Probe = () => {
    const contacts = useNpubMessageContacts();
    const save = useSaveNpubContact();
    const value = useMemo(() => ({ ...contacts, save }), [contacts, save]);
    useLayoutEffect(() => {
      hook.current = value;
    }, [value]);
    return null;
  };
  const view = await renderIntoDocument(
    <RegistryContext.Provider value={registry}>
      <Probe />
    </RegistryContext.Provider>,
  );
  await act(async () => {});
  const current = () => {
    if (hook.current === null) throw new Error("Not mounted");
    return hook.current;
  };
  return { ...view, contacts, registry, current };
};

const rows = async (contacts: Awaited<ReturnType<typeof mount>>["contacts"]) =>
  Effect.runPromise(contacts.all);

describe("useNpubMessageContacts", () => {
  it("saves each new npub once, skips the own one, then offers the saved contacts a group under that message", async () => {
    const view = await mount();
    await act(async () => {
      view
        .current()
        .addNpubMessageContacts(
          [alice, bob, alice, encodeNpub(me.pubkey)],
          "message-1",
        );
    });
    await vi.waitFor(async () =>
      expect((await rows(view.contacts)).map((row) => row.npub).sort()).toEqual(
        [alice, bob].sort(),
      ),
    );
    expect(view.registry.get(statusAtom)).toBe("Contacts saved (2).");
    expect(view.current().contactsGroupAssignment).toMatchObject({
      messageId: "message-1",
      contactCount: 2,
    });
    await view.unmount();
  });

  it("puts the saved contacts into the chosen group, reports it and closes the offer", async () => {
    const view = await mount();
    await act(async () => {
      view.current().addNpubMessageContacts([alice, bob], "message-1");
    });
    await act(async () => {
      view.current().contactsGroupAssignment?.onAssign("  Friends ");
    });
    await vi.waitFor(async () =>
      expect((await rows(view.contacts)).map((row) => row.groupName)).toEqual([
        "Friends",
        "Friends",
      ]),
    );
    expect(view.current().contactsGroupAssignment).toBeNull();
    expect(view.registry.get(statusAtom)).toBe("2 contacts added to Friends.");
    const ids = (await rows(view.contacts)).map((row) => row.id);
    expect(reportAppLog).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "contacts.addToGroup",
        links: { contact: expect.arrayContaining(ids), message: "message-1" },
        payload: expect.objectContaining({
          group: "Friends",
          messageId: "message-1",
        }),
      }),
    );
    await view.unmount();
  });

  it("offers the group only to the contacts it saved, not to one another action saved meanwhile", async () => {
    const view = await mount();
    await act(async () => {
      view.current().save(alice);
      view.current().addNpubMessageContacts([alice, bob], "message-1");
    });
    expect(view.current().contactsGroupAssignment).toMatchObject({
      contactCount: 1,
    });
    expect(view.registry.get(statusAtom)).toBe("Contacts saved (1).");
    await act(async () => {
      view.current().contactsGroupAssignment?.onAssign("Friends");
    });
    await vi.waitFor(async () =>
      expect(
        Object.fromEntries(
          (await rows(view.contacts)).map((row) => [row.npub, row.groupName]),
        ),
      ).toEqual({ [alice]: null, [bob]: "Friends" }),
    );
    await view.unmount();
  });

  it("saves nothing when every npub is already a contact", async () => {
    const view = await mount();
    await act(async () => {
      view.current().addNpubMessageContacts([alice], "message-1");
    });
    await act(async () => {
      view.current().contactsGroupAssignment?.onDismiss();
    });
    await vi.waitFor(async () =>
      expect(await rows(view.contacts)).toHaveLength(1),
    );
    await act(async () => {
      view.current().addNpubMessageContacts([alice], "message-2");
    });
    expect(view.current().contactsGroupAssignment).toBeNull();
    expect(await rows(view.contacts)).toHaveLength(1);
    await view.unmount();
  });
});
