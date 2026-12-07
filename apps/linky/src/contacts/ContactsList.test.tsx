import type { DisplayContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { createId, createIdFromString } from "@linky-fit/linksync";
import { tokenContactPickAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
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
  sections: {
    conversations: DisplayContact[];
    others: DisplayContact[];
    pinned: DisplayContact[];
  };
}

const view = vi.hoisted(
  (): ListView => ({
    sections: { conversations: [], others: [], pinned: [] },
  }),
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
});
