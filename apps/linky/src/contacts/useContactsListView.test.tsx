import { useContactsListView } from "@linky-fit/linky-core/react/contacts/useContactsList";
import { contactsSearchAtom } from "@linky-fit/linky-core/state/contacts/contactsList";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";

vi.mock(
  "@linky-fit/linky-core/react/contacts/useDisplayContacts",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/contacts/useDisplayContacts")
    >()),
    useDisplayContacts: () => ({
      displayContacts: [
        { id: "1", name: "Petra Dvořák" },
        { id: "2", name: "Ondrej Kral" },
      ],
    }),
  }),
);

function Names() {
  const { conversations, others, pinned } =
    useContactsListView(true).visibleContacts;
  return [...pinned, ...conversations, ...others]
    .map(({ name }) => name)
    .join();
}

it.each([
  ["Dvořák", "Petra Dvořák"],
  ["dvorak petra", "Petra Dvořák"],
  ["Král", "Ondrej Kral"],
  ["Jana Nováková", ""],
])("finds for %s: %s", async (search, names) => {
  const registry = makeTestAppRegistry();
  registry.set(contactsSearchAtom, search);
  const container = await render(<Names />, registry);
  expect(container.textContent).toBe(names);
});
