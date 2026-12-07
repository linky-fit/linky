import { createId } from "@linky-fit/domain";
import { describe, expect, it } from "vitest";
import { linkyStore, runNow } from "../testing/linky";
import { makeListingsRepository, normalizeListing } from "./listings";

const listing = () => ({
  id: createId<"Listing">(),
  createdAtSec: 100,
  side: "offer",
  title: "Domácí vajíčka",
  amount: "90",
  currency: "CZK",
  unit: "za 10 ks",
});

describe("listings repository", () => {
  it("skips a row still arriving column by column", () => {
    const { store } = linkyStore();
    const listings = makeListingsRepository(store);
    const row = listing();
    runNow(listings.insert(row));
    const stored = runNow(listings.byId(row.id));
    expect(stored).not.toBeNull();
    if (stored === null) return;
    expect(normalizeListing(stored)).not.toBeNull();
    for (const column of ["side", "title", "amount", "unit"] as const) {
      expect(normalizeListing({ ...stored, [column]: null })).toBeNull();
    }
  });
});
