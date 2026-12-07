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
  OwnerId,
  type ListingRecord,
} from "@linky-fit/linksync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId, type ListingRef } from "../navigation/routes";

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

const ownRecord = (): ListingRecord => ({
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
});

const fake = vi.hoisted((): { contacts: ContactRowLike[] } => ({
  contacts: [],
}));

const stored = vi.hoisted(
  (): {
    records: ListingRecord[] | null;
    messages: LocalNostrMessage[];
  } => ({ records: null, messages: [] }),
);

vi.mock("@linky-fit/linky-core/react/collaboration/useListingMarks", () => ({
  useHiddenListingKeys: () => new Set(),
  usePinnedListingKeys: () => new Set(),
  useSetListingHidden: () => vi.fn(),
  useSetListingPaused: () => vi.fn(),
  useSetListingPinned: () => vi.fn(),
}));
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
});

const ALICE: ContactRowLike = {
  id: contactId,
  name: "Alice",
  npub: encodeNpub(PEER),
};

/** A signed-in registry over Alice's document, which passes on a stranger's bike, and the user's own listing. */
const registryWith = ({
  blocked = [],
  messages = [],
}: {
  readonly blocked?: ReadonlyArray<typeof PEER>;
  readonly messages?: ReadonlyArray<LocalNostrMessage>;
} = {}) => {
  const { ports } = memoryKvPorts();
  for (const pubkey of blocked) blockPubkey(ports.kv, pubkey);
  const registry = makeTestAppRegistry({
    ports,
    session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
  });
  stored.records = [ownRecord()];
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
  it.each([
    ["listing", { author: PEER, listingId: "eggs" }],
    ["passed-on listing", { author: STRANGER, listingId: "bike" }],
  ])("finds no live %s of a blocked contact", async (_, ref) => {
    fake.contacts = [ALICE];
    await openListing(ref, { blocked: [PEER] });
    expect(body().textContent).toContain(t("listingNotFound"));
  });
});

describe("the copy a message holds", () => {
  it("shows not found when the copy is of another author than the route names", async () => {
    await openCopy(
      { author: me.pubkey, listingId: "eggs" },
      new SharedListing({ author: PEER, listing: peerListing }),
    );
    expect(body().textContent).toContain(t("listingNotFound"));
  });
});
