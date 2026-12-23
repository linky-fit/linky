import { en } from "@linky-fit/linky-core/i18n/en";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { createId, type ListingRecord } from "@linky-fit/linksync";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";
import { ListingEditScreen } from "./ListingFormScreen";

const store = vi.hoisted(() => ({
  records: new Array<ListingRecord>(),
  remove: vi.fn(),
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@linky-fit/linky-core/react/useLinksync")
  >()),
  useListingsRepository: () => ({ remove: store.remove }),
}));
vi.mock(
  "@linky-fit/linky-core/state/contacts/listingRows",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/listingRows")
      >()),
      listingRecordsAtom: Atom.make(() => store.records),
    };
  },
);

afterEach(() => {
  testRoute.params = {};
});

it("removes a listing only on the second tap, asking for it after the first", async () => {
  const id = createId<"Listing">();
  store.records = [
    {
      id,
      ownerId: createId(),
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      createdAtSec: 1,
      side: "offer",
      title: "Eggs",
      description: null,
      image: null,
      amount: "90",
      currency: "sat",
      unit: "piece",
      priceByAgreement: null,
      audience: null,
      pausedAtSec: null,
    },
  ];
  store.remove.mockReturnValue(Effect.void);
  const registry = makeTestAppRegistry();
  testRoute.params = {
    id: paramId("listingEdit", "id", id, registry.get(deviceSaltAtom)),
  };
  const screen = await render(<ListingEditScreen />, registry);
  const tapRemove = () => press(byTestId(screen, "listing-remove"));

  await tapRemove();
  expect(store.remove).not.toHaveBeenCalled();
  expect(registry.get(toastsAtom).map((toast) => toast.message)).toEqual([
    en.deleteArmedHint,
  ]);

  await tapRemove();
  expect(store.remove).toHaveBeenCalledExactlyOnceWith(id);
});
