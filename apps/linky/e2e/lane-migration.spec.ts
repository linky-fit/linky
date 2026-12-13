import { expect } from "@playwright/test";
import type { OwnerRole } from "@linky-fit/identity";
import { deriveEvoluOwnerMnemonicFromSlip39 as laneM } from "@linky-fit/linky-core/utils/slip39Nostr";
import { mintUrl } from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";

const DONE = "linky.laneMigration.done.v1";
const PUB = "ab".repeat(32);
const T = 1_700_000_000;
h.test.use({ actionTimeout: 20_000 });
const lanes = (
  id: h.SeedIdentity,
  xs: ReadonlyArray<readonly [OwnerRole, number]>,
) =>
  Promise.all(
    xs.map(async ([r, i]) => {
      const m = await laneM(id.share, r, i);
      if (!m) throw new Error(`no mnemonic for ${r}-${i}`);
      return m;
    }),
  );
const names = (p: Parameters<typeof h.col>[0]) =>
  h.col(p, "contacts", "contact", "name").then((xs) => xs.map(String).sort());

h.test(
  "owner lanes migrate into shards, a fresh device reads them from the relay, and a later lane write is re-ingested",
  async ({ bootAccount: boot }, info) => {
    const [id, peer] = await Promise.all([h.mkId(), h.mkId()]);
    const src = await boot("migrated", { identity: id });
    const p = src.page;
    const r = (s: string, t: string, pg = p) => h.rows(pg, s, t);
    const ms = await lanes(id, [
      ["contacts", 0],
      ["contacts", 1],
      ["messages", 0],
      ["messages", 1],
      ["cashu", 0],
      ["transactions", 0],
      ["identity", 0],
    ]);
    const own = await h.useOwners(p, ms);
    const [cA, cB] = await p.evaluate(
      async ([own, mint, npub, nsec, myNpub, pub, t]) => {
        const e = __linkyE2E!;
        const [c0, c1, m0, m1, cashu0, tx0, idOwn] = own;
        const [app, a, b] = [e.appOwnerId(), e.createId(), e.createId()];
        const mv = JSON.stringify({
          index: 1,
          baseline: 0,
          rotatedAtMs: Date.now(),
        });
        const put = (tbl: string, row: Record<string, unknown>, o: string) =>
          e.upsert(tbl, { id: e.createId(), ...row }, o);
        await put("ownerMeta", { scope: "contacts", value: mv }, app);
        await put("ownerMeta", { scope: "messages", value: mv }, app);
        await put(
          "contact",
          {
            id: a,
            name: "Lane zero",
            npub,
            chatLastSeenAtSec: t + 100,
            archivedAtSec: t + 200,
          },
          c0,
        );
        await put("contact", { id: b, name: "Lane one" }, c1);
        await put(
          "nostrMessage",
          {
            contactId: a,
            direction: "in",
            content: "Hello from lane zero",
            wrapId: "wrap-lane-0",
            rumorId: "rumor-lane-0",
            pubkey: pub,
            createdAtSec: t,
          },
          m0,
        );
        await put(
          "nostrMessage",
          {
            contactId: b,
            direction: "out",
            content: "Hello from lane one",
            wrapId: "wrap-lane-1",
            createdAtSec: t + 10,
          },
          m1,
        );
        await put(
          "nostrReaction",
          {
            messageId: "rumor-lane-0",
            reactorPubkey: pub,
            emoji: "🔥",
            createdAtSec: t + 20,
            wrapId: "wrap-reaction",
          },
          m1,
        );
        await put(
          "cashuProof",
          {
            mint,
            unit: "sat",
            keysetId: "00lanezero",
            amount: 8,
            secret: "secret-lane-zero",
            c: `02${pub}`,
            state: "spent",
          },
          cashu0,
        );
        await put(
          "transaction",
          {
            createdAtSec: t,
            direction: "in",
            status: "ok",
            amount: 21,
            category: "contacts",
          },
          tx0,
        );
        await put(
          "nostrIdentity",
          { nsec, npub: myNpub, source: "derived" },
          idOwn,
        );
        localStorage.removeItem("linky.laneMigration.done.v1");
        return [a, b] as const;
      },
      [own, mintUrl, peer.npub, id.nsec, id.npub, PUB, T] as const,
    );
    await h.reload(p);
    await h.be(() => h.ls(p, DONE), "1");
    const contacts = await r("contacts", "contact");
    expect(contacts.map((x) => String(x.name)).sort()).toEqual([
      "Lane one",
      "Lane zero",
    ]);
    expect(contacts.find((x) => x.id === cA)).toMatchObject({
      chatLastSeenAtSec: null,
      archivedAtSec: T + 200,
    });
    const [convA, convB] = await p.evaluate(
      (xs) => xs.map((x) => __linkyE2E!.directConversationIdFor(x)),
      [cA, cB],
    );
    const convs = await r("messages", "conversation");
    expect(convs.find((x) => x.id === convA)).toMatchObject({
      kind: "direct",
      contactId: cA,
      lastSeenAtSec: T + 100,
      archivedAtSec: T + 200,
    });
    expect(convs.find((x) => x.id === convB)).toMatchObject({
      contactId: cB,
      lastSeenAtSec: null,
    });
    expect(
      (await r("messages", "message"))
        .map((x) => [x.content, x.conversationId])
        .sort(),
    ).toEqual([
      ["Hello from lane one", convB],
      ["Hello from lane zero", convA],
    ]);
    const one = async (s: string, t: string, exp: Record<string, unknown>) => {
      const xs = await r(s, t);
      expect(xs).toHaveLength(1);
      expect(xs[0]).toMatchObject(exp);
    };
    await one("messages", "reaction", {
      messageId: "rumor-lane-0",
      conversationId: convA,
    });
    expect(await h.col(p, "cashu", "cashuProof", "secret")).toEqual([
      "secret-lane-zero",
    ]);
    await one("transactions", "transaction", {
      amount: 21,
      method: "cashu_chat",
    });
    await one("identity", "nostrIdentity", {
      id: await p.evaluate(() => __linkyE2E!.activeNostrIdentityId),
      nsec: id.nsec,
    });
    expect(await r("meta", "shardPointer")).toEqual([]);
    expect(
      (await h.col(p, "meta", "setting", "key")).includes(
        "laneMigration.cutoffMs",
      ),
    ).toBe(false);
    const { page: fp } = await boot("fresh", { identity: id });
    await h.eq(() => names(fp), ["Lane one", "Lane zero"], 60_000);
    await h.be(() => r("messages", "message", fp).then((x) => x.length), 2);
    await h.eq(
      () => h.col(fp, "cashu", "cashuProof", "secret"),
      ["secret-lane-zero"],
    );
    await h.eq(
      () => h.col(fp, "transactions", "transaction", "method"),
      ["cashu_chat"],
    );
    await h.snap(info, "shards on fresh", fp);
    await h.useOwners(p, await lanes(id, [["contacts", 1]]));
    await h.put(p, "contact", { name: "Written by an old version" }, own[1]!);
    await h.reload(p);
    await h.eq(
      () => names(p),
      ["Lane one", "Lane zero", "Written by an old version"],
    );
    await h.be(
      () => r("contacts", "contact", fp).then((x) => x.length),
      3,
      60_000,
    );
    await src.context.close();
    const wr = await boot("legacy writer", {
      login: h.setRandomIdentityStorage,
    });
    const [meta, c2] = await h.useOwners(wr.page, [
      id.evoluMnemonic,
      ...(await lanes(id, [["contacts", 2]])),
    ]);
    await h.put(
      wr.page,
      "ownerMeta",
      { scope: "contacts", value: JSON.stringify({ index: 2 }) },
      meta,
    );
    await h.put(wr.page, "contact", { name: "Late legacy lane two" }, c2);
    await h.eq(
      () => names(fp),
      [
        "Lane one",
        "Lane zero",
        "Late legacy lane two",
        "Written by an old version",
      ],
      60_000,
    );
  },
);
