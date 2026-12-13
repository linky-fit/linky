import { expect } from "@playwright/test";
import { mnemonicToSeedSync } from "@scure/bip39";
import {
  Bip39Seed,
  Receive,
  ReceiveDraft,
  runLinkshu,
} from "@linky-fit/linkshu";
import { Effect } from "effect";
import { fundToken } from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";

h.test(
  "restored Cashu funds sync to an open second device and survive an owner rotation",
  async ({ bootAccount: boot }) => {
    const id = await h.mkId();
    const opts = {
      identity: id,
      assets: false,
      serviceWorkers: "allow" as const,
    };
    const [src, second] = await Promise.all([
      boot("restore", opts),
      boot("synced", opts),
    ]);
    const devs = [src, second];
    for (const d of devs) await h.eqBal(d.page, 0);
    const restores: string[] = [];
    second.page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/v1/restore")
        restores.push(req.url());
    });
    const token = await fundToken(32);
    const receipt = await runLinkshu(
      { bip39Seed: Bip39Seed.make(mnemonicToSeedSync(id.cashuMnemonic)) },
      Effect.gen(function* () {
        return yield* (yield* Receive).receive(
          new ReceiveDraft({ text: token }),
        );
      }),
    );
    expect(receipt.amount).toBe(31);
    for (const d of devs) expect(await h.bal(d.page)).toBe(0);
    const restored = receipt.amount - 1;
    await h.open(src.page, "wallet/tokens");
    await h.tap(src.page, "Look for missing tokens");
    await h.see(h.txt(src.page, "Recovered 30 sat into fresh proofs."), 60_000);
    await h.open(src.page, "wallet");
    for (const d of devs) await h.eqBal(d.page, restored);
    let expectedBal = restored;
    for (const [index, amount] of [
      [1, 64],
      [2, 32],
    ] as const) {
      await h.open(src.page, "evolu-current-data");
      await h.tap(src.page, "Rotate cashu shard");
      for (const d of devs)
        await h.be(() => h.shardIndex(d.page, "cashu"), index);
      await h.topUp(src.page, amount);
      expectedBal += amount;
      for (const d of devs) await h.eqBal(d.page, expectedBal);
      await h.open(src.page, "evolu-current-data");
      const tbl = src.page.getByRole("table").filter({
        has: src.page.getByRole("columnheader", {
          name: "quoteId",
          exact: true,
        }),
      });
      const rows = tbl
        .getByRole("row")
        .filter({ has: src.page.getByRole("cell") });
      await h.cnt(rows, index);
      const col = (
        await tbl.getByRole("columnheader").allTextContents()
      ).indexOf("ownerId");
      expect(col).toBeGreaterThanOrEqual(0);
      const owners = await Promise.all(
        (await rows.all()).map((r) =>
          r.getByRole("cell").nth(col).textContent(),
        ),
      );
      expect(new Set(owners).size).toBe(index);
      await h.open(src.page, "wallet");
    }
    for (const d of devs) {
      await h.reload(d.page);
      await h.eqBal(d.page, expectedBal);
    }
    expect(restores).toEqual([]);
  },
);
