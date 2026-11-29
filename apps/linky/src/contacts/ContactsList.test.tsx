import type { ContactSearchCandidate } from "@linky-fit/linky-core/react/contacts/useContactCandidates";
import type { DisplayContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import {
  activeContactGroupAtom,
  contactsFilterOpenAtom,
  contactsSearchAtom,
} from "@linky-fit/linky-core/state/contacts/contactsList";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { createIdFromString } from "@linky-fit/linksync";
import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  options: Array<{ count: number; label: string; value: string }>;
  showGroupFilter: boolean;
  sections: {
    conversations: DisplayContact[];
    others: DisplayContact[];
    pinned: DisplayContact[];
  };
  peer: { candidate: ContactSearchCandidate | null; searching: boolean };
}

const view = vi.hoisted(
  (): ListView => ({
    options: [],
    showGroupFilter: false,
    sections: { conversations: [], others: [], pinned: [] },
    peer: { candidate: null, searching: false },
  }),
);

vi.mock("@linky-fit/linky-core/react/contacts/useContactsList", () => ({
  useContactsListView: () => ({
    contactFilterOptions: view.options,
    showGroupFilter: view.showGroupFilter,
    visibleContacts: view.sections,
  }),
}));
vi.mock(
  "@linky-fit/linky-core/react/contacts/useContactsSearchPeer",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/contacts/useContactsSearchPeer")
    >()),
    useContactsSearchPeer: () => view.peer,
  }),
);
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
      contactsAtom: Atom.make(() => [
        ...view.sections.pinned,
        ...view.sections.conversations,
        ...view.sections.others,
      ]),
    };
  },
);

import { ContactsList } from "./ContactsList";

const renderList = async (
  setup: (registry: ReturnType<typeof makeTestAppRegistry>) => void = () => {},
  inPane = false,
) => {
  const registry = makeTestAppRegistry();
  setup(registry);
  return {
    registry,
    container: await render(<ContactsList inPane={inPane} />, registry),
  };
};

const searchField = (container: HTMLElement) =>
  container.querySelector('[data-testid="contacts-search"]');

describe("ContactsList", () => {
  beforeEach(() => {
    view.options = [];
    view.showGroupFilter = false;
    view.sections = { conversations: [], others: [], pinned: [] };
    view.peer = { candidate: null, searching: false };
    vi.mocked(router.push).mockClear();
  });

  it("says there are no contacts yet, with the add action", async () => {
    const { container } = await renderList();
    expect(container.textContent).toContain("No contacts yet.");
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="contact-add-button"]')
        ?.click();
    });
    expect(router.push).toHaveBeenCalledWith("/contact/new");
  });

  it("shows the profile a search found in place of the empty list", async () => {
    view.peer = {
      candidate: {
        isExactMatch: true,
        lnAddress: "",
        name: "Alice",
        nip05: "",
        nip05Verified: false,
        npub: "npub1alice",
        pictureUrl: null,
        query: "npub1alice",
        usesLinky: true,
      },
      searching: false,
    };
    const { container } = await renderList((registry) =>
      registry.set(contactsSearchAtom, "alice@linky.fit"),
    );
    expect(
      container.querySelector('[data-testid="contacts-search-peer"]')
        ?.textContent,
    ).toContain("Alice");
    expect(container.textContent).not.toContain("No contacts yet.");
  });

  it("puts the just added contact first, then conversations and the other contacts under their headings", async () => {
    view.sections = {
      pinned: [contact("Pinned")],
      conversations: [contact("Talking")],
      others: [contact("Quiet")],
    };
    const { container } = await renderList();
    const text = container.textContent ?? "";
    expect(text.indexOf("Pinned")).toBeLessThan(text.indexOf("Conversations"));
    expect(text.indexOf("Conversations")).toBeLessThan(text.indexOf("Talking"));
    expect(text.indexOf("Talking")).toBeLessThan(
      text.indexOf("Other contacts"),
    );
    expect(text.indexOf("Other contacts")).toBeLessThan(text.indexOf("Quiet"));
  });

  it("renders the search and the group filter only while the filter is open", async () => {
    view.options = [
      { count: 2, label: "Friends", value: "Friends" },
      { count: 1, label: "Work", value: "Work" },
    ];
    view.showGroupFilter = true;
    const { container, registry } = await renderList();
    expect(searchField(container)).toBeNull();
    expect(container.textContent).not.toContain("Friends");

    await act(async () => registry.set(contactsFilterOpenAtom, true));
    expect(searchField(container)).not.toBeNull();
    expect(container.textContent).toContain("Friends");
    expect(container.textContent).toContain("Work");
  });

  it("hides a group filter with a single option, which filters nothing", async () => {
    view.options = [{ count: 2, label: "Friends", value: "Friends" }];
    view.showGroupFilter = true;
    const { container } = await renderList((registry) =>
      registry.set(contactsFilterOpenAtom, true),
    );
    expect(container.textContent).not.toContain("Friends");
  });

  it("shows the filters a closed filter still applies, each removable", async () => {
    view.options = [{ count: 2, label: "Friends", value: "Friends" }];
    const { container, registry } = await renderList((registry) => {
      registry.set(contactsSearchAtom, " ali ");
      registry.set(activeContactGroupAtom, "Friends");
    });
    expect(container.textContent).toContain("“ali”");
    expect(container.textContent).toContain("Friends");

    await act(async () => {
      container
        .querySelector<HTMLElement>('[aria-label="Clear search"]')
        ?.click();
    });
    expect(registry.get(contactsSearchAtom)).toBe("");
    await act(async () => {
      container
        .querySelector<HTMLElement>('[aria-label="Remove filter Friends"]')
        ?.click();
    });
    expect(registry.get(activeContactGroupAtom)).toBeNull();
  });

  it("focuses the search when the filter opens, not when the list comes back with it open", async () => {
    const { container, registry } = await renderList();
    await act(async () => registry.set(contactsFilterOpenAtom, true));
    expect(document.activeElement).toBe(searchField(container));

    document.body.innerHTML = "";
    const reopened = await renderList((registry) =>
      registry.set(contactsFilterOpenAtom, true),
    );
    expect(searchField(reopened.container)).not.toBeNull();
    expect(document.activeElement).not.toBe(searchField(reopened.container));
  });

  it("keeps the search open in the list pane beside the detail", async () => {
    const { container } = await renderList(() => {}, true);
    expect(searchField(container)).not.toBeNull();
  });

  it("opens a contact with an npub in its conversation and one without on its page", async () => {
    view.sections = {
      pinned: [],
      conversations: [],
      others: [contact("Nostr", { npub: "npub1nostr" }), contact("Plain")],
    };
    const { container } = await renderList();
    const press = (name: string) =>
      act(async () => {
        container.querySelector<HTMLElement>(`[aria-label="${name}"]`)?.click();
      });
    await press("Nostr");
    expect(router.push).toHaveBeenLastCalledWith(
      expect.stringMatching(/^\/chat\/[0-9a-f]{16}$/),
    );
    await press("Plain");
    expect(router.push).toHaveBeenLastCalledWith(
      expect.stringMatching(/^\/contact\/[0-9a-f]{16}$/),
    );
  });
});
