import { expect, type Page } from "@playwright/test";
import { mintUrl } from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";
import { EVOLU_RELAY_URL } from "./helpers/stack";

declare global {
  interface Window {
    __receiveStatuses?: string[];
  }
}
const SATS = [10, 7, 5] as const;

h.test(
  "a seed restore does not re-accept chat tokens the old device received",
  async ({ bootAccount: boot }) => {
    const [a, b] = await h.pair(boot);
    await h.open(a.page, "wallet");
    await h.fund(a.page, 100);
    let rx = 0;
    for (const sat of SATS) {
      await h.sendTokenInChat(a.page, sat);
      rx += sat;
      await h.open(b.page, "wallet");
      await h.poll(() => h.bal(b.page)).toBeGreaterThanOrEqual(rx - 6);
    }
    const bBal = await h.bal(b.page);
    await b.context.close();
    const openReplayed = async (p: Page) => {
      await h.open(p, "wallet");
      await h.waitForNetworkReady(p);
      await h.open(p, "contacts");
      await h.cnt(h.cards(p), 1, 60_000);
    };
    const bootRestored = async (label: string) => {
      const [calls, answers]: [string[], string[]] = [[], []];
      const dev = await boot(label, {
        identity: b.identity,
        goto: false,
        setup: async (p) => {
          await p.addInitScript(() => {
            const seen: string[] = [];
            window.__receiveStatuses = seen;
            new MutationObserver(() => {
              for (const l of (document.body?.innerText ?? "").split("\n"))
                if (
                  /Accepting token|Failed to accept token|already have this Cashu token|mint is unreachable/.test(
                    l,
                  ) &&
                  !seen.includes(l)
                )
                  seen.push(l);
            }).observe(document, {
              characterData: true,
              childList: true,
              subtree: true,
            });
          });
          await h.seedStorageOnce(
            p,
            "e2e.evolu-released",
            {
              "linky.evoluServers.disabled.v1": JSON.stringify([
                EVOLU_RELAY_URL,
              ]),
            },
            false,
          );
          p.on("request", (req) => calls.push(new URL(req.url()).pathname));
          p.on("response", (res) => {
            const path = new URL(res.url()).pathname;
            if (path === "/v1/checkstate" || path === "/v1/swap")
              answers.push(path);
          });
        },
      });
      const finish = async () => {
        expect(
          await dev.page.evaluate(() => window.__receiveStatuses ?? []),
        ).toEqual([]);
        expect(calls.filter((x) => x === "/v1/swap")).toEqual([]);
        await h.releaseEvoluRelay(dev.page);
        await h.open(dev.page, "wallet");
        await h.waitForNetworkReady(dev.page);
        await h.eqBal(dev.page, bBal);
        await h.eq(
          async () =>
            (await h.opRows(dev.page)).filter(([k]) => k === "receive"),
          SATS.map(() => ["receive", "done"]),
        );
        await dev.context.close();
      };
      return { ...dev, answers, finish };
    };
    const r1 = await bootRestored("B mint down");
    await r1.context.route(`${mintUrl}/**`, (rt) =>
      rt.abort("connectionrefused"),
    );
    await openReplayed(r1.page);
    await h.eq(
      () => h.opRows(r1.page),
      SATS.map(() => ["deferredReceive", "pending"]),
      60_000,
    );
    await r1.context.unroute(`${mintUrl}/**`);
    await r1.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await h.eq(
      () => h.opRows(r1.page),
      SATS.map(() => ["deferredReceive", "failed"]),
      60_000,
    );
    await r1.finish();
    const r2 = await bootRestored("B restored");
    await openReplayed(r2.page);
    await h.poll(() => r2.answers.length).toBeGreaterThanOrEqual(SATS.length);
    // eslint-disable-next-line no-restricted-properties -- proves no replayed token is re-accepted after the mint answers
    await r2.page.waitForTimeout(2_000);
    expect(await h.opRows(r2.page)).toEqual([]);
    await r2.finish();
  },
);
