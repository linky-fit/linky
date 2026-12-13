import type { Page } from "@playwright/test";
import * as h from "./helpers";

h.test.use({ actionTimeout: 20_000 });
const openBlocked = async (p: Page) => {
  await h.open(p, "settings");
  await p.getByText("Blocked", { exact: true }).click();
};

h.test(
  "blocks a deleted contact from the toast and unblocks it in Settings, on both devices of the seed",
  async ({ bootAccount: boot }) => {
    const [dave, hynek] = await Promise.all([h.mkId(), h.mkId()]);
    const hynekPub = h.npubToHex(hynek.npub);
    const opts = {
      identity: dave,
      waitInbox: true,
      waitReady: false,
      singleLoad: true,
    };
    const [d1, d2] = await Promise.all([
      boot("dave", opts),
      boot("dave-2", opts),
    ]);
    const card = (p: Page) => h.contactRow(p, { npub: hynek.npub });
    const blocked = (p: Page) => p.getByTestId(`blocked-${hynekPub}`);
    const cid = await h.addC(d1.page, hynek.npub);
    await h.open(d2.page, "contacts");
    await h.see(card(d2.page), 30_000);
    await openBlocked(d2.page);
    await h.see(d2.page.getByText("You haven't blocked anyone."));
    await h.open(d1.page, `contact/${cid}/edit`);
    await d1.page
      .getByRole("banner")
      .getByRole("button", { name: "Delete contact", exact: true })
      .click();
    await h.at(d1.page, "contacts");
    await h.tap(d1.page, "Block");
    await h.see(d1.page.getByText("Contact blocked."));
    await h.waitForMuteListOnRelay(dave.npub, hynekPub);
    const afterDel = () => h.nowSec() + 2;
    await h.see(blocked(d2.page));
    await h.sendDirectMessage(
      hynek.nsec,
      dave.npub,
      "While blocked",
      afterDel(),
    );
    await openBlocked(d1.page);
    await h.see(blocked(d1.page));
    await blocked(d2.page)
      .getByRole("button", { name: "Unblock", exact: true })
      .click();
    await h.cnt(blocked(d2.page), 0);
    await h.waitForMuteListOnRelay(dave.npub, hynekPub, false);
    await h.cnt(blocked(d1.page), 0);
    await h.see(d1.page.getByText("You haven't blocked anyone."));
    await h.sendDirectMessage(hynek.nsec, dave.npub, "Hi again", afterDel());
    for (const p of [d1.page, d2.page]) {
      await h.open(p, "contacts");
      await h.see(card(p));
      await card(p).click();
      const bs = p.getByTestId("chat-bubble");
      await h.see(bs.filter({ hasText: "Hi again" }));
      await h.cnt(bs.filter({ hasText: "While blocked" }), 0);
    }
  },
);
