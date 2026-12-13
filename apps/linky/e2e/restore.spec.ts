import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import { expect, type Page } from "@playwright/test";
import { UNKNOWN_CONTACT_ID_PREFIX } from "@linky-fit/linky-core/utils/constants";
import * as h from "./helpers";

h.test.use({ actionTimeout: 20_000 });
const BACKDATE = 2 * 24 * 60 * 60;
const Y = ["Y one", "Y two", "Y three"] as const;

h.test(
  "a seed restore keeps the account's deleted contact, blocks and history intact",
  async ({ bootAccount: boot }) => {
    const [acct, x, y, z, w, filler] = await Promise.all(
      Array.from({ length: 6 }, h.mkId),
    );
    const npubs = new Map<string, string>();
    const card = (p: Page, id: string) =>
      h.contactRow(p, { npub: npubs.get(id) ?? "" });
    const unk = (id: h.SeedIdentity) => {
      const k = `${UNKNOWN_CONTACT_ID_PREFIX}${h.npubToHex(id.npub)}`;
      npubs.set(k, id.npub);
      return k;
    };
    const add = async (p: Page, id: h.SeedIdentity) => {
      const cid = await h.addC(p, id.npub);
      npubs.set(cid, id.npub);
      return cid;
    };
    const eqB = (p: Page, xs: ReadonlyArray<string>) =>
      expect(h.visible(p, "chat-bubble")).toHaveText(
        [...xs].reverse().map((t) => new RegExp(t)),
      );
    const sendWait = async (p: Page, t: string) => {
      await h.chat(p, t);
      await h.be(
        async () =>
          (await h.col(p, "messages", "message", "content")).includes(t),
        true,
      );
    };
    const delAt = async (p: Page, cid: string) =>
      (await h.rows(p, "contacts", "contact")).find((r) => r.id === cid)
        ?.archivedAtSec ?? null;
    const dots = async (
      p: Page,
      del: string,
      listed: ReadonlyArray<string>,
    ) => {
      await h.open(p, "contacts");
      const out: Record<string, boolean> = {};
      for (const id of listed) {
        await h.see(card(p, id));
        out[id] = (await card(p, id).getAttribute("data-unread")) === "true";
      }
      await h.cnt(card(p, del), 0);
      return out;
    };
    const cursorOf = async (p: Page) => {
      const r = (await h.rows(p, "meta", "setting")).find((s) =>
        String(s.key).startsWith("inboxCursor/"),
      );
      return r === undefined ? null : Number(r.value);
    };
    const heldRelay = await h.startSilentEvoluRelay();
    try {
      const { page: ap } = await boot("A", { identity: acct, waitInbox: true });
      const xId = await add(ap, x);
      await sendWait(ap, "Hi X");
      await h.sendDirectMessage(x.nsec, acct.npub, "Hi from X");
      await h.see(
        ap.getByTestId("chat-bubble").filter({ hasText: "Hi from X" }),
      );
      await h.open(ap, `contact/${xId}/edit`);
      await ap
        .getByRole("banner")
        .getByRole("button", { name: "Delete contact", exact: true })
        .click();
      await expect.poll(() => delAt(ap, xId)).not.toBeNull();
      const deletedAt = await delAt(ap, xId);
      const fillerId = await add(ap, filler);
      for (const i of [1, 2, 3, 4]) {
        await h.open(ap, "evolu-current-data");
        await h.tap(ap, "Rotate messages shard");
        await h.be(() => h.shardIndex(ap, "messages"), i);
        await h.open(ap, `chat/${fillerId}`);
        await sendWait(ap, `Filler ${i}`);
      }
      const yId = await add(ap, y);
      const now = h.nowSec();
      await h.sendDirectMessage(y.nsec, acct.npub, Y[0], now - 2);
      await h.sendDirectMessage(y.nsec, acct.npub, Y[1], now - 1);
      await eqB(ap, Y.slice(0, 2));
      await h.be(
        async () =>
          (await h.rows(ap, "messages", "conversation")).find(
            (r) => r.contactId === yId,
          )?.lastSeenAtSec,
        now - 1,
      );
      await h.open(ap, "contacts");
      await h.sendDirectMessage(y.nsec, acct.npub, Y[2], now + 1);
      await h.attr(card(ap, yId), "data-unread", "true");
      await h.sendDirectMessage(z.nsec, acct.npub, "Hi from Z");
      await h.see(card(ap, unk(z)));
      await h.sendDirectMessage(w.nsec, acct.npub, "Hi from W");
      await card(ap, unk(w)).click();
      await h.tap(ap, "Block");
      await h
        .dlg(ap)
        .getByRole("button", { name: "Block", exact: true })
        .click();
      await h.cnt(card(ap, unk(w)), 0);
      await h.waitForMuteListOnRelay(acct.npub, h.npubToHex(w.npub));
      const listed = [yId, unk(z)];
      const aDots = await dots(ap, xId, listed);
      expect(aDots).toEqual({ [yId]: true, [unk(z)]: true });
      const aPtrs = await h.shardIndexes(ap);
      const forgotten = await h.shardOwnerId(ap, "messages", 0);
      await expect.poll(() => cursorOf(ap)).not.toBeNull();
      const cursor = Number(await cursorOf(ap));
      const awaitKey = `linky.shards.awaitingFirstHydration.${appOwnerFromMnemonic(acct.evoluMnemonic)?.id}`;
      const wraps: string[] = [];
      const b = await boot("B", {
        identity: acct,
        setup: async (p) => {
          await h.seedStorageOnce(p, "restore-marked", { [awaitKey]: "1" });
          await h.holdEvoluRelay(p, heldRelay);
          p.on("websocket", (ws) =>
            ws.on("framesent", ({ payload }) => {
              const f = String(payload);
              if (f.startsWith('["REQ"') && f.includes("1059")) wraps.push(f);
            }),
          );
        },
      });
      const bp = b.page;
      await h.be(heldRelay.hasReceivedRequest, true);
      expect(await h.isHydrated(bp)).toBe(false);
      expect(await h.ls(bp, awaitKey)).toBe("1");
      expect(wraps).toEqual([]);
      for (const [s, t] of [
        ["messages", "conversation"],
        ["messages", "message"],
        ["unknownSenders", "unknownSenderMessage"],
      ] as const)
        expect(await h.rows(bp, s, t)).toEqual([]);
      await h.releaseEvoluRelay(bp);
      await b.waitForInbox();
      expect(await h.isHydrated(bp)).toBe(true);
      expect(await h.ls(bp, awaitKey)).toBeNull();
      expect(await h.syncOwnerIds(bp)).not.toContain(forgotten);
      expect(await delAt(bp, xId)).toBe(deletedAt);
      await h.eq(
        async () =>
          (await h.col(bp, "messages", "message", "content"))
            .filter((c) => Y.some((t) => t === c))
            .sort(),
        [...Y].sort(),
      );
      expect(await dots(bp, xId, listed)).toEqual(aDots);
      await h.open(bp, `chat/${yId}`);
      await eqB(bp, Y);
      await h.open(bp, "contacts");
      await card(bp, unk(z)).click();
      await eqB(bp, ["Hi from Z"]);
      await h.open(bp, "contacts");
      await h.cnt(card(bp, unk(w)), 0);
      expect(await h.ls(bp, "linky.blocked_nostr_pubkeys.v1")).toContain(
        h.npubToHex(w.npub),
      );
      expect(
        (await h.rows(bp, "unknownSenders", "unknownSenderMessage")).filter(
          (r) => r.peerPubkey === h.npubToHex(w.npub),
        ),
      ).toEqual([]);
      const sinces = wraps
        .map((f): unknown => JSON.parse(f)[2].since)
        .filter((v) => typeof v === "number");
      expect(sinces.length).toBeGreaterThan(0);
      expect(Math.min(...sinces)).toBe(cursor - BACKDATE);
      await h.open(bp, `chat/${yId}`);
      await eqB(bp, Y);
      expect(await h.shardIndexes(bp)).toEqual(aPtrs);
      await ap.reload();
      await h.be(() => h.isHydrated(ap), true);
      expect(await delAt(ap, xId)).toBe(deletedAt);
      expect(await h.shardIndexes(ap)).toEqual(aPtrs);
      await h.eq(() => dots(ap, xId, listed), { [yId]: false, [unk(z)]: true });
      await h.open(ap, `chat/${yId}`);
      await eqB(ap, Y);
    } finally {
      await heldRelay.close();
    }
  },
);
