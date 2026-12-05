import {
  encodeNpub,
  Listing,
  ListingAmount,
  ListingCurrency,
  Pubkey,
  SharedListing,
} from "@linky-fit/linkstr";
import {
  createId,
  createIdFromString,
  listingKey,
  OwnerId,
  type ListingRecord,
} from "@linky-fit/linksync";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { renderIntoDocument } from "../testUtils/renderIntoDocument";
import { ListingDetailPage } from "./ListingDetailPage";

const ME = Pubkey.make(
  "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d",
);
const PEER = Pubkey.make(
  "32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245",
);
const STRANGER = makeIdentity().pubkey;
const ownId = createIdFromString<"Listing">("own-listing");
const contactId = createIdFromString<"Contact">("peer-contact");
const messageId = createId<"Message">();

const peerListing = new Listing({
  id: "eggs",
  side: "offer",
  title: "Garden eggs",
  amount: ListingAmount.make("90"),
  currency: ListingCurrency.make("CZK"),
  unit: "per 10",
});

const bike = new Listing({ ...peerListing, id: "bike", title: "Old bike" });

const ownRecord: ListingRecord = {
  id: ownId,
  createdAtSec: 100,
  side: "want",
  title: "Babysitting",
  amount: "200",
  currency: "CZK",
  unit: "per hour",
  priceByAgreement: null,
  description: null,
  image: null,
  audience: null,
  pausedAtSec: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ownerId: OwnerId.orThrow(createId()),
};

const state = vi.hoisted(
  (): {
    blocked: string[];
    contacts: ContactRowLike[];
    hidden: Set<string>;
    pinned: Set<string>;
    ownPaused: boolean;
    snapshot: SharedListing | null;
  } => ({
    blocked: [],
    contacts: [],
    hidden: new Set(),
    pinned: new Set(),
    ownPaused: false,
    snapshot: null,
  }),
);
const {
  attachListingToChat,
  navigateTo,
  setListingHidden,
  setListingPaused,
  setListingPinned,
} = vi.hoisted(() => ({
  attachListingToChat: vi.fn(),
  navigateTo: vi.fn(),
  setListingHidden: vi.fn(),
  setListingPaused: vi.fn(),
  setListingPinned: vi.fn(),
}));

vi.mock("@linky-fit/linkstr-react", () => ({
  useAtomValue: (atom: unknown) =>
    atom === currentPubkeyAtom
      ? ME
      : atom === contactGroupsAtom
        ? { groupCounts: new Map(), groupNames: [], ungroupedCount: 0 }
        : atom === peerListingsAtom
          ? {
              [PEER]: {
                document: {
                  listings: [peerListing],
                  passedOn: [{ author: STRANGER, listing: bike }],
                },
                updatedAt: 1,
              },
            }
          : atom === blockListAtom
            ? state.blocked
            : null,
}));
vi.mock("@linky-fit/linky-core/state/contacts/blockList", () => ({
  blockListAtom: { id: "blockList" },
}));
vi.mock("@linky-fit/linky-core/state/session/session", () => ({
  currentPubkeyAtom: { id: "currentPubkey" },
}));
vi.mock(
  "@linky-fit/linky-core/state/contacts/listings",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/state/contacts/listings")
    >()),
    peerListingsAtom: { id: "peerListings" },
  }),
);
vi.mock("@linky-fit/linky-core/state/contacts/readModel", () => ({
  contactGroupsAtom: { id: "contactGroups" },
}));
vi.mock("@linky-fit/linky-core/react/profile/useStrangerProfile", () => ({
  useStrangerProfile: (_npub: string, enabled: boolean) =>
    enabled ? { name: "Carol Seller", pictureUrl: null } : null,
}));
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { peerListingsAtom } from "@linky-fit/linky-core/state/contacts/listings";
import { contactGroupsAtom } from "@linky-fit/linky-core/state/contacts/readModel";

vi.mock("../app/hooks/shell", async () =>
  (await import("../testUtils/shellHooks")).shellHooksMock(),
);
vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../testUtils/shellHooks")).shellHooksMock(),
);
vi.mock("@linky-fit/linky-core/react/collaboration/useListingMarks", () => ({
  useHiddenListingKeys: () => state.hidden,
  usePinnedListingKeys: () => state.pinned,
  useSetListingHidden: () => setListingHidden,
  useSetListingPaused: () => setListingPaused,
  useSetListingPinned: () => setListingPinned,
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useListingRecords: () => [
    {
      ...ownRecord,
      pausedAtSec: state.ownPaused ? 150 : null,
    },
  ],
}));
vi.mock("@linky-fit/linky-core/react/contacts/useDisplayContacts", () => ({
  useContacts: () => state.contacts,
  useNpubMessageContactInfo: () => (npub: string) => ({
    displayName:
      state.contacts.find((contact) => contact.npub === npub)?.name ??
      "npub1short",
    pictureUrl: null,
  }),
}));
vi.mock("@linky-fit/linky-core/react/profile/useEffectiveProfile", () => ({
  useEffectiveProfile: () => ({
    effectiveProfileName: "Me",
    effectiveProfilePicture: null,
  }),
}));
vi.mock("@linky-fit/linky-core/react/collaboration/useSharedListing", () => ({
  useAttachListingToChat: () => attachListingToChat,
  useSharedListingOfMessage: () => state.snapshot,
}));
vi.mock("../hooks/useRouting", () => ({ navigateTo }));

