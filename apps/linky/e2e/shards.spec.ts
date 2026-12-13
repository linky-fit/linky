import { expect, type Page } from "@playwright/test";
import * as h from "./helpers";

h.test.use({ actionTimeout: 20_000 });
const readRows = async (p: Page) => {
  const row = h.tid(p, "evoluData");
  await h.has(row, /\d+ rows/);
  return Number((await row.innerText()).match(/(\d+) rows/)?.[1]);
};
const rotate = async (p: Page, s: string) => (
  await h.open(p, "evolu-current-data"),
  h.tap(p, `Rotate ${s} shard`)
);
const checkTx = async (p: Page, n: number) => (
  await h.open(p, "wallet/history"),
  h.cnt(h.tid(p, "transaction-card"), n)
);

h.test(
  "shard rotations keep old rows, copy edited rows forward, sync new writes, and forget old message shards on a fresh device",
  async ({ bootAccount: boot }, info) => {
    const [id, peer] = await Promise.all([h.mkId(), h.mkId()]);
    const [src, fol] = await Promise.all([
      boot("source", { identity: id }),
      boot("follower", { identity: id }),
    ]);
    const [sp, fp] = [src.page, fol.page];
    const devs = [src, fol];
    await h.open(fp, "evolu-servers");
    const initRows = await readRows(fp);
    const cid = await h.addC(sp, peer.npub);
    await h.chat(sp, "Before shard rotation");
    await h.chat(sp, "Also before rotation");
    await h.open(fp, `chat/${cid}`);
    for (const t of ["Before shard rotation", "Also before rotation"])
      await h.hasBubble(fp, t);
    await h.open(fp, "evolu-servers");
    await expect.poll(() => readRows(fp)).toBeGreaterThan(initRows);
    for (const d of devs) await h.expectSingleLoad(d.page, d.label);
    for (const d of devs) {
      const o0 = await h.shardOwnerId(d.page, "messages", 0);
      await h.eq(
        async () =>
          (await h.rows(d.page, "messages", "message"))
            .filter((r) => r.ownerId === o0 && r.status === "sent")
            .map((r) => r.content)
            .sort(),
        ["Also before rotation", "Before shard rotation"],
      );
    }
    await h.fund(sp, 32);
    for (const d of devs) await checkTx(d.page, 1);
    for (const s of ["contacts", "messages", "transactions", "cashu"]) {
      await rotate(sp, s);
      for (const d of devs) await h.be(() => h.shardIndex(d.page, s), 1);
    }
    await h.open(sp, `contact/${cid}/edit`);
    await h
      .shown(sp.getByRole("textbox", { name: "Name", exact: true }))
      .fill("Updated after rotation");
    await h.tap(sp, "Save changes");
    const c1 = await h.shardOwnerId(fp, "contacts", 1);
    await h.eq(
      async () => {
        const r = (await h.rows(fp, "contacts", "contact")).find(
          (x) => x.id === cid,
        );
        return r ? { name: r.name, ownerId: r.ownerId } : null;
      },
      { name: "Updated after rotation", ownerId: c1 },
    );
    await h.addC(sp, (await h.mkId()).npub);
    await h.ctab(fp, 2);
    await h.open(sp, `chat/${cid}`);
    await h.chat(sp, "After shard rotation");
    await h.topUp(sp, 16);
    await h.eqBal(sp, 48);
    for (const d of devs) {
      await checkTx(d.page, 2);
      await d.page.reload();
      await h.ctab(d.page, 2);
      await h.open(d.page, `chat/${cid}`);
      for (const t of [
        "Before shard rotation",
        "Also before rotation",
        "After shard rotation",
      ])
        await h.hasBubble(d.page, t);
      await checkTx(d.page, 2);
    }
    await h.open(sp, `chat/${cid}`);
    await h
      .bubbles(sp)
      .filter({ hasText: "Before shard rotation" })
      .click({ button: "right" });
    await h
      .dlg(sp, "Message actions")
      .getByRole("button", { name: "Edit", exact: true })
      .click();
    await h.visible(sp, "chat-input").fill("Before shard rotation, edited");
    await h.tap(sp, "Save");
    const m1 = await h.shardOwnerId(fp, "messages", 1);
    await h.eq(
      async () => {
        const r = (await h.rows(fp, "messages", "message")).find(
          (x) => x.content === "Before shard rotation, edited",
        );
        return r ? { isEdited: r.isEdited, ownerId: r.ownerId } : null;
      },
      { isEdited: "1", ownerId: m1 },
    );
    await h.open(fp, `chat/${cid}`);
    await h.has(
      h.bubbles(fp).filter({ hasText: "Before shard rotation, edited" }),
      "edited",
    );
    for (const idx of [2, 3, 4]) {
      await rotate(sp, "messages");
      for (const d of devs)
        await h.be(() => h.shardIndex(d.page, "messages"), idx);
    }
    const m0 = await h.shardOwnerId(sp, "messages", 0);
    expect(await sp.evaluate(() => __linkyE2E!.forget())).toEqual([
      { scope: "messages", index: 0 },
    ]);
    expect(await h.syncOwnerIds(sp)).not.toContain(m0);
    const { page: np } = await boot("fresh", { identity: id });
    await h.eq(
      async () => (await h.col(np, "messages", "message", "content")).sort(),
      ["After shard rotation", "Before shard rotation, edited"],
    );
    expect(await h.syncOwnerIds(np)).not.toContain(m0);
    await h.ctab(np, 2);
    await h.open(np, `chat/${cid}`);
    for (const t of ["After shard rotation", "Before shard rotation, edited"])
      await h.hasBubble(np, t);
    await h.cnt(h.bubbles(np).filter({ hasText: "Also before rotation" }), 0);
    await checkTx(np, 2);
    await h.wBal(np, 48);
    await h.snap(info, "fresh device", np);
  },
);
