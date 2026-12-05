import {
  encodeNpub,
  encodeNsec,
  Listing,
  ListingAmount,
  ListingCurrency,
  SharedListing,
  sharedListingMessageText,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr-react/testing";
import { translations } from "@linky-fit/linky-core/i18n/index";
import { blockPubkey } from "@linky-fit/linky-core/lib/blockList";
import { peerListingsAtom } from "@linky-fit/linky-core/state/contacts/listings";
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import { attachedListingsAtom } from "@linky-fit/linky-core/state/messages/chat";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import type {
  ContactRowLike,
  LocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";
import {
  createId,
  createIdFromString,
  listingKey,
  OwnerId,
  type ListingRecord,
} from "@linky-fit/linksync";
import { router } from "expo-router";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId, pathOf, type ListingRef } from "../navigation/routes";

const t = (key: keyof typeof translations.en) => translations.en[key];

const me = makeIdentity();
const PEER = makeIdentity().pubkey;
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

const ownRecord = (pausedAtSec: number | null): ListingRecord => ({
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
  pausedAtSec,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ownerId: OwnerId.orThrow(createId()),
});

const fake = vi.hoisted(
  (): {
    contacts: ContactRowLike[];
    hidden: Set<string>;
    pinned: Set<string>;
    setHidden: ReturnType<typeof vi.fn>;
    setPinned: ReturnType<typeof vi.fn>;
    setPaused: ReturnType<typeof vi.fn>;
  } => ({
    contacts: [],
    hidden: new Set(),
    pinned: new Set(),
    setHidden: vi.fn(async () => ({ ok: true })),
    setPinned: vi.fn(async () => ({ ok: true })),
    setPaused: vi.fn(async () => ({ ok: true })),
  }),
);

vi.mock("@linky-fit/linky-core/react/collaboration/useListingMarks", () => ({
  useHiddenListingKeys: () => fake.hidden,
  usePinnedListingKeys: () => fake.pinned,
  useSetListingHidden: () => fake.setHidden,
  useSetListingPaused: () => fake.setPaused,
  useSetListingPinned: () => fake.setPinned,
}));
const stored = vi.hoisted(
  (): {
    records: ListingRecord[] | null;
    messages: LocalNostrMessage[];
  } => ({ records: null, messages: [] }),
);

vi.mock("@linky-fit/linky-core/state/contacts/listingRows", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    listingRecordsAtom: Atom.readable(() => stored.records),
    peerListingsStoredReadAtom: Atom.make(true),
  };
});
vi.mock(
  "@linky-fit/linky-core/state/messages/readModel",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/messages/readModel")
      >()),
      localMessagesAtom: Atom.readable(() => stored.messages),
      messageRowsAtom: Atom.make<ReadonlyArray<never> | null>([]),
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/react/contacts/useDisplayContacts",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/contacts/useDisplayContacts")
    >()),
    useContacts: () => fake.contacts,
    useNpubMessageContactInfo: () => (npub: string) => ({
      displayName:
        fake.contacts.find((contact) => contact.npub === npub)?.name ??
        "npub1short",
      isSaved: fake.contacts.some((contact) => contact.npub === npub),
      npub,
      pictureUrl: null,
    }),
  }),
);
vi.mock("@linky-fit/linky-core/react/profile/useStrangerProfile", () => ({
  useStrangerProfile: (_npub: string, enabled: boolean) =>
    enabled ? { name: "Carol Seller", pictureUrl: null } : null,
}));
vi.mock("@linky-fit/linky-core/react/profile/useEffectiveProfile", () => ({
  useEffectiveProfile: () => ({
    effectiveProfileName: "Me",
    effectiveProfilePicture: null,
  }),
}));

const { ListingScreen, SharedListingScreen } = await import("./ListingScreen");

afterEach(() => {
  vi.clearAllMocks();
  fake.contacts = [];
  fake.hidden = new Set();
  fake.pinned = new Set();
});

const ALICE: ContactRowLike = {
  id: contactId,
  name: "Alice",
  npub: encodeNpub(PEER),
};

/** A signed-in registry over Alice's document, which passes on a stranger's bike, and the user's own listing. */
const registryWith = ({
  blocked = [],
  pausedAtSec = null,
  messages = [],
}: {
  readonly blocked?: ReadonlyArray<typeof PEER>;
  readonly pausedAtSec?: number | null;
  readonly messages?: ReadonlyArray<LocalNostrMessage>;
} = {}) => {
  const { ports } = memoryKvPorts();
  for (const pubkey of blocked) blockPubkey(ports.kv, pubkey);
  const registry = makeTestAppRegistry({
    ports,
    session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
  });
  stored.records = [ownRecord(pausedAtSec)];
  registry.set(peerListingsAtom, {
    [PEER]: {
      document: {
        cash: null,
        listings: [peerListing],
        passedOn: [new SharedListing({ author: STRANGER, listing: bike })],
      },
      updatedAt: 1,
    },
  });
  stored.messages = [...messages];
  return registry;
};

