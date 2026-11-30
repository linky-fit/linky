import {
  encodeNpub,
  encodeNsec,
  Listing,
  ListingAmount,
  ListingCurrency,
  ListingsDocument,
  SharedListing,
  type Pubkey,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr-react/testing";
import { translations } from "@linky-fit/linky-core/i18n/index";
import { peerListingsAtom } from "@linky-fit/linky-core/state/contacts/listings";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import type {
  ContactRowLike,
  ProxyPaymentPayerContact,
} from "@linky-fit/linky-core/types/appTypes";
import {
  createId,
  createIdFromString,
  listingKey,
  OwnerId,
  type ContactId,
  type ListingRecord,
} from "@linky-fit/linksync";
import { router } from "expo-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { pathOf } from "../navigation/routes";
import { CashScreen } from "./CashScreen";
import { CollaborationHome } from "./CollaborationHome";
import { ListingsScreen } from "./ListingsScreen";

const t = (key: keyof typeof translations.en) => translations.en[key];

const me = makeIdentity();
const ALICE = makeIdentity().pubkey;
const BOB = makeIdentity().pubkey;
const STRANGER = makeIdentity().pubkey;
const aliceId = createIdFromString<"Contact">("alice");
const bobId = createIdFromString<"Contact">("bob");

const fake = vi.hoisted(
  (): {
    contacts: ContactRowLike[];
    payers: ProxyPaymentPayerContact[];
    hidden: Set<string>;
    pinned: Set<string>;
    records: ListingRecord[];
    cashIntent: "offer" | "want" | null;
    setCashIntent: ReturnType<typeof vi.fn>;
    setPaused: ReturnType<typeof vi.fn>;
  } => ({
    contacts: [],
    payers: [],
    hidden: new Set(),
    pinned: new Set(),
    records: [],
    cashIntent: null,
    setCashIntent: vi.fn(async () => ({ ok: true })),
    setPaused: vi.fn(async () => ({ ok: true })),
  }),
);

vi.mock(
  "@linky-fit/linky-core/react/contacts/useDisplayContacts",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/contacts/useDisplayContacts")
    >()),
    useContacts: () => fake.contacts,
    useProxyPaymentPayerContacts: () => fake.payers,
    useNpubMessageContactInfo: () => (npub: string) => {
      const contact = fake.contacts.find(
        (candidate) => candidate.npub === npub,
      );
      return contact
        ? {
            displayName: contact.name ?? "",
            isSaved: true,
            npub,
            pictureUrl: null,
          }
        : null;
    },
  }),
);
vi.mock("@linky-fit/linky-core/react/collaboration/useListingMarks", () => ({
  useHiddenListingKeys: () => fake.hidden,
  usePinnedListingKeys: () => fake.pinned,
  useSetListingHidden: () => vi.fn(),
  useSetListingPaused: () => fake.setPaused,
  useSetListingPinned: () => vi.fn(),
}));
vi.mock("@linky-fit/linky-core/react/collaboration/useCashIntent", () => ({
  useCashIntent: () => ({
    cashIntent: fake.cashIntent,
    setCashIntent: fake.setCashIntent,
  }),
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@linky-fit/linky-core/react/useLinksync")
  >()),
  useListingRecords: () => fake.records,
}));

afterEach(() => {
  fake.contacts = [];
  fake.payers = [];
  fake.hidden = new Set();
  fake.pinned = new Set();
  fake.records = [];
  fake.cashIntent = null;
  vi.clearAllMocks();
});

const listing = (id: string, title: string, side: "offer" | "want") =>
  new Listing({
    id,
    side,
    title,
    amount: ListingAmount.make("90"),
    currency: ListingCurrency.make("CZK"),
    unit: "piece",
  });

const contact = (
  id: ContactId,
  name: string,
  pubkey: Pubkey,
): ContactRowLike => ({ id, name, npub: encodeNpub(pubkey) });

/** Alice offers eggs and cash and passes on a stranger's bike; Bob wants a ladder. */
const registryWithPeers = () => {
  fake.contacts = [
    contact(aliceId, "Alice", ALICE),
    contact(bobId, "Bob", BOB),
  ];
  const registry = makeTestAppRegistry({
    session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
  });
  registry.set(peerListingsAtom, {
    [ALICE]: {
      document: new ListingsDocument({
        cash: "offer",
        listings: [listing("eggs", "Eggs", "offer")],
        passedOn: [
          new SharedListing({
            author: STRANGER,
            listing: listing("bike", "Bike", "offer"),
          }),
        ],
      }),
      updatedAt: 2,
    },
    [BOB]: {
      document: new ListingsDocument({
        cash: "want",
        listings: [listing("ladder", "Ladder", "want")],
      }),
      updatedAt: 1,
    },
  });
  return registry;
};

