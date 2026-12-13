import { expect, type Page } from "@playwright/test";
import * as h from "./helpers";

const msgs = (p: Page) => h.tid(p, "chat-message");
const rxns = (p: Page) => h.tid(p, "message-reactions").getByRole("button");

h.test(
  "chat reaches a peer, edit and reaction survive reload with the service worker active",
  async ({ bootAccount: boot }, info) => {
    const rmErrs: string[] = [];
    const [a, b] = await h.pair(boot, "sender", "receiver", {
      serviceWorkers: "allow",
      assets: false,
      swReady: true,
      setup: async (p) => {
        p.on("console", (m) => {
          if (m.text().includes("reaction removal write failed"))
            rmErrs.push(m.text());
        });
        await p.addInitScript(() =>
          localStorage.setItem("linky.seen_receipts_enabled_at_sec.v1", "1"),
        );
      },
    });
    const [ap, bp] = [a.page, b.page];
    await h.chat(ap, "Audit smoke original");
    await h.hasBubble(bp, "Audit smoke original");
    const outMsg = h.shown(h.msgDir(ap, "out"));
    await h.attr(outMsg, "data-seen", "true");
    const t0 = h.nowSec();
    await expect.poll(h.nowSec).toBeGreaterThan(t0);
    await msgs(ap)
      .filter({ hasText: "Audit smoke original" })
      .getByTestId("chat-bubble")
      .click({ button: "right" });
    await h.msgAct(ap, "Edit").click();
    await h.chat(ap, "Audit smoke edited");
    await h.has(msgs(bp).filter({ hasText: "Audit smoke edited" }), "edited");
    await h.attr(outMsg, "data-seen", "true");
    await msgs(bp)
      .filter({ hasText: "Audit smoke edited" })
      .getByTestId("chat-bubble")
      .click({ button: "right" });
    await b.context.setOffline(true);
    await h.tap(bp, "👍");
    await h.see(rxns(bp).filter({ hasText: "👍" }));
    await expect
      .poll(async () => (await h.ls(bp, "linky.outbox")) ?? "")
      .toContain('"reaction"');
    await bp.reload();
    await b.context.setOffline(false);
    await h.see(rxns(ap).filter({ hasText: "👍" }));
    await h.see(msgs(bp).filter({ hasText: "Audit smoke edited" }));
    await h.see(rxns(bp).filter({ hasText: "👍" }));
    await h.snap(info, "chat after reload", bp);
    await rxns(bp).filter({ hasText: "👍" }).click();
    for (const d of [a, b]) await h.cnt(rxns(d.page), 0);
    expect(rmErrs).toEqual([]);
    for (const d of [a, b]) {
      await d.page.reload();
      await h.see(msgs(d.page).filter({ hasText: "Audit smoke edited" }));
      await h.cnt(rxns(d.page), 0);
    }
    expect(rmErrs).toEqual([]);
    const unbroken = "x".repeat(300);
    await h.chat(ap, unbroken);
    await h.hasBubble(bp, unbroken);
    const log = h.visible(bp, "chat-messages");
    expect(
      await log.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
    await bp.reload();
    await h.hasBubble(bp, unbroken);
    await h.be(
      () =>
        log.evaluate((list) => {
          const ms = list.querySelectorAll('[data-testid="chat-message"]');
          const last = ms[ms.length - 1];
          if (!last) return false;
          const [vr, mr] = [
            list.getBoundingClientRect(),
            last.getBoundingClientRect(),
          ];
          return mr.top >= vr.top && mr.bottom <= vr.bottom;
        }),
      true,
    );
    const top = await h
      .visible(bp, "chat-input")
      .evaluate((el) => el.getBoundingClientRect().top);
    const bot = await log.evaluate((el) => el.getBoundingClientRect().bottom);
    expect(Math.abs(bot - top)).toBeLessThanOrEqual(1);
    for (const d of [a, b])
      await h.be(
        () => d.page.evaluate(() => navigator.serviceWorker.controller?.state),
        "activated",
      );
  },
);
