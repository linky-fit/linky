import { en } from "@linky-fit/linky-core/i18n/en";
import { beforeEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { ListingsScreen } from "./ListingsScreen";

const read = vi.hoisted(() => ({ own: true, peers: true, contacts: true }));

vi.mock("@linky-fit/linky-core/react/collaboration/useCollaboration", () => ({
  usePeerListings: () => ({ pinned: [], offered: [], wanted: [], hidden: [] }),
}));
vi.mock(
  "@linky-fit/linky-core/state/contacts/listingRows",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/listingRows")
      >()),
      listingRecordsAtom: Atom.make(() => (read.own ? [] : null)),
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/state/contacts/listings",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/listings")
      >()),
      peerListingsStoredReadAtom: Atom.make(() => read.peers),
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
      contactsLoadedAtom: Atom.make(() => read.contacts),
    };
  },
);

beforeEach(() => {
  Object.assign(read, { own: true, peers: true, contacts: true });
});

it("says there are no listings once everything was read", async () => {
  const screen = await render(<ListingsScreen />);
  expect(screen.textContent).toContain(en.listingsEmpty);
});

it.each(["own", "peers", "contacts"] as const)(
  "shows loading until the %s read answers",
  async (source) => {
    read[source] = false;
    const screen = await render(<ListingsScreen />);
    expect(screen.textContent).toContain(en.loading);
    expect(screen.textContent).not.toContain(en.listingsEmpty);
  },
);
