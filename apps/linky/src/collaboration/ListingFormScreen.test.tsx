import { translations } from "@linky-fit/linky-core/i18n/index";
import {
  LISTING_BTC_UNIT,
  listingCurrencyLabel,
} from "@linky-fit/linky-core/lib/listings";
import { encodeNsec, type PrivateImage } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr-react/testing";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import {
  createId,
  createIdFromString,
  OwnerId,
  type ListingId,
  type ListingRecord,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import type { Atom } from "effect/reactivity";
import { router } from "expo-router";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId, pathOf } from "../navigation/routes";

const t = (key: keyof typeof translations.en) => translations.en[key];
const me = makeIdentity();

const fake = vi.hoisted(() => ({
  insert: vi.fn<(row: object) => Effect.Effect<void>>(() => Effect.void),
  update: vi.fn<(id: string, columns: object) => Effect.Effect<void>>(
    () => Effect.void,
  ),
  remove: vi.fn<(id: string) => Effect.Effect<void>>(() => Effect.void),
}));
/** The own listings the screen reads, set per registry. */
const stored = vi.hoisted(
  (): {
    records: Atom.Writable<ReadonlyArray<ListingRecord> | null> | null;
  } => ({ records: null }),
);

vi.mock("@linky-fit/linky-core/react/useLinksync", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@linky-fit/linky-core/react/useLinksync")
  >()),
  useListingsRepository: () => fake,
}));
vi.mock("@linky-fit/linky-core/state/contacts/listingRows", async () => {
  const { Atom } = await import("effect/reactivity");
  stored.records = Atom.make<ReadonlyArray<ListingRecord> | null>([]);
  return {
    listingRecordsAtom: stored.records,
    peerListingsStoredReadAtom: Atom.make(true),
  };
});
// The contact groups, and the enabled display currencies in Settings: sats off, bitcoin and koruna on.
vi.mock(
  "@linky-fit/linky-core/state/contacts/readModel",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/readModel")
      >()),
      contactGroupsAtom: Atom.make({
        groupNames: ["Sousedé", "Rodina"],
        groupCounts: new Map([
          ["Sousedé", 3],
          ["Rodina", 2],
        ]),
        ungroupedCount: 0,
      }),
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/state/shell/displayPrefs",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/shell/displayPrefs")
      >()),
      allowedDisplayCurrenciesAtom: Atom.make(["btc", "czk"]),
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/react/displayAmounts",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@linky-fit/linky-core/react/displayAmounts")
      >();
    return {
      ...actual,
      useDisplayAmounts: () => ({ displayCurrency: "czk", fiatRates: null }),
    };
  },
);

/** The photo picker and upload, which the form drives. */
const photos = vi.hoisted(() => {
  const picked = {
    id: "staged-1",
    name: "eggs.png",
    type: "image/png",
    size: 10,
    arrayBuffer: async () => new ArrayBuffer(10),
    previewUri: "blob:eggs",
    blob: null,
    uri: null,
  };
  return {
    picked,
    released: new Set<object>(),
    upload: vi.fn<(file: object) => Promise<PrivateImage>>(),
  };
});
vi.mock("../platform/pickedFiles", () => ({
  pickSources: ["files"],
  pickFiles: async () => ({ _tag: "Picked", files: [photos.picked] }),
  releaseStagedFile: (file: object) => photos.released.add(file),
}));
vi.mock("../files/privateFileUpload", () => ({
  uploadStagedFile: photos.upload,
}));

const { ListingEditScreen, ListingNewScreen } =
  await import("./ListingFormScreen");

afterEach(() => {
  fake.insert.mockClear();
  fake.update.mockClear();
  fake.remove.mockClear();
  vi.mocked(router.replace).mockClear();
});

type Field = HTMLInputElement | HTMLTextAreaElement;

const field = (testId: string): Field => {
  const element = byTestId(document.body, testId);
  if (
    !(element instanceof HTMLInputElement) &&
    !(element instanceof HTMLTextAreaElement)
  )
    throw new Error(testId);
  return element;
};

