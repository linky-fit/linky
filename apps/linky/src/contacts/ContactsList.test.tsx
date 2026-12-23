import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { pinnedConversationPeers } from "@linky-fit/linksync";
import type { GroupRowEntry } from "./groupRows";
import type { DisplayContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { reencodeCashuToken } from "@linky-fit/linky-core/testing/cashuToken";
import { createId, createIdFromString } from "@linky-fit/linksync";
import { tokenContactPickAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import { en } from "@linky-fit/linky-core/i18n/en";
import { contactsSearchAtom } from "@linky-fit/linky-core/state/contacts/contactsList";
import { formatContactMessageTimestamp } from "@linky-fit/linky-core/utils/formatting";
import { router } from "expo-router";
import { act, useEffect } from "react";
import { useLocalReadCursor } from "../chat/localReadCursor";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { testTokenText } from "../../test/cashuToken";
import { render } from "../../test/render";

const contact = (
  id: string,
  fields: Partial<DisplayContact> = {},
): DisplayContact & { id: string } => ({
  name: id,
  ...fields,
  id: createIdFromString<"Contact">(id),
});

interface ListView {
  sections: {
    conversations: DisplayContact[];
    others: DisplayContact[];
    pinned: DisplayContact[];
  };
  groups: GroupRowEntry[];
  pinnedKeys: Set<string>;
  offers: Set<string>;
  unread: Map<string, number>;
  lastAt: Map<
    string,
    { createdAtSec: number; content?: string; direction?: string }
  >;
  contactsLoaded: boolean;
}

const view = vi.hoisted(
  (): ListView => ({
    sections: { conversations: [], others: [], pinned: [] },
    groups: [],
    pinnedKeys: new Set(),
    offers: new Set(),
    unread: new Map(),
    lastAt: new Map(),
    contactsLoaded: true,
  }),
);

vi.mock("@linky-fit/linky-core/react/messages/useBankPaymentOffers", () => ({
  useActiveBankPaymentOfferContacts: () => () => ({
    contactIds: view.offers,
    nextExpiryAtSec: null,
  }),
}));
vi.mock(
  "@linky-fit/linky-core/state/contacts/contactsList",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/contactsList")
      >()),
      unreadByContactIdAtom: Atom.make(() => view.unread),
    };
  },
);

vi.mock("./groupRows", () => ({
  useGroupRows: () => view.groups,
}));
vi.mock("./GroupConversations", () => ({
  GroupConversationRow: ({ entry }: { entry: GroupRowEntry }) => (
    <div data-testid="list-entry">{entry.title}</div>
  ),
}));
vi.mock(
  "@linky-fit/linky-core/react/contacts/usePinnedConversations",
  async () => {
    const { Atom } = await import("effect/reactivity");
    const { pinnedConversationPeers } = await import("@linky-fit/linksync");
    return {
      pinnedConversationKeysAtom: Atom.make(() => view.pinnedKeys),
      pinnedConversationPeers,
      useSetConversationPinned: () => vi.fn(),
      useConversationPinned: () => false,
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/state/contacts/displayContacts",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/displayContacts")
      >()),
      lastVisibleMessageByContactIdAtom: Atom.make(() => view.lastAt),
    };
  },
);

// The checklist above the list has tests of its own.
vi.mock("../guide/OnboardingChecklist", () => ({
  OnboardingChecklist: () => null,
}));
vi.mock("@linky-fit/linky-core/react/contacts/useContactsList", () => ({
  useContactsListView: () => ({
    contactFilterOptions: [],
    showGroupFilter: false,
    visibleContacts: view.sections,
  }),
}));
vi.mock("@linky-fit/linky-core/react/contacts/useContactEditor", () => ({
  useContactEditorParams: () => ({}),
  useContactEditor: () => ({
    isSavingContact: false,
    addNewContactFromSearchResult: vi.fn(),
  }),
}));
vi.mock("@linky-fit/linky-core/react/contacts/useContactActions", async () => {
  const { useOpenContactDetail } = await vi.importActual<
    typeof import("@linky-fit/linky-core/react/contacts/useContactActions")
  >("@linky-fit/linky-core/react/contacts/useContactActions");
  return {
    useOpenContactCandidate: () => vi.fn(),
    useOpenNewContactPage: () => () => router.push("/contact/new"),
    useOpenContactDetail,
  };
});
vi.mock(
  "@linky-fit/linky-core/state/contacts/readModel",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/readModel")
      >()),
      contactsLoadedAtom: Atom.make(() => view.contactsLoaded),
      contactsAtom: Atom.make(() => [
        ...view.sections.pinned,
        ...view.sections.conversations,
        ...view.sections.others,
      ]),
    };
  },
);