const openListing = async (
  ref: ListingRef,
  options: Parameters<typeof registryWith>[0] = {},
) => {
  const registry = registryWith(options);
  testRoute.params = {
    id: paramId("listing", "id", ref, registry.get(deviceSaltAtom)),
  };
  await render(<ListingScreen />, registry);
  return registry;
};

const messageWith = (shared: SharedListing): LocalNostrMessage => ({
  id: messageId,
  direction: "in",
  contactId: "c",
  content: sharedListingMessageText(shared, "Still there?"),
  createdAtSec: 10,
  pubkey: shared.author,
  rumorId: "r",
  wrapId: "w",
});

const openCopy = async (
  ref: ListingRef,
  shared: SharedListing | null,
  options: Parameters<typeof registryWith>[0] = {},
) => {
  const registry = registryWith({
    ...options,
    messages: shared ? [messageWith(shared)] : [],
  });
  const salt = registry.get(deviceSaltAtom);
  testRoute.params = {
    id: paramId("sharedListing", "id", ref, salt),
    messageId: paramId("sharedListing", "messageId", messageId, salt),
  };
  await render(<SharedListingScreen />, registry);
  return registry;
};

const body = () => document.body;

describe("a listing's screen", () => {
  it("shows the user's own listing as theirs, with edit and nothing to hide", async () => {
    const registry = await openListing({ author: me.pubkey, listingId: ownId });
    expect(body().textContent).toContain("Babysitting");
    expect(body().textContent).toContain(t("listingSideWant"));
    expect(byTestId(body(), "listing-author")?.textContent).toContain(
      t("nearbyYou"),
    );
    expect(byTestId(body(), "listing-audience")?.textContent).toBe(
      t("listingAudienceContacts"),
    );
    expect(byTestId(body(), "listing-reply")).toBeNull();
    expect(byTestId(body(), "listing-hide")).toBeNull();
    await press(byTestId(body(), "listing-edit"));
    expect(router.push).toHaveBeenCalledWith(
      pathOf({ kind: "listingEdit", id: ownId }, registry.get(deviceSaltAtom)),
    );
  });

  it("replies to a contact's listing in their chat, with the listing attached to its composer", async () => {
    fake.contacts = [ALICE];
    const registry = await openListing({ author: PEER, listingId: "eggs" });
    const salt = registry.get(deviceSaltAtom);
    expect(byTestId(body(), "listing-author")?.textContent).toContain("Alice");
    expect(byTestId(body(), "listing-edit")).toBeNull();
    await press(byTestId(body(), "listing-author"));
    expect(router.push).toHaveBeenLastCalledWith(
      pathOf({ kind: "contact", id: contactId }, salt),
    );
    await press(byTestId(body(), "listing-reply"));
    expect(router.push).toHaveBeenLastCalledWith(
      pathOf({ kind: "chat", id: contactId }, salt),
    );
    expect(registry.get(attachedListingsAtom)[contactId]).toEqual(
      new SharedListing({ author: PEER, listing: peerListing }),
    );
  });

  it("shows who offers a listing from the network and asks the contact it came through", async () => {
    fake.contacts = [ALICE];
    const registry = await openListing({ author: STRANGER, listingId: "bike" });
    const salt = registry.get(deviceSaltAtom);
    expect(body().textContent).toContain("Old bike");
    expect(byTestId(body(), "listing-author")?.textContent).toContain("Carol");
    await press(byTestId(body(), "listing-contact-author"));
    expect(router.push).toHaveBeenLastCalledWith(
      pathOf({ kind: "chat", id: `unknown:${STRANGER}` }, salt),
    );
    // The chat screen knows the stranger as a peer the user opened, under their profile name.
    expect(registry.get(unknownNamesAtom)[encodeNpub(STRANGER)]).toBe(
      "Carol Seller",
    );
    expect(byTestId(body(), "listing-via-contacts")?.textContent).toContain(
      "Alice",
    );
    await press(byTestId(body(), "listing-ask-via"));
    expect(router.push).toHaveBeenLastCalledWith(
      pathOf({ kind: "chat", id: contactId }, salt),
    );
  });

  it.each([
    ["listing", { author: PEER, listingId: "eggs" }],
    ["passed-on listing", { author: STRANGER, listingId: "bike" }],
  ])("finds no live %s of a blocked contact", async (_, ref) => {
    fake.contacts = [ALICE];
    await openListing(ref, { blocked: [PEER] });
    expect(body().textContent).toContain(t("listingNotFound"));
  });

  it("hides a contact's listing once for a double tap", async () => {
    fake.contacts = [ALICE];
    await openListing({ author: PEER, listingId: "eggs" });
    expect(byTestId(body(), "listing-show")).toBeNull();
    const hide = byTestId(body(), "listing-hide");
    await act(async () => {
      hide?.click();
      hide?.click();
    });
    expect(fake.setHidden).toHaveBeenCalledExactlyOnceWith(PEER, "eggs", true);
  });

  it("pins a contact's listing to the top and unpins it", async () => {
    fake.contacts = [ALICE];
    await openListing({ author: PEER, listingId: "eggs" });
    await press(byTestId(body(), "listing-pin"));
    expect(fake.setPinned).toHaveBeenCalledExactlyOnceWith(PEER, "eggs", true);
  });

  it("unpins a pinned listing", async () => {
    fake.contacts = [ALICE];
    fake.pinned = new Set([listingKey(PEER, "eggs")]);
    await openListing({ author: PEER, listingId: "eggs" });
    await press(byTestId(body(), "listing-unpin"));
    expect(fake.setPinned).toHaveBeenCalledExactlyOnceWith(PEER, "eggs", false);
  });

  it("shows a hidden listing from someone who is no contact again", async () => {
    fake.contacts = [ALICE];
    fake.hidden = new Set([listingKey(STRANGER, "bike")]);
    await openListing({ author: STRANGER, listingId: "bike" });
    expect(byTestId(body(), "listing-hide")).toBeNull();
    expect(byTestId(body(), "listing-pin")).toBeNull();
    await press(byTestId(body(), "listing-show"));
    expect(fake.setHidden).toHaveBeenCalledExactlyOnceWith(
      STRANGER,
      "bike",
      false,
    );
  });

  it("pauses the user's own listing", async () => {
    await openListing({ author: me.pubkey, listingId: ownId });
    expect(byTestId(body(), "listing-paused")).toBeNull();
    await press(byTestId(body(), "listing-pause"));
    expect(fake.setPaused).toHaveBeenCalledExactlyOnceWith(ownId, true);
  });

  it("resumes a paused listing", async () => {
    await openListing(
      { author: me.pubkey, listingId: ownId },
      { pausedAtSec: 150 },
    );
    expect(byTestId(body(), "listing-paused")?.textContent).toBe(
      t("listingPausedHint"),
    );
    await press(byTestId(body(), "listing-resume"));
    expect(fake.setPaused).toHaveBeenCalledExactlyOnceWith(ownId, false);
  });

  it("waits for the user's listings before it resolves the route", async () => {
    const registry = registryWith();
    stored.records = null;
    testRoute.params = {
      id: paramId(
        "listing",
        "id",
        { author: me.pubkey, listingId: ownId },
        registry.get(deviceSaltAtom),
      ),
    };
    await render(<ListingScreen />, registry);
    expect(body().textContent).not.toContain(t("listingNotFound"));
    expect(body().textContent).toContain(t("loading"));
  });
});