const button = (testId: string): HTMLElement => {
  const element = byTestId(document.body, testId);
  if (element === null) throw new Error(testId);
  return element;
};

const type = (element: Field, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(element),
      "value",
    )?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });

const storedEggs = (id: ListingId): ListingRecord => ({
  id,
  createdAtSec: 100,
  side: "offer",
  title: "Domácí vajíčka",
  amount: "90",
  currency: "CZK",
  unit: "za 10 ks",
  priceByAgreement: null,
  description: "Z volného chovu.",
  image: null,
  audience: null,
  pausedAtSec: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ownerId: OwnerId.orThrow(createId()),
});

const openNew = async () => {
  const registry = makeTestAppRegistry();
  testRoute.params = {};
  await render(<ListingNewScreen />, registry);
  return registry;
};

const openEdit = async (record: ListingRecord) => {
  const registry = makeTestAppRegistry({
    session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
  });
  if (stored.records === null) throw new Error("no listings atom");
  registry.set(stored.records, [record]);
  testRoute.params = {
    id: paramId("listingEdit", "id", record.id, registry.get(deviceSaltAtom)),
  };
  await render(<ListingEditScreen />, registry);
  return registry;
};

const fillEggs = async () => {
  await type(field("listing-title"), "Domácí vajíčka");
  await type(field("listing-amount"), "90");
  await type(field("listing-unit"), "za 10 ks");
};

describe("the new listing form", () => {
  it("keeps the price numeric and prices bitcoin in sats when only bitcoin is enabled", async () => {
    await openNew();
    const amount = field("listing-amount");
    const currency = button("listing-currency");
    expect(currency.textContent).toBe(listingCurrencyLabel("CZK", "en"));
    await type(amount, "1 200,505 Kč");
    expect(amount.value).toBe("1200,50");

    // Sats are off in Settings, so the other unit is bitcoin, not sat.
    await press(currency);
    expect(currency.textContent).toBe(
      listingCurrencyLabel(LISTING_BTC_UNIT, "en"),
    );
    await type(amount, "0.0005");
    await type(field("listing-title"), "Hlídání dětí");
    await type(field("listing-unit"), "za hodinu");
    await press(button("listing-save"));
    expect(fake.insert).toHaveBeenCalledWith(
      expect.objectContaining({ amount: "50000", currency: "SAT" }),
    );
    expect(fake.insert.mock.calls[0]?.[0]).not.toHaveProperty("description");
  });

  it("keeps the listing unsaved and says why when the photo upload fails", async () => {
    const registry = makeTestAppRegistry({
      session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
    });
    testRoute.params = {};
    await render(<ListingNewScreen />, registry);
    photos.upload.mockRejectedValueOnce(new Error("upload-failed:503"));
    await press(button("listing-image-add"));
    await fillEggs();
    await press(button("listing-save"));

    expect(fake.insert).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(t("listingImageUploadFailed"));
  });
});

describe("the listing edit", () => {
  it("opens a listing priced by agreement without a price and drops the flag once one is typed", async () => {
    const id = createIdFromString<"Listing">("babysitting");
    const registry = await openEdit({
      ...storedEggs(id),
      amount: "0",
      priceByAgreement: true,
    });
    const amount = field("listing-amount");
    expect(amount.value).toBe("");
    await type(amount, "250");
    await press(button("listing-save"));
    expect(fake.update).toHaveBeenCalledWith(
      id,
      expect.objectContaining({ amount: "250", priceByAgreement: null }),
    );
    expect(router.replace).toHaveBeenCalledWith(
      pathOf(
        { kind: "listing", id: { author: me.pubkey, listingId: id } },
        registry.get(deviceSaltAtom),
      ),
    );
  });

  it("saves an edit's stored audience back unchanged until the user picks another", async () => {
    const id = createIdFromString<"Listing">("eggs");
    await openEdit({ ...storedEggs(id), audience: '{"kind":"everyone"}' });
    await press(button("listing-save"));
    expect(fake.update.mock.calls[0]?.[1]).not.toHaveProperty("audience");
  });
});