const tokenSends = vi.hoisted(
  (): Array<{ contact: string; tokenId: string }> => [],
);
/** While set, each token send stays in flight until it resolves. */
const tokenSendsHeld = vi.hoisted((): { until: Promise<void> | null } => ({
  until: null,
}));
vi.mock(
  "@linky-fit/linky-core/react/wallet/useWalletTokens",
  async (importOriginal) => {
    const { useAtom } = await import("@linky-fit/linkstr-react");
    const { tokenContactPickAtom } =
      await import("@linky-fit/linky-core/state/wallet/tokenActivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/react/wallet/useWalletTokens")
      >()),
      // As the real hook does: clears the pick, then sends what it was handed.
      useTokenContactSend: () => {
        const [pick, setPick] = useAtom(tokenContactPickAtom);
        return {
          cancelPendingCashuContactSend: async () => {},
          pendingCashuContactSend: null,
          pendingCashuTokenContactPickId: pick,
          sendCashuTokenToContact: async (
            contact: { name?: string | null },
            tokenId: string,
          ) => {
            setPick(null);
            tokenSends.push({ contact: contact.name ?? "", tokenId });
            await tokenSendsHeld.until;
          },
        };
      },
    };
  },
);

import { ContactsList } from "./ContactsList";

const renderList = async (
  setup: (registry: ReturnType<typeof makeTestAppRegistry>) => void = () => {},
) => {
  const registry = makeTestAppRegistry();
  setup(registry);
  return {
    registry,
    container: await render(<ContactsList inPane={false} />, registry),
  };
};

