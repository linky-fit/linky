import { BankOfferId } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import type { SyncStorage } from "@linky-fit/linky-core/platform/storageKeyValueStore";
import type { BankPaymentOfferStaggerRecord } from "@linky-fit/proxy-payment";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeKvBankPaymentOfferStorage } from "./kvBankPaymentOfferStorage";

const NOW = 1_700_000_000;
const SPD = "SPD*1.0*ACC:CZ6508000000192000145399";
const offer1 = BankOfferId.make("offer-1");
const offer2 = BankOfferId.make("offer-2");
const ownerA = makeIdentity().pubkey;
const ownerB = makeIdentity().pubkey;
const pubB = makeIdentity().pubkey;
const pubC = makeIdentity().pubkey;

const memoryStorage = () => {
  const map = new Map<string, string>();
  const storage = {
    map,
    failWrites: false,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storage.failWrites) throw new Error("disk full");
      map.set(key, value);
    },
    removeItem: (key: string) => void map.delete(key),
    keys: () => [...map.keys()],
  };
  return storage satisfies SyncStorage;
};

let storage: ReturnType<typeof memoryStorage>;
let offers: ReturnType<typeof makeKvBankPaymentOfferStorage>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
  storage = memoryStorage();
  offers = makeKvBankPaymentOfferStorage(storage);
});

afterEach(() => {
  vi.useRealTimers();
});

const remember = (offerId = offer1) =>
  offers.rememberBankPaymentOfferSpdPayload({
    offerId,
    ownerPubkey: ownerA,
    spdPayload: SPD,
  });
const read = (offerId = offer1) =>
  offers.readBankPaymentOfferSpdRecord({ offerId, ownerPubkey: ownerA });
const reserve = (peer = pubB, ownerPubkey = ownerA) =>
  offers.reserveBankPaymentOfferBankDetails({
    offerId: offer1,
    ownerPubkey,
    peer,
  });

describe("phone bank payment offer storage", () => {
  it("keeps the bank QR for its owner and finds its offers by payload", async () => {
    await remember();
    expect(await read()).toMatchObject({ offerId: offer1, spdPayload: SPD });
    expect(
      await offers.readBankPaymentOfferSpdRecord({
        offerId: offer1,
        ownerPubkey: ownerB,
      }),
    ).toBeNull();
    expect(
      await offers.readBankPaymentOfferIdsForSpdPayload({
        ownerPubkey: ownerA,
        spdPayload: SPD,
      }),
    ).toEqual([offer1]);
  });

  it("drops a record after an hour", async () => {
    await remember();
    vi.setSystemTime((NOW + 60 * 60) * 1000);
    expect(await read()).toBeNull();
    expect(storage.map.size).toBe(0);
  });

  it("pins one payer before delivery and never replaces the pin", async () => {
    await remember();
    expect(await reserve()).toBe(true);
    expect((await read())?.pin).toEqual({ delivered: false, peer: pubB });
    expect(await reserve(pubC)).toBe(false);
    await offers.markBankPaymentOfferBankDetailsDelivered({
      offerId: offer1,
      peer: pubC,
    });
    expect((await read())?.pin?.delivered).toBe(false);
    await offers.markBankPaymentOfferBankDetailsDelivered({
      offerId: offer1,
      peer: pubB,
    });
    expect((await read())?.pin).toEqual({ delivered: true, peer: pubB });
    expect(await reserve()).toBe(true);
    expect(await reserve(pubB, ownerB)).toBe(false);
  });

  it("refuses a pin without a record and when the write fails", async () => {
    expect(await reserve()).toBe(false);
    await remember(offer2);
    expect(await reserve()).toBe(false);
    await remember();
    storage.failWrites = true;
    await expect(reserve()).rejects.toThrow("disk full");
  });

  it("forgets the records of ended offers", async () => {
    await remember();
    await remember(offer2);
    await offers.forgetBankPaymentOfferSpdPayloads([offer1]);
    expect(await read()).toBeNull();
    expect(await read(offer2)).not.toBeNull();
  });

  it("runs one holder of a lock at a time and frees it after", async () => {
    let release = () => {};
    const first = offers.withLeaseLock({
      key: "k",
      timeoutMs: 0,
      fn: () => new Promise<void>((resolve) => (release = resolve)),
    });
    await expect(
      offers.withLeaseLock({ key: "k", timeoutMs: 0, fn: async () => 1 }),
    ).rejects.toThrow();
    release();
    await first;
    expect(
      await offers.withLeaseLock({ key: "k", timeoutMs: 0, fn: async () => 2 }),
    ).toBe(2);
  });

  it("keeps a stagger queue until its last recipient left or it expired", () => {
    const record: BankPaymentOfferStaggerRecord = {
      amountSat: 480,
      amountText: "480 Kč",
      createdAtSec: NOW,
      expiresAtSec: NOW + 300,
      offerId: offer1,
      ownerPubkey: ownerA,
      pending: [
        { dueAtSec: NOW + 10, peer: pubB },
        { dueAtSec: NOW + 20, peer: pubC },
      ],
    };
    offers.rememberBankPaymentOfferStaggerQueue(record);
    expect(offers.readBankPaymentOfferStaggerRecords(ownerA)).toEqual([record]);
    expect(offers.readBankPaymentOfferStaggerRecords(ownerB)).toEqual([]);
    offers.removeBankPaymentOfferStaggerRecipients(offer1, [pubB]);
    expect(
      offers.readBankPaymentOfferStaggerRecords(ownerA)[0]?.pending,
    ).toEqual([{ dueAtSec: NOW + 20, peer: pubC }]);
    offers.removeBankPaymentOfferStaggerRecipients(offer1, [pubC]);
    expect(offers.readBankPaymentOfferStaggerRecords(ownerA)).toEqual([]);

    offers.rememberBankPaymentOfferStaggerQueue(record);
    vi.setSystemTime((NOW + 301) * 1000);
    expect(offers.readBankPaymentOfferStaggerRecords(ownerA)).toEqual([]);
    expect(storage.map.size).toBe(0);
  });

  it("remembers a minimized offer for this run only", () => {
    offers.setBankPaymentOfferMinimized("chat", "offer-1", true);
    expect(offers.isBankPaymentOfferMinimized("chat", "offer-1")).toBe(true);
    expect(offers.isBankPaymentOfferMinimized("chat", "offer-2")).toBe(false);
    expect(
      makeKvBankPaymentOfferStorage(storage).isBankPaymentOfferMinimized(
        "chat",
        "offer-1",
      ),
    ).toBe(false);
    offers.setBankPaymentOfferMinimized("chat", "offer-1", false);
    expect(offers.isBankPaymentOfferMinimized("chat", "offer-1")).toBe(false);
  });
});