afterEach(() => {
  vi.clearAllMocks();
  state.blocked = [];
  state.contacts = [];
  state.hidden = new Set();
  state.pinned = new Set();
  state.ownPaused = false;
  state.snapshot = null;
});

const byTestId = (container: HTMLElement, testID: string) =>
  container.querySelector<HTMLElement>(`[data-testid="${testID}"]`);

it("shows the user's own listing as theirs, with edit and nothing to hide", async () => {
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage author={ME} listingId={ownId} messageId={null} />,
  );
  expect(container.textContent).toContain("Babysitting");
  expect(container.textContent).toContain("listingSideWant");
  expect(byTestId(container, "listing-author")?.textContent).toContain(
    "nearbyYou",
  );
  expect(byTestId(container, "listing-edit")).not.toBeNull();
  expect(byTestId(container, "listing-audience")?.textContent).toBe(
    "listingAudienceContacts",
  );
  expect(byTestId(container, "listing-reply")).toBeNull();
  expect(byTestId(container, "listing-hide")).toBeNull();
  expect(byTestId(container, "listing-description")).toBeNull();
  await act(async () => byTestId(container, "listing-edit")?.click());
  expect(navigateTo).toHaveBeenCalledWith({ route: "listingEdit", id: ownId });
  await unmount();
});

it("replies to a contact's listing in their chat", async () => {
  state.contacts = [{ id: contactId, name: "Alice", npub: encodeNpub(PEER) }];
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage author={PEER} listingId="eggs" messageId={null} />,
  );
  expect(byTestId(container, "listing-author")?.textContent).toContain("Alice");
  expect(byTestId(container, "listing-edit")).toBeNull();
  await act(async () => byTestId(container, "listing-author")?.click());
  expect(navigateTo).toHaveBeenCalledWith({ route: "contact", id: contactId });
  await act(async () => byTestId(container, "listing-reply")?.click());
  expect(attachListingToChat).toHaveBeenCalledExactlyOnceWith(
    contactId,
    new SharedListing({ author: PEER, listing: peerListing }),
  );
  await unmount();
});

it("shows who offers a listing from the network and asks the contact it came through", async () => {
  state.contacts = [{ id: contactId, name: "Alice", npub: encodeNpub(PEER) }];
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage author={STRANGER} listingId="bike" messageId={null} />,
  );
  expect(container.textContent).toContain("Old bike");
  expect(byTestId(container, "listing-author")?.textContent).toContain("Carol");
  await act(async () => byTestId(container, "listing-contact-author")?.click());
  expect(attachListingToChat).toHaveBeenLastCalledWith(
    `unknown:${STRANGER}`,
    new SharedListing({ author: STRANGER, listing: bike }),
  );
  expect(byTestId(container, "listing-via-contacts")?.textContent).toContain(
    "Alice",
  );
  await act(async () => byTestId(container, "listing-ask-via")?.click());
  expect(attachListingToChat).toHaveBeenLastCalledWith(
    contactId,
    new SharedListing({ author: STRANGER, listing: bike }),
  );
  await unmount();
});

it("shows the copy a message holds and offers to write to an author who is no contact", async () => {
  const copy = new Listing({
    ...peerListing,
    title: "Eggs as discussed",
    description: "Free range.\nPick up in Brno.",
  });
  state.snapshot = new SharedListing({ author: PEER, listing: copy });
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage author={PEER} listingId="eggs" messageId={messageId} />,
  );
  expect(container.textContent).toContain("Eggs as discussed");
  expect(byTestId(container, "listing-description")?.textContent).toBe(
    "Free range.\nPick up in Brno.",
  );
  expect(byTestId(container, "listing-author")?.textContent).toContain("Carol");
  expect(byTestId(container, "listing-reply")).toBeNull();
  await act(async () => byTestId(container, "listing-contact-author")?.click());
  expect(attachListingToChat).toHaveBeenCalledExactlyOnceWith(
    `unknown:${PEER}`,
    state.snapshot,
  );
  await unmount();
});

it.each([
  ["no contact", []],
  [
    "a saved contact",
    [{ id: contactId, name: "Alice", npub: encodeNpub(PEER) }],
  ],
])(
  "offers no way to write to a blocked author who is %s",
  async (_, contacts) => {
    state.contacts = contacts;
    state.blocked = [PEER];
    state.snapshot = new SharedListing({ author: PEER, listing: peerListing });
    const { container, unmount } = await renderIntoDocument(
      <ListingDetailPage
        author={PEER}
        listingId="eggs"
        messageId={messageId}
      />,
    );
    expect(container.textContent).toContain("Garden eggs");
    expect(byTestId(container, "listing-contact-author")).toBeNull();
    expect(byTestId(container, "listing-reply")).toBeNull();
    expect(byTestId(container, "listing-author")?.textContent).not.toContain(
      "Carol",
    );
    await unmount();
  },
);