describe("ContactsList", () => {
  beforeEach(() => {
    view.sections = { conversations: [], others: [], pinned: [] };
    view.groups = [];
    view.pinnedKeys = new Set();
    view.offers = new Set();
    view.unread = new Map();
    view.lastAt = new Map();
    view.contactsLoaded = true;
    tokenSends.length = 0;
    tokenSendsHeld.until = null;
  });

  it("sends nothing for a token picked again while its send to another contact is in flight", async () => {
    view.sections = {
      pinned: [],
      conversations: [],
      others: [
        contact("Alice", { npub: "npub1alice" }),
        contact("Bob", { npub: "npub1bob" }),
      ],
    };
    let settle = () => {};
    tokenSendsHeld.until = new Promise((resolve) => {
      settle = resolve;
    });
    const tokenId = createId<"CashuOperation">();
    const { container, registry } = await renderList((registry) =>
      registry.set(tokenContactPickAtom, tokenId),
    );
    const press = (name: string) =>
      act(async () => {
        container.querySelector<HTMLElement>(`[aria-label="${name}"]`)?.click();
      });

    await press("Alice");
    await act(async () => registry.set(tokenContactPickAtom, tokenId));
    await press("Bob");
    expect(tokenSends).toEqual([{ contact: "Alice", tokenId }]);

    await act(async () => settle());
    await act(async () => registry.set(tokenContactPickAtom, tokenId));
    await press("Bob");
    expect(tokenSends).toEqual([
      { contact: "Alice", tokenId },
      { contact: "Bob", tokenId },
    ]);
  });

  it("lists group conversations among the direct ones by their newest message, pinned ones in their own section first", async () => {
    const bob = makeIdentity().pubkey;
    const alice = contact("Alice", { npub: encodeNpub(makeIdentity().pubkey) });
    const bobContact = contact("Bob", { npub: encodeNpub(bob) });
    const carol = contact("Carol", { npub: encodeNpub(makeIdentity().pubkey) });
    view.sections = {
      pinned: [],
      conversations: [alice, bobContact],
      others: [carol],
    };
    view.lastAt = new Map([
      [alice.id, { createdAtSec: 300 }],
      [bobContact.id, { createdAtSec: 100 }],
    ]);
    const group = (title: string, lastAt: number): GroupRowEntry => ({
      id: title,
      peers: [makeIdentity().pubkey, makeIdentity().pubkey],
      title,
      label: title,
      people: [],
      preview: "",
      time: "",
      lastAt,
      unreadAt: 0,
      active: false,
    });
    view.groups = [group("Ride", 200), group("Book club", 50)];
    view.pinnedKeys = new Set([pinnedConversationPeers([bob])]);
    const { container } = await renderList();
    const order = Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-testid^="contact-row-"] [aria-label], [data-testid="list-entry"], [data-testid="contacts-list"] [role="heading"], [data-testid="contacts-list"] span',
      ),
      (element) =>
        element.getAttribute("aria-label") ?? element.textContent ?? "",
    ).filter((label) =>
      [
        "Pinned",
        "Conversations",
        "Alice",
        "Bob",
        "Carol",
        "Ride",
        "Book club",
      ].includes(label),
    );
    expect([...new Set(order)]).toEqual([
      "Pinned",
      "Bob",
      "Conversations",
      "Alice",
      "Ride",
      "Book club",
      "Carol",
    ]);
  });

  it("sorts a locally read unknown sender below an unread group", async () => {
    const peer = makeIdentity().pubkey;
    const id = `unknown:${peer}`;
    view.sections.conversations = [
      { id, isUnknownContact: true, name: "Eve", npub: encodeNpub(peer) },
    ];
    view.unread.set(id, 200);
    view.lastAt.set(id, { createdAtSec: 200 });
    view.groups = [
      {
        id: "Ride",
        title: "Ride",
        label: "Ride",
        peers: [],
        people: [],
        preview: "",
        time: "",
        active: false,
        lastAt: 100,
        unreadAt: 100,
      },
    ];
    function ReadMessage() {
      const { observe } = useLocalReadCursor(id, "message", 200);
      useEffect(() => observe(["message"]), [observe]);
      return null;
    }
    const { registry, container } = await renderList();
    const order = () =>
      container.textContent!.indexOf("Eve") -
      container.textContent!.indexOf("Ride");
    expect(order()).toBeLessThan(0);
    await render(<ReadMessage />, registry);
    expect(order()).toBeGreaterThan(0);
  });

  it.each(["new", "proxy payment"])(
    "moves a pinned %s contact above the sections without duplicating it",
    async (section) => {
      const peer = makeIdentity().pubkey;
      const eve = contact("Eve", { npub: encodeNpub(peer) });
      view.sections.pinned = [eve];
      if (section === "proxy payment") view.offers.add(eve.id);
      view.pinnedKeys.add(pinnedConversationPeers([peer]));
      const { container } = await renderList();
      expect(container.textContent).not.toContain("New contacts");
      expect(container.textContent).not.toContain("Proxy payments");
      expect(
        container.querySelectorAll('[data-testid="contact-row-saved"]'),
      ).toHaveLength(1);
    },
  );

  it("titles the contact just added as new", async () => {
    view.sections = {
      pinned: [contact("Eve", { npub: encodeNpub(makeIdentity().pubkey) })],
      conversations: [],
      others: [contact("Carol", { npub: encodeNpub(makeIdentity().pubkey) })],
    };
    const { container } = await renderList();
    const text = container.textContent ?? "";
    expect(text.indexOf("New contacts")).toBeGreaterThan(-1);
    expect(text.indexOf("New contacts")).toBeLessThan(text.indexOf("Eve"));
    expect(text.indexOf("Eve")).toBeLessThan(text.indexOf("Other contacts"));
  });

  it("tells a screen reader the unread state, the last message in words and its time", async () => {
    const bob = contact("Bob", { npub: encodeNpub(makeIdentity().pubkey) });
    const stranger = encodeNpub(makeIdentity().pubkey);
    const messages: Record<string, string> = {
      Text: "See you at five",
      Long: "a".repeat(50),
      Token: testTokenText,
      "Token in text": `Thanks! ${testTokenText}`,
      "Broken token": `${testTokenText.slice(0, 60)} oops`,
      "Wrapped token": `${testTokenText.slice(0, 60)}\n${testTokenText.slice(60)}`,
      "Payment payload": reencodeCashuToken(testTokenText).payload,
      Mention: `Ask nostr:${bob.npub} about cashu`,
      Stranger: `Ask ${stranger}`,
    };
    const contacts = Object.keys(messages).map((name) => contact(name));
    view.sections.conversations = [...contacts, bob];
    const createdAtSec = new Date(2020, 4, 6).getTime() / 1000;
    for (const { id, name } of contacts)
      view.lastAt.set(id, {
        createdAtSec,
        content: messages[name ?? ""] ?? "",
        direction: "in",
      });
    view.unread.set(contacts[0]?.id ?? "", createdAtSec);
    const { container } = await renderList();
    const time = formatContactMessageTimestamp(createdAtSec);
    expect(
      Array.from(
        container.querySelectorAll('[data-testid="contact-row-saved"] button'),
        (row) => row.getAttribute("aria-label"),
      ).sort(),
    ).toEqual(
      [
        `Text, New messages, See you at five, ${time}`,
        `Long, ${"a".repeat(40)}…, ${time}`,
        `Token, 21 sat, ${time}`,
        `Token in text, Thanks! 21 sat, ${time}`,
        `Broken token, Token oops, ${time}`,
        `Wrapped token, 21 sat, ${time}`,
        `Payment payload, 21 sat, ${time}`,
        `Mention, Ask Bob about cashu, ${time}`,
        `Stranger, Ask Unknown contact, ${time}`,
        "Bob",
      ].sort(),
    );
  });

  it.each(["", "alice", "Jana Nováková"])(
    "shows loading for the search %j until the contacts were read",
    async (search) => {
      view.contactsLoaded = false;
      const { container } = await renderList((registry) =>
        registry.set(contactsSearchAtom, search),
      );
      expect(container.textContent).toContain(en.loading);
      expect(container.textContent).not.toContain(en.noContactsYet);
      expect(container.textContent).not.toContain(en.contactSearchNoResult);
    },
  );

  it.each([
    ["", "noContactsYet"],
    ["  ", "noContactsYet"],
    ["Jana Nováková", "contactSearchNoResult"],
  ] as const)(
    "says for the search %j over an empty list: %s",
    async (search, key) => {
      const { container } = await renderList((registry) =>
        registry.set(contactsSearchAtom, search),
      );
      expect(container.textContent).toContain(en[key]);
    },
  );
});
