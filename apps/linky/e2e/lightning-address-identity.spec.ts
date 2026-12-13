import { expect, type Page } from "@playwright/test";
import { targetMintUrl } from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";

const HOST = "pay.test";
const liveContacts = async (p: Page) =>
  (await h.rows(p, "contacts", "contact")).filter((r) => r.isDeleted !== 1);
const findContact = async (p: Page, id: string) =>
  (await liveContacts(p)).find((r) => r.id === id);

h.test(
  "a copied address neither takes over a contact nor receives its payments, and an address-only contact is paid over Lightning",
  async ({ bootAccount: boot }) => {
    h.test.setTimeout(240_000);
    const [aliceAddr, bobAddr] = [`alice@${HOST}`, `bob@${HOST}`];
    const invoiced: string[] = [];
    const openDev = (label: string) =>
      boot(label, {
        waitInbox: true,
        setup: (_p, ctx) =>
          h.stubLnurl(ctx, HOST, targetMintUrl, (u) => invoiced.push(u)),
      });
    const [victim, alice, attacker] = await Promise.all([
      openDev("victim"),
      openDev("alice"),
      openDev("attacker"),
    ]);
    const vp = victim.page;
    await h.pubRelay(alice.identity.nsec, {
      content: JSON.stringify({ lud16: aliceAddr, name: "Alice" }),
      kind: 0,
      tags: [],
    });
    await h.fund(vp, 100);
    const aliceId = await h.addC(vp, alice.identity.npub);
    await h.be(
      async () => (await findContact(vp, aliceId))?.lnAddress,
      aliceAddr,
      30_000,
    );
    const before = new Set((await liveContacts(vp)).map((r) => r.id));
    await h.addLnContact(vp, bobAddr, "Bob");
    let bobId = "";
    await expect
      .poll(
        async () =>
          (bobId = String(
            (await liveContacts(vp)).find(
              (r) => !before.has(r.id) && r.name === "Bob",
            )?.id ?? "",
          )),
      )
      .not.toBe("");
    await h.addC(alice.page, victim.identity.npub);
    await h.addC(attacker.page, victim.identity.npub);
    const copyWrite = async (who: h.SeedIdentity, addr: string, n: number) => {
      await h.pubRelay(who.nsec, {
        content: JSON.stringify({ lud16: addr, name: "Mallory" }),
        kind: 0,
        tags: [],
      });
      await h.sendDirectMessage(who.nsec, victim.identity.npub, "Hi, it's me");
      await h.open(vp, "contacts");
      await h.cnt(h.unknownContactRows(vp), n, 30_000);
    };
    await copyWrite(attacker.identity, aliceAddr, 1);
    const aliceRow = await findContact(vp, aliceId);
    expect(aliceRow?.npub).toBe(alice.identity.npub);
    expect(aliceRow?.name).toBe("Alice");
    await copyWrite(await h.mkId(), bobAddr, 2);
    expect((await findContact(vp, bobId))?.npub ?? null).toBeNull();
    await h.open(vp, `contact/${encodeURIComponent(aliceId)}/pay`);
    await h.typeAmount(vp, 10);
    await h.visible(vp, "pay-send").click();
    await h.open(alice.page, "wallet");
    await h.poll(() => h.bal(alice.page)).toBeGreaterThan(0);
    await h.open(attacker.page, "wallet");
    expect(await h.bal(attacker.page)).toBe(0);
    await h.open(vp, `contact/${encodeURIComponent(bobId)}/pay`);
    await h.typeAmount(vp, 10);
    await h.visible(vp, "pay-send").click();
    await h.at(vp, "payln");
    await h.see(h.txt(vp, "Bob"));
    await h.tap(vp, "Pay");
    await h.eq(() => invoiced, ["bob"]);
    await h.open(vp, "wallet");
    await expect.poll(() => h.bal(vp)).toBeLessThanOrEqual(80);
  },
);
