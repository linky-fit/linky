import {
  encodeNpub,
  encodeNsec,
  RumorId,
  type Pubkey,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { createIdFromString } from "@linky-fit/linksync";
import { groupId } from "@linky-fit/linky-core/lib/groupConversations";
import { unreadByContactIdAtom } from "@linky-fit/linky-core/state/contacts/contactsList";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { groupMessageRowsAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { newMintPaymentCountAtom } from "@linky-fit/linky-core/state/wallet/untrustedReceipts";
import {
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { act, useEffect } from "react";
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { useLocalReadCursor } from "../chat/localReadCursor";
import { AppRail, AppTabBar } from "./Navigation";

// Without dependencies of their own, the seeded sources keep their values when anything else recomputes.
vi.mock(
  "@linky-fit/linky-core/state/wallet/untrustedReceipts",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/wallet/untrustedReceipts")
      >()),
      newMintPaymentCountAtom: Atom.keepAlive(Atom.make(0)),
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/state/messages/readModel",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/messages/readModel")
      >()),
      groupMessageRowsAtom: Atom.keepAlive(Atom.make([])),
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/state/contacts/contactsList",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/contactsList")
      >()),
      unreadByContactIdAtom: Atom.keepAlive(Atom.make(new Map())),
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/state/contacts/readModel",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/readModel")
      >()),
      contactsAtom: Atom.keepAlive(Atom.make([])),
    };
  },
);

const { pubkey: me, secretKey } = makeIdentity();
const peer = makeIdentity().pubkey;
const contactId = createIdFromString<"Contact">("peer");
const members = groupId([me, peer, makeIdentity().pubkey]);

const registryWith = ({
  payments = 0,
  directUnread = false,
  groupAuthor,
  npub = encodeNpub(peer),
}: {
  payments?: number;
  directUnread?: boolean;
  groupAuthor?: Pubkey;
  npub?: string | null;
}) =>
  AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [sessionAtom, signedInSession({ nsec: encodeNsec(secretKey) })],
      [linkyStoreAtom, AsyncResult.success(makeTestLinkyStore().store)],
      [newMintPaymentCountAtom, payments],
      [contactsAtom, [{ id: contactId, name: "Peer", npub }]],
      [unreadByContactIdAtom, new Map(directUnread ? [[contactId, 20]] : [])],
      [
        groupMessageRowsAtom,
        groupAuthor
          ? [
              {
                members,
                author: groupAuthor,
                text: "Meet up?",
                subject: "Ride",
                sentAtSec: 20,
                rumorId: RumorId.make("ab".repeat(32)),
                image: null,
                action: null,
                replyTo: null,
                root: null,
              },
            ]
          : [],
      ],
    ],
  });

const CONTACTS = "Contacts · New messages";
const WALLET = "Wallet · Payments from new mints (2)";

const labels = (screen: HTMLElement) =>
  [...screen.querySelectorAll("[aria-label]")]
    .map((element) => element.getAttribute("aria-label") ?? "")
    .filter((label) => /^(Contacts|Wallet)/.test(label));

const navigations = [
  ["tab bar", <AppTabBar key="tabs" active="settings" />],
  ["rail", <AppRail key="rail" />],
] as const;

it.each(navigations)(
  "names what waits in Contacts and Wallet independently in the %s",
  async (_, navigation) => {
    const shown = async (state: Parameters<typeof registryWith>[0]) =>
      labels(await render(navigation, registryWith(state)));
    expect(await shown({})).toEqual(["Contacts", "Wallet"]);
    expect(await shown({ directUnread: true })).toEqual([CONTACTS, "Wallet"]);
    expect(await shown({ directUnread: true, npub: null })).toEqual([
      CONTACTS,
      "Wallet",
    ]);
    expect(await shown({ payments: 2 })).toEqual(["Contacts", WALLET]);
    expect(await shown({ directUnread: true, payments: 2 })).toEqual([
      CONTACTS,
      WALLET,
    ]);
    expect(await shown({ groupAuthor: peer })).toEqual([CONTACTS, "Wallet"]);
    expect(await shown({ groupAuthor: me })).toEqual(["Contacts", "Wallet"]);
  },
);

it.each(navigations)("calls the %s the menu", async (_, navigation) => {
  const screen = await render(navigation, registryWith({}));
  expect(screen.querySelector("[aria-label=Menu]")).not.toBeNull();
});

it("clears Contacts once the last unread conversation is read and leaves Wallet alone", async () => {
  const observers = new Map<string, (keys: readonly string[]) => void>();
  function Conversation({ id }: { readonly id: string }) {
    const { observe } = useLocalReadCursor(id, "latest", 20);
    useEffect(() => void observers.set(id, observe), [id, observe]);
    return null;
  }
  const read = (id: string) => act(async () => observers.get(id)?.(["latest"]));
  const screen = await render(
    <>
      <AppTabBar active="settings" />
      <Conversation id={contactId} />
      <Conversation id={members} />
    </>,
    registryWith({ directUnread: true, groupAuthor: peer, payments: 2 }),
  );
  expect(labels(screen)).toEqual([CONTACTS, WALLET]);
  await read(contactId);
  expect(labels(screen)).toEqual([CONTACTS, WALLET]);
  await read(members);
  expect(labels(screen)).toEqual(["Contacts", WALLET]);
});
