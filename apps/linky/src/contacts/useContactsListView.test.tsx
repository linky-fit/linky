import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useContactsListView } from "@linky-fit/linky-core/react/contacts/useContactsList";
import { buildStatusFilterValue } from "@linky-fit/linky-core/lib/nostrStatus";
import { activeContactGroupAtom } from "@linky-fit/linky-core/state/contacts/contactsList";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { NO_GROUP_FILTER } from "@linky-fit/linky-core/utils/constants";
import { AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { testPlatformPorts } from "../../test/webAppRegistry";
import { platformAtom } from "@linky-fit/linky-core/state/platform";

const alice = encodeNpub(makeIdentity().pubkey);
vi.mock(
  "@linky-fit/linky-core/react/contacts/useDisplayContacts",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/contacts/useDisplayContacts")
    >()),
    useProxyPaymentCurrenciesOf: () => (npub: string) =>
      npub === alice ? ["EUR"] : [],
  }),
);

function ContactsTab() {
  useContactsListView(true);
  return <>{useAtomValue(activeContactGroupAtom) ?? "all"}</>;
}

const showFilter = async (filter: string) => {
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [
        contactsAtom,
        [
          {
            id: "contact-1",
            name: "Alice",
            npub: alice,
            groupName: "Friends",
            createdAt: "2026-01-01",
          },
        ],
      ],
      [activeContactGroupAtom, filter],
    ],
  });
  const container = await render(<ContactsTab />, registry);
  await act(async () => {});
  return container.textContent;
};

describe("useContactsListView", () => {
  it.each([
    ["a group no contact is in", "Gone", "all"],
    ["a currency no contact offers", buildStatusFilterValue("CZK"), "all"],
    ["a group a contact is in", "Friends", "Friends"],
    [
      "a currency a contact offers",
      buildStatusFilterValue("EUR"),
      buildStatusFilterValue("EUR"),
    ],
    ["the contacts without a group", NO_GROUP_FILTER, NO_GROUP_FILTER],
  ])("clears a filter for %s, and only then", async (_, filter, shown) => {
    expect(await showFilter(filter)).toBe(shown);
  });
});
