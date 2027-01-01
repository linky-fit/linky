// @vitest-environment jsdom
import { settleOffer } from "../proxy/offerSettlement";
import { BankOfferId } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  webBankPaymentOfferStorage,
  markBankPaymentOfferBankDetailsDelivered,
  readBankPaymentOfferSpdRecord,
  rememberBankPaymentOfferSpdPayload,
  reserveBankPaymentOfferBankDetails,
} from "./browserBankPaymentOfferStorage.web";

const NOW = 1_700_000_000;
const SPD = "SPD*1.0*ACC:CZ6508000000192000145399";
const offer1 = BankOfferId.make("offer-1");
const ownerA = makeIdentity().pubkey;
const ownerB = makeIdentity().pubkey;
const pubB = makeIdentity().pubkey;
const pubC = makeIdentity().pubkey;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("indexedDB", new IDBFactory());
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      query: async () => ({ held: [], pending: [] }),
      request: async (_name: string, callback: () => unknown) => callback(),
    },
  });
  // fake-indexeddb schedules with setImmediate, which must stay real.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("bank payment offer SPD record storage", () => {
  const remember = (offerId = offer1, singleTabRiskAccepted = false) =>
    rememberBankPaymentOfferSpdPayload({
      offerId,
      ownerPubkey: ownerA,
      singleTabRiskAccepted,
      spdPayload: SPD,
    });
  const read = (offerId = offer1, ownerPubkey: string = ownerA) =>
    readBankPaymentOfferSpdRecord({ offerId, ownerPubkey });
  const reserve = (peer = pubB, ownerPubkey: string = ownerA) =>
    reserveBankPaymentOfferBankDetails({ offerId: offer1, ownerPubkey, peer });

  it("permits one debit across tabs even after suspension outlasts the lease and QR", async () => {
    const storage = webBankPaymentOfferStorage;
    await storage.resolution(ownerA, offer1, () => ({
      payer: pubB,
      status: "selected",
    }));
    let resolve: (value: "enqueued") => void = () => {};
    const promise = new Promise<"enqueued">((done) => {
      resolve = done;
    });
    const pay = vi.fn(() => promise);
    const attempt = () =>
      settleOffer(
        storage,
        { offerId: offer1, offererPublicKey: ownerA, peer: pubB },
        pay,
        async () => true,
      );
    const first = attempt();
    await vi.waitFor(() => expect(pay).toHaveBeenCalledOnce());
    vi.setSystemTime((NOW + 3601) * 1000);
    expect(await attempt()).toBe("uncertain");
    resolve("enqueued");
    expect(await first).toBe("settled");
    expect(pay).toHaveBeenCalledOnce();
  });

  it("pins one payer before delivery and never replaces the pin", async () => {
    await remember();
    expect(await reserve()).toBe(true);
    expect((await read())?.pin).toEqual({ delivered: false, peer: pubB });
    expect(await reserve(pubC)).toBe(false);
    await markBankPaymentOfferBankDetailsDelivered({
      offerId: offer1,
      peer: pubC,
    });
    expect((await read())?.pin?.delivered).toBe(false);
    await markBankPaymentOfferBankDetailsDelivered({
      offerId: offer1,
      peer: pubB,
    });
    expect((await read())?.pin).toEqual({ delivered: true, peer: pubB });
    expect(await reserve()).toBe(true);
    expect(await reserve(pubB, ownerB)).toBe(false);
  });

  it("does not authorize delivery if the pin cannot be committed", async () => {
    await remember();
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new Error("storage unavailable");
      },
    });
    await expect(reserve()).rejects.toThrow("storage unavailable");
  });

  it("does not authorize delivery with the single-tab lock compatibility shim", async () => {
    await remember();
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: async (_name: string, callback: () => unknown) => callback(),
      },
    });
    expect(await reserve()).toBe(false);
  });

  it("takes over the previous release's localStorage records with their pins", async () => {
    const legacy = (offerId: string, fields: object) =>
      localStorage.setItem(
        `linky.bank_payment_offer_spd.v1.${offerId}`,
        JSON.stringify({
          createdAtSec: NOW,
          ownerPubkey: ownerA,
          spdPayload: SPD,
          ...fields,
        }),
      );
    legacy("offer-1", {
      detailsSent: false,
      sentCandidateKeys: [`offer-1:${pubB}`],
    });
    // Before detailsSent existed, a pin was only written after delivery.
    legacy("offer-2", { sentCandidateKeys: [`offer-2:${pubC}`] });
    legacy("offer-3", { sentCandidateKeys: [] });
    legacy("offer-4", { sentCandidateKeys: ["offer-4:not-a-pubkey"] });
    localStorage.setItem(
      "linky.bank_payment_offer_spd.v1.offer-5",
      "{not json",
    );

    expect((await read())?.pin).toEqual({ delivered: false, peer: pubB });
    expect((await read(BankOfferId.make("offer-2")))?.pin).toEqual({
      delivered: true,
      peer: pubC,
    });
    expect(await read(BankOfferId.make("offer-3"))).toMatchObject({
      spdPayload: SPD,
    });
    expect(await read(BankOfferId.make("offer-4"))).toBeNull();
    expect(await read(BankOfferId.make("offer-5"))).toBeNull();
    expect(
      Object.keys(localStorage).filter((key) =>
        key.startsWith("linky.bank_payment_offer_spd"),
      ),
    ).toEqual([]);
    expect(await reserve(pubC)).toBe(false);
  });
});
