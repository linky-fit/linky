import { expect, test } from "@playwright/test";
import * as h from "./helpers";

test("two tabs racing for one wallet lease never both hold it", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  try {
    const tabs = await Promise.all([ctx.newPage(), ctx.newPage()]);
    for (const tab of tabs) {
      await tab.goto("/");
      await h.be(
        () => tab.evaluate(() => window.__linkyE2E !== undefined),
        true,
      );
    }
    const doubleClaims: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      const key = `linkshu.e2e.race.${round}`;
      const at = Date.now() + 300;
      const leases = await Promise.all(
        tabs.map((tab) =>
          tab.evaluate(
            ({ key, at }) => {
              while (Date.now() < at) {
                // Spin so both tabs claim within the same millisecond.
              }
              return window.__linkyE2E!.tryAcquireLease(key, 60_000);
            },
            { key, at },
          ),
        ),
      );
      const winners = leases.filter((l) => l !== null).length;
      expect(winners, `round ${round}`).toBeGreaterThan(0);
      if (winners > 1) doubleClaims.push(round);
    }
    expect(doubleClaims, "rounds both tabs won").toEqual([]);
  } finally {
    await ctx.close();
  }
});
