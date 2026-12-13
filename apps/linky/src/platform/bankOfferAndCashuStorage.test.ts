// @vitest-environment jsdom
import { BankOfferId } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { wipeLinkshuSeedBoundState } from "@linky-fit/linky-core/platform/identitySecrets";
import type { SyncStorage } from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { Effect } from "effect";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testPlatformPorts } from "../../test/webAppRegistry";
import {
  markBankPaymentOfferBankDetailsDelivered as deliverWeb,
  readBankPaymentOfferSpdRecord as readWeb,
  rememberBankPaymentOfferSpdPayload as saveWeb,
  reserveBankPaymentOfferBankDetails as pinWeb,
} from "./browserBankPaymentOfferStorage.web";
import { makeKvBankPaymentOfferStorage } from "./kvBankPaymentOfferStorage";
import { migrateLegacyCashuLocalState as migrateCashu } from "./linkshuStorageMigration.web";
import {
  makeLocalStorageKeyValueStore as makeStore,
  type LeaseLocks,
} from "./linkshuStore.web";

const NOW = 1_700_000_000;
const SPD = "SPD*1.0*ACC:CZ6508000000192000145399";
const o1 = BankOfferId.make("offer-1");
const [oA, oB, pB, pC] = Array.from({ length: 4 }, () => makeIdentity().pubkey);
const MINT = "https://mint.example.com";
const ENC = encodeURIComponent(MINT);
const LS = "linky.linkshu.value.linkshu.";
const L_CTR = `linky.cashu.detCounter.v1:${ENC}:sat:00ffab12`;
const L_CUR = `linky.cashu.restoreCursor.v1:${ENC}:sat:00ffab12`;
const setLocks = (val: object) =>
  Object.defineProperty(navigator, "locks", { configurable: true, value: val });
const fullLocks = {
  query: async () => ({ held: [], pending: [] }),
  request: async (_n: string, cb: () => unknown) => cb(),
};

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("indexedDB", new IDBFactory());
  setLocks(fullLocks);
});
afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals()));

describe("bank payment offer storage (browser & kv)", () => {
  it("pins once per offer, checks owner/locks/write failures, migrates legacy, and serializes kv locks", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW * 1000);
    const rd = (id = o1) => readWeb({ offerId: id, ownerPubkey: oA });
    const pin = (peer = pB, ownerPubkey: string = oA) =>
      pinWeb({ offerId: o1, ownerPubkey, peer });

    await saveWeb({ offerId: o1, ownerPubkey: oA, spdPayload: SPD });
    expect(await pin()).toBe(true);
    expect((await rd())?.pin).toEqual({ delivered: false, peer: pB });
    expect(await pin(pC)).toBe(false);
    await deliverWeb({ offerId: o1, peer: pC });
    expect((await rd())?.pin?.delivered).toBe(false);
    await deliverWeb({ offerId: o1, peer: pB });
    expect((await rd())?.pin).toEqual({ delivered: true, peer: pB });
    expect(await pin(pB, oB)).toBe(false);

    setLocks({ request: async (_n: string, cb: () => unknown) => cb() });
    expect(await pin()).toBe(false);

    vi.stubGlobal("indexedDB", new IDBFactory());
    setLocks(fullLocks);
    const leg = (id: string, f: object) =>
      localStorage.setItem(
        `linky.bank_payment_offer_spd.v1.${id}`,
        JSON.stringify({
          createdAtSec: NOW,
          ownerPubkey: oA,
          spdPayload: SPD,
          ...f,
        }),
      );
    leg("offer-1", {
      detailsSent: false,
      sentCandidateKeys: [`offer-1:${pB}`],
    });
    leg("offer-2", { sentCandidateKeys: [`offer-2:${pC}`] });
    leg("offer-3", { sentCandidateKeys: [] });
    leg("offer-4", { sentCandidateKeys: ["offer-4:bad"] });
    localStorage.setItem("linky.bank_payment_offer_spd.v1.offer-5", "{bad");
    expect((await rd())?.pin).toEqual({ delivered: false, peer: pB });
    expect((await rd(BankOfferId.make("offer-2")))?.pin).toEqual({
      delivered: true,
      peer: pC,
    });
    expect(await rd(BankOfferId.make("offer-3"))).toMatchObject({
      spdPayload: SPD,
    });
    expect([
      await rd(BankOfferId.make("offer-4")),
      await rd(BankOfferId.make("offer-5")),
    ]).toEqual([null, null]);
    expect(
      Object.keys(localStorage).filter((k) =>
        k.startsWith("linky.bank_payment_offer_spd"),
      ),
    ).toEqual([]);

    const map = new Map<string, string>();
    let fail = false;
    const kv: SyncStorage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        if (fail) throw new Error("disk full");
        map.set(k, v);
      },
      removeItem: (k) => void map.delete(k),
      keys: () => [...map.keys()],
    };
    const off = makeKvBankPaymentOfferStorage(kv);
    const kvPin = (peer = pB) =>
      off.reserveBankPaymentOfferBankDetails({
        offerId: o1,
        ownerPubkey: oA,
        peer,
      });
    expect(await kvPin()).toBe(false);
    await off.rememberBankPaymentOfferSpdPayload({
      offerId: o1,
      ownerPubkey: oA,
      spdPayload: SPD,
    });
    fail = true;
    await expect(kvPin()).rejects.toThrow("disk full");
    fail = false;
    expect([await kvPin(), await kvPin(pC)]).toEqual([true, false]);
    await off.markBankPaymentOfferBankDetailsDelivered({
      offerId: o1,
      peer: pB,
    });
    expect(
      (
        await off.readBankPaymentOfferSpdRecord({
          offerId: o1,
          ownerPubkey: oA,
        })
      )?.pin,
    ).toEqual({ delivered: true, peer: pB });
    let rel = () => {};
    const first = off.withLeaseLock({
      key: "k",
      timeoutMs: 0,
      fn: () => new Promise<void>((r) => (rel = r)),
    });
    await expect(
      off.withLeaseLock({ key: "k", timeoutMs: 0, fn: async () => 1 }),
    ).rejects.toThrow();
    rel();
    await first;
    expect(
      await off.withLeaseLock({ key: "k", timeoutMs: 0, fn: async () => 2 }),
    ).toBe(2);
  });
});

