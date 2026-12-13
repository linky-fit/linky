import { expect } from "@playwright/test";
import { mintUrl } from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";
import { fetchActiveSatKeysetId } from "./helpers/heavyAccount";

const LAST_KEY = "linky.lastAcceptedCashuToken.v1";
const enc = encodeURIComponent;
const sc = (ks: string, sep: ":" | ".") =>
  [mintUrl, "sat", ks].map(enc).join(sep);
const lsK = (p: string) => `linky.linkshu.value.linkshu.${p}`;
const legK = (ks: string) => ({
  counter: `linky.cashu.detCounter.v1:${sc(ks, ":")}`,
  cursor: `linky.cashu.restoreCursor.v1:${sc(ks, ":")}`,
  lock: `linky.cashu.detCounterLock.v1:${sc(ks, ":")}`,
  seenMints: "linky.cashu.seenMints.v1.legacyOwnerId",
  topup: "linky.local.pendingTopupQuote.v1.legacyOwnerId",
  topupBad: "linky.local.pendingTopupQuote.v1.quote1",
  swap: "linky.local.pendingAutoswapClaim.v1.legacyOwnerId",
  topupDone: "linky.topup.claimed.v1.quote1",
  swapDone: "linky.autoswap.claimed.v1.claim1",
});

h.test(
  "legacy cashu storage migrates and the wallet keeps working",
  async ({ bootAccount: boot }) => {
    const ks = await fetchActiveSatKeysetId(mintUrl);
    const [leg, dec] = [legK(ks), legK("00decoy")];
    const [topupQ, swapQ] = await Promise.all([
      h.mintQuote(mintUrl, 53),
      h.mintQuote(mintUrl, 21),
    ]);
    const rec = (amount: number, q: { request: string; quote: string }) => ({
      amount,
      createdAtMs: Date.now(),
      invoice: q.request,
      mintUrl,
      quote: q.quote,
      unit: "sat",
    });
    const { page: p } = await boot("M", {
      setup: (pg) =>
        h.seedStorageOnce(pg, "linky.test.legacy-storage-seeded", {
          [leg.counter]: "7",
          [leg.cursor]: "5",
          [dec.counter]: "3",
          [dec.cursor]: "2",
          [leg.lock]: String(Date.now()),
          [leg.seenMints]: JSON.stringify([mintUrl]),
          [leg.topup]: JSON.stringify(rec(53, topupQ)),
          [leg.topupBad]: JSON.stringify({ quoteId: "quote1" }),
          [leg.swap]: JSON.stringify([rec(21, swapQ)]),
          [leg.topupDone]: "1",
          [leg.swapDone]: "1",
          [LAST_KEY]: "",
        }),
    });
    await h.be(
      () => h.ls(p, "linky.linkshu_storage_migration_v1"),
      "1",
      60_000,
    );
    const checks: Array<[string, string | null]> = [
      [lsK(`detCounter.${sc("00decoy", ".")}`), "3"],
      [lsK(`restoreCursor.${sc("00decoy", ".")}`), "2"],
      [dec.counter, null],
      [dec.cursor, null],
      [lsK(`restoreCursor.${sc(ks, ".")}`), "5"],
      [lsK(`seenMints.${enc(mintUrl)}`), mintUrl],
      [leg.seenMints, JSON.stringify([mintUrl])],
    ];
    for (const [k, v] of checks) expect(await h.ls(p, k)).toBe(v);
    expect(
      Number(await h.ls(p, lsK(`detCounter.${sc(ks, ".")}`))),
    ).toBeGreaterThanOrEqual(7);
    for (const [name, k] of Object.entries(leg))
      if (name !== "seenMints") expect(await h.ls(p, k), k).toBeNull();
    await h.be(() => h.ls(p, LAST_KEY), null, 60_000);
    expect(
      await p.evaluate(() =>
        Object.keys(localStorage).filter(
          (k) =>
            k.startsWith("linky.linkshu.value.linkshu.pendingTopup.") &&
            k.endsWith(".quote1"),
        ),
      ),
    ).toEqual([]);
    await h.poll(() => h.bal(p)).toBeGreaterThanOrEqual(74);
    await h.be(
      () => h.ls(p, lsK(`pendingTopup.${enc(mintUrl)}.${enc(topupQ.quote)}`)),
      null,
      60_000,
    );
    await h.be(
      () =>
        h.ls(
          p,
          lsK(`pendingAutoswapClaim.${enc(mintUrl)}.${enc(swapQ.quote)}`),
        ),
      null,
      60_000,
    );
  },
);