const ownRecord = (
  title: string,
  createdAtSec: number,
  pausedAtSec: number | null = null,
): ListingRecord => ({
  id: createId<"Listing">(),
  createdAtSec,
  side: "offer",
  title,
  amount: "90",
  currency: "CZK",
  unit: "piece",
  priceByAgreement: null,
  description: null,
  image: null,
  audience: '{"kind":"network"}',
  pausedAtSec,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ownerId: OwnerId.orThrow(createId()),
});

const texts = (testId: string) =>
  Array.from(
    document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`),
  ).map((element) => element.textContent ?? "");

describe("the collaboration tab", () => {
  it("counts the payers, the contacts who exchange cash and the listings that reach the user", async () => {
    fake.payers = [
      {
        contact: { id: "a", name: "Alice" },
        currencies: ["CZK"],
        pictureUrl: null,
      },
      {
        contact: { id: "b", name: "Bob" },
        currencies: ["EUR"],
        pictureUrl: null,
      },
    ];
    await render(<CollaborationHome />, registryWithPeers());
    expect(byTestId(document.body, "open-proxy")?.textContent).toContain(
      t("collaborationContactsPayFew").replace("{count}", "2"),
    );
    expect(byTestId(document.body, "open-cash")?.textContent).toContain(
      t("collaborationContactsExchangeFew").replace("{count}", "2"),
    );
    expect(byTestId(document.body, "open-listings")?.textContent).toContain(
      t("collaborationListingsFew").replace("{count}", "3"),
    );
  });

  it("shows the hints while nobody takes part", async () => {
    await render(<CollaborationHome />);
    expect(byTestId(document.body, "open-cash")?.textContent).toContain(
      t("collaborationCashHint"),
    );
    expect(byTestId(document.body, "open-listings")?.textContent).toContain(
      t("collaborationListingsHint"),
    );
  });
});

describe("Goods & services", () => {
  it("lists the pinned listing above what contacts offer and want, the passed-on one through its contact, and folds the hidden ones", async () => {
    fake.pinned = new Set([listingKey(BOB, "ladder")]);
    fake.hidden = new Set([listingKey(ALICE, "eggs")]);
    await render(<ListingsScreen />, registryWithPeers());
    expect(
      Array.from(document.body.querySelectorAll('[role="heading"]')).map(
        (heading) => heading.textContent,
      ),
    ).toEqual(
      expect.arrayContaining([t("listingsPinned"), t("listingsOffered")]),
    );
    const [pinned, offered, ...rest] = texts("peer-listing");
    expect(pinned).toContain("Ladder");
    expect(offered).toContain("Bike");
    expect(rest).toEqual([]);
    expect(texts("listing-via")).toHaveLength(1);
    expect(byTestId(document.body, "hidden-listings")?.textContent).toContain(
      "1",
    );
    await press(byTestId(document.body, "hidden-listings"));
    expect(texts("peer-listing").some((text) => text.includes("Eggs"))).toBe(
      true,
    );
  });

  it("lists the user's own listings with who sees them, folds the paused ones and opens one as the user's", async () => {
    const eggs = ownRecord("My eggs", 1);
    fake.records = [eggs, ownRecord("Old lamp", 2, 3)];
    const registry = registryWithPeers();
    await render(<ListingsScreen />, registry);
    expect(texts("own-listing")).toHaveLength(1);
    expect(texts("own-listing")[0]).toContain(t("listingAudienceNetwork"));
    await press(byTestId(document.body, "paused-listings"));
    expect(texts("own-listing")).toHaveLength(2);
    await press(byTestId(document.body, "own-listing"));
    expect(router.push).toHaveBeenCalledWith(
      pathOf(
        { kind: "listing", id: { author: me.pubkey, listingId: eggs.id } },
        registry.get(deviceSaltAtom),
      ),
    );
  });

  it("says that only mutual contacts share while there is nothing, and adds a listing", async () => {
    const registry = makeTestAppRegistry();
    await render(<ListingsScreen />, registry);
    expect(document.body.textContent).toContain(t("listingsEmpty"));
    await press(byTestId(document.body, "listing-add"));
    expect(router.push).toHaveBeenCalledWith(
      pathOf({ kind: "listingNew" }, registry.get(deviceSaltAtom)),
    );
  });
});

describe("the cash page", () => {
  it("sets the cash intent and lists the contacts who offer and want cash", async () => {
    await render(<CashScreen />, registryWithPeers());
    const radios = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="radio"]'),
    );
    expect(
      radios.find((radio) => radio.getAttribute("aria-checked") === "true")
        ?.textContent,
    ).toBe(t("cashIntentNone"));
    await press(
      radios.find((radio) => radio.textContent === t("cashIntentOffer")) ??
        null,
    );
    expect(fake.setCashIntent).toHaveBeenCalledExactlyOnceWith("offer");
    expect(texts("cash-contact")).toEqual(["AAlice", "BBob"]);
  });
});