describe("cashu migration, linkshu store leases, and seed-bound wipe", () => {
  it("migrates legacy state, respects collisions, defaults unit/keyset, and runs once", () => {
    const topup = {
      amount: 53,
      createdAtMs: 1756700000123,
      invoice: "lnbc530n1fake",
      mintUrl: MINT,
      quote: "qX",
      unit: "sat",
    };
    const doomed = [
      `linky.cashu.detCounterLock.v1:${ENC}:sat:00ffab12`,
      `linky.topup.claimed.v1.o.${ENC}.q1`,
      `linky.autoswap.claimed.v1.o.${ENC}.q2`,
      `linky.topup.claimLock.v1.o.${ENC}.q1`,
      `linky.cashu.detCounter.v1:${ENC}:sat`,
    ];
    for (const k of doomed) localStorage.setItem(k, "{}");
    localStorage.setItem(L_CTR, "412");
    localStorage.setItem(L_CUR, "377");
    localStorage.setItem("linky.nostr_nsec", "nsec1keep");
    localStorage.setItem(
      "linky.cashu.seenMints.v1.a",
      JSON.stringify([MINT, "bad"]),
    );
    localStorage.setItem(
      "linky.local.pendingTopupQuote.v1.o1",
      JSON.stringify(topup),
    );
    localStorage.setItem("linky.local.pendingTopupQuote.v1.o2", "bad");
    localStorage.setItem(
      "linky.local.pendingAutoswapClaim.v1.o1",
      JSON.stringify([
        { ...topup, quote: "qA", amount: 21 },
        { mintUrl: "bad", quote: "qBad" },
      ]),
    );
    migrateCashu();
    expect([
      localStorage.getItem(`${LS}detCounter.${ENC}.sat.00ffab12`),
      localStorage.getItem(`${LS}restoreCursor.${ENC}.sat.00ffab12`),
      localStorage.getItem(`${LS}seenMints.${ENC}`),
      localStorage.getItem("linky.nostr_nsec"),
    ]).toEqual(["412", "377", MINT, "nsec1keep"]);
    for (const k of [...doomed, L_CTR, L_CUR])
      expect(localStorage.getItem(k)).toBeNull();
    expect(
      JSON.parse(localStorage.getItem(`${LS}pendingTopup.${ENC}.qX`) ?? ""),
    ).toMatchObject({
      quoteId: "qX",
      keysetId: "00ffab12",
      createdAt: 1756700000,
      expiresAt: null,
    });
    expect(
      JSON.parse(
        localStorage.getItem(`${LS}pendingAutoswapClaim.${ENC}.qA`) ?? "",
      ),
    ).toMatchObject({ quoteId: "qA", sourceMint: MINT });
    expect(
      localStorage.getItem(`${LS}pendingAutoswapClaim.${ENC}.qBad`),
    ).toBeNull();
    localStorage.setItem(L_CUR, "9999");
    migrateCashu();
    expect(localStorage.getItem(L_CUR)).toBe("9999");

    localStorage.clear();
    localStorage.setItem(L_CTR, "412");
    localStorage.setItem(`${LS}detCounter.${ENC}.sat.00ffab12`, "500");
    migrateCashu();
    expect(localStorage.getItem(`${LS}detCounter.${ENC}.sat.00ffab12`)).toBe(
      "500",
    );
    localStorage.clear();
    localStorage.setItem(
      "linky.local.pendingTopupQuote.v1.o",
      JSON.stringify({ ...topup, unit: null }),
    );
    migrateCashu();
    expect(
      JSON.parse(localStorage.getItem(`${LS}pendingTopup.${ENC}.qX`) ?? ""),
    ).toMatchObject({ unit: "sat", keysetId: "00" });
  });

  it("enforces leases, wallet-work guard, and wipes only seed-bound keys", async () => {
    const run = Effect.runPromise;
    const noG = () => Promise.resolve(() => {});
    const fakeLocks = (): LeaseLocks => {
      const held = new Set<string>();
      return {
        request: async (name, _o, cb) => {
          await Promise.resolve();
          if (held.has(name)) return cb(null);
          held.add(name);
          try {
            await cb({ name, mode: "exclusive" });
          } finally {
            held.delete(name);
          }
        },
      };
    };
    vi.useFakeTimers();
    for (const locks of [fakeLocks(), null]) {
      localStorage.clear();
      const [a, b] = [makeStore(locks, noG), makeStore(locks, noG)];
      await run(a.set("linkshu.lock", "v"));
      const l = await run(a.tryAcquireLease("linkshu.lock", 1_000));
      if (!l) throw new Error("no lease");
      expect(await run(a.get("linkshu.lock"))).toBe("v");
      await vi.advanceTimersByTimeAsync(800);
      await run(a.renewLease("linkshu.lock", l, 1_000));
      await vi.advanceTimersByTimeAsync(800);
      expect(await run(b.tryAcquireLease("linkshu.lock", 1_000))).toBeNull();
      const oth = await run(a.tryAcquireLease("linkshu.other", 60_000));
      if (!oth) throw new Error("no other");
      await run(a.releaseLease("linkshu.lock", oth));
      expect(await run(b.tryAcquireLease("linkshu.lock", 60_000))).toBeNull();
      await run(a.releaseLease("linkshu.lock", l));
      expect(
        await run(b.tryAcquireLease("linkshu.lock", 60_000)),
      ).not.toBeNull();
    }
    vi.useRealTimers();

    let guards = 0;
    const st = makeStore(
      fakeLocks(),
      async () => ((guards += 1), () => (guards -= 1)),
    );
    const l = await run(st.tryAcquireLease("k", 60_000));
    if (!l) throw new Error("no lease");
    expect([guards, await run(st.tryAcquireLease("k", 60_000))]).toEqual([
      1,
      null,
    ]);
    await run(st.releaseLease("k", l));
    expect(guards).toBe(0);
    expect(
      await run(
        makeStore(fakeLocks(), () =>
          Promise.reject(new Error("wipe")),
        ).tryAcquireLease("k", 60_000),
      ),
    ).toBeNull();

    localStorage.clear();
    const seedBound = [
      `${LS}detCounter.${ENC}.sat.00ff`,
      `${LS}detCounterLock.${ENC}.sat.00ff`,
      `${LS}restoreCursor.${ENC}.sat.00ff`,
      `linky.cashu.detCounter.v1:${ENC}:sat:00ff`,
    ];
    const kept = [
      `${LS}seenMints.${ENC}`,
      `${LS}seenKeysets.${ENC}.sat.00ff`,
      "linky.lang",
    ];
    for (const k of [...seedBound, ...kept]) localStorage.setItem(k, "42");
    await wipeLinkshuSeedBoundState(
      testPlatformPorts().wallet,
      "legal winner thank year wave sausage worth useful legal winner thank yellow",
    );
    expect(seedBound.map((k) => localStorage.getItem(k))).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(kept.map((k) => localStorage.getItem(k))).toEqual([
      "42",
      "42",
      "42",
    ]);
  });
});