describe("the copy a message holds", () => {
  it("shows the copy as sent and offers to write to an author who is no contact", async () => {
    const copy = new Listing({
      ...peerListing,
      title: "Eggs as discussed",
      description: "Free range.\nPick up in Brno.",
    });
    const shared = new SharedListing({ author: PEER, listing: copy });
    const registry = await openCopy(
      { author: PEER, listingId: "eggs" },
      shared,
    );
    expect(body().textContent).toContain("Eggs as discussed");
    expect(body().textContent).not.toContain("Garden eggs");
    expect(byTestId(body(), "listing-description")?.textContent).toBe(
      "Free range.\nPick up in Brno.",
    );
    expect(byTestId(body(), "listing-author")?.textContent).toContain("Carol");
    expect(byTestId(body(), "listing-reply")).toBeNull();
    await press(byTestId(body(), "listing-contact-author"));
    expect(registry.get(attachedListingsAtom)[`unknown:${PEER}`]).toEqual(
      shared,
    );
  });

  it.each([
    ["no contact", []],
    ["a saved contact", [ALICE]],
  ])(
    "offers no way to write to a blocked author who is %s",
    async (_, contacts) => {
      fake.contacts = contacts;
      await openCopy(
        { author: PEER, listingId: "eggs" },
        new SharedListing({ author: PEER, listing: peerListing }),
        { blocked: [PEER] },
      );
      expect(body().textContent).toContain("Garden eggs");
      expect(byTestId(body(), "listing-contact-author")).toBeNull();
      expect(byTestId(body(), "listing-reply")).toBeNull();
    },
  );

  it.each([
    ["another author", { author: me.pubkey, listingId: "eggs" }],
    ["another listing", { author: PEER, listingId: "milk" }],
  ])(
    "shows not found when the copy is of %s than the route names",
    async (_, ref) => {
      await openCopy(
        ref,
        new SharedListing({ author: PEER, listing: peerListing }),
      );
      expect(body().textContent).toContain(t("listingNotFound"));
    },
  );

  it("shows not found when the message holds no copy", async () => {
    await openCopy({ author: PEER, listingId: "eggs" }, null);
    expect(body().textContent).toContain(t("listingNotFound"));
  });
});
