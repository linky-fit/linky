import {
  encodeNpub,
  Listing,
  ListingAmount,
  ListingCurrency,
  ListingsDocument,
  SharedListing,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import type { ListingRecord } from "@linky-fit/linksync";
import { createId, OwnerId } from "@linky-fit/linksync";
import { describe, expect, it } from "vitest";
import {
  buildListingsDraft,
  listingAudienceColumn,
  listingAudienceOfRecord,
  listingsRecipients,
} from "./listingAudience";

const record = (overrides: Partial<ListingRecord> = {}): ListingRecord => ({
  id: createId<"Listing">(),
  createdAtSec: 100,
  side: "offer",
  title: "Domácí vajíčka",
  amount: "90",
  currency: "CZK",
  unit: "za 10 ks",
  description: null,
  image: null,
  priceByAgreement: null,
  audience: null,
  pausedAtSec: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ownerId: OwnerId.orThrow(createId()),
  ...overrides,
});
const bob = makeIdentity().pubkey;
const carol = makeIdentity().pubkey;
const dave = makeIdentity().pubkey;

const listing = (id: string, reach?: "network") =>
  new Listing({
    id,
    side: "offer",
    title: id,
    amount: ListingAmount.make("1"),
    currency: ListingCurrency.make("CZK"),
    unit: "ks",
    ...(reach ? { reach } : {}),
  });

const audience = (value: Parameters<typeof listingAudienceColumn>[0]) => ({
  audience: listingAudienceColumn(value),
});

const peer = (updatedAt: number, document: ListingsDocument) => ({
  updatedAt,
  document,
});

describe("listing audience column", () => {
  it("reads an unknown audience as none, so the listing goes to nobody", () => {
    const unknown = '{"kind":"everyone"}';
    expect(listingAudienceOfRecord({ audience: unknown })).toBeNull();
    const draft = buildListingsDraft({
      records: [record({ audience: unknown })],
      cash: null,
      proxyPaymentCurrencies: null,
      recipients: [{ pubkey: bob, groups: [] }],
      peerDocuments: {},
      passOn: true,
      hidden: new Set(),
    });
    expect(draft.document.listings).toEqual([]);
    expect(draft.audiences).toEqual([]);
  });
});

describe("buildListingsDraft", () => {
  it("gives a payer a private contact signal even when the requester shares nothing else", () => {
    const draft = (recipient: typeof bob) =>
      buildListingsDraft({
        records: [],
        cash: null,
        proxyPaymentCurrencies: null,
        recipients: [{ pubkey: recipient, groups: [] }],
        peerDocuments: {
          [bob]: peer(
            10,
            new ListingsDocument({ proxyPaymentCurrencies: ["CZK"] }),
          ),
        },
        passOn: false,
        hidden: new Set(),
      });
    expect(draft(bob).document.proxyPaymentCurrencies).toEqual([]);
    expect(draft(carol).document.proxyPaymentCurrencies).toBeUndefined();
  });

  it("passes on the recipients' own network listings, not what they pass on", () => {
    const draft = buildListingsDraft({
      records: [],
      cash: null,
      proxyPaymentCurrencies: null,
      recipients: [{ pubkey: bob, groups: [] }],
      peerDocuments: {
        [bob]: peer(
          10,
          new ListingsDocument({
            trustedMints: ["https://mint.example"],
            listings: [listing("kolo", "network"), listing("jen-kontakty")],
            passedOn: [
              new SharedListing({ author: dave, listing: listing("dál") }),
            ],
          }),
        ),
        // Not a recipient any more, so nothing of theirs travels on.
        [carol]: peer(
          20,
          new ListingsDocument({ listings: [listing("stará", "network")] }),
        ),
      },
      passOn: true,
      hidden: new Set(),
    });
    expect(draft.document.trustedMints).toBeUndefined();
    expect(draft.document.passedOn).toEqual([
      new SharedListing({ author: bob, listing: listing("kolo", "network") }),
    ]);
  });
});

describe("group listings from the contact rows", () => {
  const contactRow = (
    identity: ReturnType<typeof makeIdentity>,
    groupName: string | null,
  ) => ({
    npub: encodeNpub(identity.pubkey),
    groupName,
    groupNamesJson: null,
    archivedAtSec: null,
  });

  it("gives the group's listings to its unblocked members only", () => {
    const author = makeIdentity();
    const member = makeIdentity();
    const outsider = makeIdentity();
    const blocked = makeIdentity();
    const recipients = listingsRecipients(
      [
        contactRow(member, "Rodina"),
        contactRow(outsider, null),
        contactRow(blocked, "Rodina"),
      ],
      [blocked.pubkey],
      author.pubkey,
    );
    const draft = buildListingsDraft({
      records: [
        record({ title: "Pro všechny" }),
        record({
          title: "Rodinné",
          ...audience({ kind: "group", group: "Rodina" }),
        }),
      ],
      cash: null,
      proxyPaymentCurrencies: null,
      recipients,
      peerDocuments: {},
      passOn: true,
      hidden: new Set(),
    });
    // Linkstr's codec tests prove that an audience opens for its recipients only.
    expect(draft.recipients).toEqual([member.pubkey, outsider.pubkey].sort());
    expect(draft.document.listings.map(({ title }) => title)).toEqual([
      "Pro všechny",
    ]);
    expect(
      draft.audiences.map(({ listings, recipients: readers }) => [
        listings.map(({ title }) => title),
        readers,
      ]),
    ).toEqual([[["Rodinné"], [member.pubkey]]]);
  });
});
