import type { DisplayContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { tokenContactPickAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { createId, createIdFromString } from "@linky-fit/linksync";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";

const contacts: DisplayContact[] = ["Alice", "Bob"].map((name) => ({
  id: createIdFromString<"Contact">(name),
  name,
  npub: `npub1${name.toLowerCase()}`,
}));

vi.mock("@linky-fit/linky-core/react/messages/useBankPaymentOffers", () => ({
  useActiveBankPaymentOfferContacts: () => () => ({
    contactIds: new Set(),
    nextExpiryAtSec: null,
  }),
}));
vi.mock("./groupRows", () => ({ useGroupRows: () => [] }));
vi.mock("../guide/OnboardingChecklist", () => ({
  OnboardingChecklist: () => null,
}));
vi.mock("@linky-fit/linky-core/react/contacts/useContactsList", () => ({
  useContactsListView: () => ({
    contactFilterOptions: [],
    showGroupFilter: false,
    visibleContacts: { conversations: [], others: contacts, pinned: [] },
  }),
}));
vi.mock("@linky-fit/linky-core/react/contacts/useContactEditor", () => ({
  useContactEditorParams: () => ({}),
  useContactEditor: () => ({
    isSavingContact: false,
    addNewContactFromSearchResult: vi.fn(),
  }),
}));
vi.mock(
  "@linky-fit/linky-core/state/contacts/readModel",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/readModel")
      >()),
      contactsLoadedAtom: Atom.make(true),
      contactsAtom: Atom.make(() => contacts),
    };
  },
);

/** Every token send, in flight until `until` resolves. */
const tokenSends = vi.hoisted(
  (): {
    made: Array<{ contact: string; tokenId: string }>;
    until: Promise<void> | null;
  } => ({ made: [], until: null }),
);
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
            tokenSends.made.push({ contact: contact.name ?? "", tokenId });
            await tokenSends.until;
          },
        };
      },
    };
  },
);

import { ContactsList } from "./ContactsList";

it("sends nothing for a token picked again while its send to another contact is in flight", async () => {
  let settle = () => {};
  tokenSends.until = new Promise((resolve) => {
    settle = resolve;
  });
  const tokenId = createId<"CashuOperation">();
  const registry = makeTestAppRegistry();
  registry.set(tokenContactPickAtom, tokenId);
  const container = await render(<ContactsList inPane={false} />, registry);
  const press = (name: string) =>
    act(async () => {
      container.querySelector<HTMLElement>(`[aria-label="${name}"]`)?.click();
    });

  await press("Alice");
  await act(async () => registry.set(tokenContactPickAtom, tokenId));
  await press("Bob");
  expect(tokenSends.made).toEqual([{ contact: "Alice", tokenId }]);

  await act(async () => settle());
  await act(async () => registry.set(tokenContactPickAtom, tokenId));
  await press("Bob");
  expect(tokenSends.made).toEqual([
    { contact: "Alice", tokenId },
    { contact: "Bob", tokenId },
  ]);
});