it.each([
  ["listing", { author: PEER, listingId: "eggs" }],
  ["passed-on listing", { author: STRANGER, listingId: "bike" }],
])("finds no live %s of a blocked contact", async (_, route) => {
  state.contacts = [{ id: contactId, name: "Alice", npub: encodeNpub(PEER) }];
  state.blocked = [PEER];
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage {...route} messageId={null} />,
  );
  expect(container.textContent).toContain("listingNotFound");
  await unmount();
});

it.each([
  ["another author", { author: ME, listingId: "eggs" }],
  ["another listing", { author: PEER, listingId: "milk" }],
])(
  "shows not found when the message's copy is of %s than the route names",
  async (_, route) => {
    state.snapshot = new SharedListing({ author: PEER, listing: peerListing });
    const { container, unmount } = await renderIntoDocument(
      <ListingDetailPage {...route} messageId={messageId} />,
    );
    expect(container.textContent).toContain("listingNotFound");
    await unmount();
  },
);

it("replies with the very copy the message holds", async () => {
  state.contacts = [{ id: contactId, name: "Alice", npub: encodeNpub(PEER) }];
  state.snapshot = new SharedListing({ author: PEER, listing: peerListing });
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage author={PEER} listingId="eggs" messageId={messageId} />,
  );
  await act(async () => byTestId(container, "listing-reply")?.click());
  expect(attachListingToChat.mock.calls[0]?.[1]).toBe(state.snapshot);
  await unmount();
});

it("hides a contact's listing", async () => {
  state.contacts = [{ id: contactId, name: "Alice", npub: encodeNpub(PEER) }];
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage author={PEER} listingId="eggs" messageId={null} />,
  );
  expect(byTestId(container, "listing-show")).toBeNull();
  await act(async () => byTestId(container, "listing-hide")?.click());
  expect(setListingHidden).toHaveBeenCalledExactlyOnceWith(PEER, "eggs", true);
  await unmount();
});

it("pauses the user's own listing and resumes it", async () => {
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage author={ME} listingId={ownId} messageId={null} />,
  );
  expect(byTestId(container, "listing-paused")).toBeNull();
  await act(async () => byTestId(container, "listing-pause")?.click());
  expect(setListingPaused).toHaveBeenCalledExactlyOnceWith(ownId, true);
  await unmount();

  state.ownPaused = true;
  const paused = await renderIntoDocument(
    <ListingDetailPage author={ME} listingId={ownId} messageId={null} />,
  );
  expect(byTestId(paused.container, "listing-paused")?.textContent).toBe(
    "listingPausedHint",
  );
  await act(async () => byTestId(paused.container, "listing-resume")?.click());
  expect(setListingPaused).toHaveBeenLastCalledWith(ownId, false);
  await paused.unmount();
});

it("pins a contact's listing to the top and unpins it", async () => {
  state.contacts = [{ id: contactId, name: "Alice", npub: encodeNpub(PEER) }];
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage author={PEER} listingId="eggs" messageId={null} />,
  );
  await act(async () => byTestId(container, "listing-pin")?.click());
  expect(setListingPinned).toHaveBeenCalledExactlyOnceWith(PEER, "eggs", true);
  await unmount();

  state.pinned = new Set([listingKey(PEER, "eggs")]);
  const pinned = await renderIntoDocument(
    <ListingDetailPage author={PEER} listingId="eggs" messageId={null} />,
  );
  await act(async () => byTestId(pinned.container, "listing-unpin")?.click());
  expect(setListingPinned).toHaveBeenLastCalledWith(PEER, "eggs", false);
  await pinned.unmount();
});

it("shows a hidden listing from someone who is no contact again", async () => {
  state.contacts = [{ id: contactId, name: "Alice", npub: encodeNpub(PEER) }];
  state.hidden = new Set([listingKey(STRANGER, "bike")]);
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage author={STRANGER} listingId="bike" messageId={null} />,
  );
  expect(byTestId(container, "listing-hide")).toBeNull();
  expect(byTestId(container, "listing-pin")).toBeNull();
  await act(async () => byTestId(container, "listing-show")?.click());
  expect(setListingHidden).toHaveBeenCalledExactlyOnceWith(
    STRANGER,
    "bike",
    false,
  );
  await unmount();
});

it("shows nothing live when the message holds no copy", async () => {
  const { container, unmount } = await renderIntoDocument(
    <ListingDetailPage author={PEER} listingId="eggs" messageId={messageId} />,
  );
  expect(container.textContent).toContain("listingNotFound");
  expect(container.textContent).not.toContain("Garden eggs");
  await unmount();
});
