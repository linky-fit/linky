import { PrivateImage } from "@linky-fit/linkstr";
import type { ListingRecord } from "@linky-fit/linksync";
import { createId, OwnerId } from "@linky-fit/linksync";
import { describe, expect, it } from "vitest";
import {
  encodeListingImage,
  listingOfRecord,
  listingWireCurrency,
  normalizeListingAmount,
} from "./listings";

const record = (overrides: Partial<ListingRecord> = {}): ListingRecord => ({
  id: createId<"Listing">(),
  createdAtSec: 100,
  side: "offer",
  title: "Domácí vajíčka",
  amount: "90",
  currency: "CZK",
  unit: "za 10 ks",
  priceByAgreement: null,
  description: null,
  image: null,
  audience: null,
  pausedAtSec: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ownerId: OwnerId.orThrow(createId()),
  ...overrides,
});

describe("listingOfRecord", () => {
  const image = new PrivateImage({
    url: "https://blossom.example/eggs",
    fileType: "image/jpeg",
    encryptionAlgorithm: "aes-gcm",
    key: "11".repeat(32),
    nonce: "22".repeat(12),
    encryptedSha256: "33".repeat(32),
    originalSha256: "44".repeat(32),
    encryptedSize: 2048,
    width: 640,
    height: 480,
    storageEncoding: "base64",
  });

  it("passes the stored image through and leaves out one that does not decode", () => {
    const listing = (value: string) =>
      listingOfRecord(record({ image: value }));
    expect(listing(encodeListingImage(image))?.image).toEqual(image);
    for (const broken of ["not json", '{"url":"x"}']) {
      expect(listing(broken)?.title).toBe("Domácí vajíčka");
      expect(listing(broken)).not.toHaveProperty("image");
    }
    expect(listingOfRecord(record())).not.toHaveProperty("image");
  });
});

describe("listing amounts", () => {
  it("normalizes typed amounts and rejects what is not a price", () => {
    expect(normalizeListingAmount(" 1 800 ", "CZK")).toBe("1800");
    expect(normalizeListingAmount("12,5", "EUR")).toBe("12.5");
    expect(normalizeListingAmount("0", "CZK")).toBe("0");
    expect(normalizeListingAmount(",", "CZK")).toBeNull();
    expect(normalizeListingAmount("1.234", "CZK")).toBeNull();
    expect(normalizeListingAmount("abc", "CZK")).toBeNull();
    expect(normalizeListingAmount("21000", "SAT")).toBe("21000");
    expect(normalizeListingAmount("007", "SAT")).toBe("7");
    expect(normalizeListingAmount("21.5", "SAT")).toBeNull();
  });

  it("stores a bitcoin price as whole sats", () => {
    expect(normalizeListingAmount("0.00123456", "BTC")).toBe("123456");
    expect(normalizeListingAmount("1,5", "BTC")).toBe("150000000");
    expect(normalizeListingAmount("0.000000001", "BTC")).toBeNull();
    expect(normalizeListingAmount("0", "BTC")).toBe("0");
    expect(listingWireCurrency("BTC")).toBe("SAT");
    expect(listingWireCurrency("CZK")).toBe("CZK");
  });
});
