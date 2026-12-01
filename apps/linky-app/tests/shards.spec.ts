// Must keep covering: live sync to an open second device with its Evolu row
// counts, rotation of every scope, the pointer on a second device,
// copy-on-write of an edited old-shard row, sends and top-ups across a
// rotation, and a fresh device seeing only the newest 4 message shards.
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { LinkyE2eHooks } from "../src/devtools/e2e/installLinkyE2eHooks";
import {
  expectSingleLoad,
  readBalanceSat,
  setBaseStorage,
  MOBILE_VIEWPORT,
} from "./helpers/appState";
import { addContactByNpub } from "./helpers/contacts";
import { watchAppErrors } from "./helpers/diagnostics";
import {
  createSeedIdentity,
  setSeedLoginStorage,
  type SeedIdentity,
} from "./helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { onExpoBuild, openRoute } from "./helpers/routes";
import { guided, shown } from "./helpers/targets";
import { topUp } from "./helpers/wallet";

declare global {
  interface Window {
    __linkyE2E?: LinkyE2eHooks;
  }
}

test.use({ actionTimeout: 20_000 });

const ROTATING_SCOPES = ["contacts", "messages", "transactions", "cashu"];

const hooks = {
  /** A scope's active index: the synced pointer row in the app owner. */
  shardIndex: (page: Page, scope: string) =>
    page.evaluate(async (name) => {
      if (!window.__linkyE2E) throw new Error("test hooks missing");
      const pointers = await window.__linkyE2E.shardRows(
        "meta",
        "shardPointer",
      );
      const pointer = pointers.find((row) => row.scope === name);
      return typeof pointer?.index === "number" ? pointer.index : 0;
    }, scope),
  shardOwnerId: (page: Page, scope: string, index: number) =>
    page.evaluate(
      ({ name, at }) => {
        if (!window.__linkyE2E) throw new Error("test hooks missing");
        return window.__linkyE2E.shardOwnerId(String(name), Number(at));
      },
      { name: scope, at: index },
    ),
  shardRows: (page: Page, scope: string, table: string) =>
    page.evaluate(
      ({ name, tableName }) => {
        if (!window.__linkyE2E) throw new Error("test hooks missing");
        return window.__linkyE2E.shardRows(name, tableName);
      },
      { name: scope, tableName: table },
    ),
  syncOwnerIds: (page: Page) =>
    page.evaluate(() => {
      if (!window.__linkyE2E) throw new Error("test hooks missing");
      return window.__linkyE2E.syncOwnerIds();
    }),
  forget: (page: Page) =>
    page.evaluate(() => {
      if (!window.__linkyE2E) throw new Error("test hooks missing");
      return window.__linkyE2E.forget();
    }),
};

const openDevice = async (
  browser: Browser,
  baseURL: string | undefined,
  identity: SeedIdentity,
  label: string,
) => {
  const context = await browser.newContext({
    baseURL,
    serviceWorkers: "block",
    viewport: MOBILE_VIEWPORT,
  });
  const page = await context.newPage();
  const errors = watchAppErrors(page, label);
  await setBaseStorage(page);
  await setSeedLoginStorage(page, identity);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await openRoute(page, "wallet");
  await expect(page.getByLabel("Available balance")).toBeVisible();
  return { context, page, errors, label };
};

/** A contact's card on either build; the Expo stack keeps hidden lists mounted. */
const contactCards = (page: Page) =>
  shown(
    page.locator('[data-guide="contact-card"], [data-testid^=contact-row-]'),
  );

const bubbles = (page: Page) => shown(page.getByTestId("chat-bubble"));

const readCurrentRows = async (page: Page): Promise<number> => {
  const row = shown(page.getByTestId("evoluData"));
  await expect(row).toContainText(/\d+ rows/);
  return Number((await row.innerText()).match(/(\d+) rows/)?.[1]);
};

const rotateFromDebugPage = async (page: Page, scope: string) => {
  await openRoute(page, "evolu-current-data");
  await shown(
    page.getByRole("button", { name: `Rotate ${scope} shard`, exact: true }),
  ).click();
};

test("shard rotations keep old rows, copy edited rows forward, sync new writes, and forget old message shards on a fresh device", async ({
  browser,
}, testInfo) => {
  const identity = await createSeedIdentity();
  const peer = await createSeedIdentity();
  const baseURL = testInfo.project.use.baseURL;
  const source = await openDevice(browser, baseURL, identity, "source");
  const follower = await openDevice(browser, baseURL, identity, "follower");
  const devices = [source, follower];
  const closers = [source.context, follower.context];
  try {
    await openRoute(follower.page, "evolu-servers");
    const initialRows = await readCurrentRows(follower.page);
    const contactId = await addContactByNpub(source.page, peer.npub);
    await guided(source.page, "chat-input").fill("Before shard rotation");
    await guided(source.page, "chat-send").click();
    await guided(source.page, "chat-input").fill("Also before rotation");
    await guided(source.page, "chat-send").click();
    await openRoute(follower.page, `chat/${contactId}`);
    for (const text of ["Before shard rotation", "Also before rotation"])
      await expect(
        bubbles(follower.page).filter({ hasText: text }),
      ).toBeVisible();
    await test.step("the follower's Evolu row counts include the synced rows without a reload", async () => {
      await openRoute(follower.page, "evolu-servers");
      await expect
        .poll(() => readCurrentRows(follower.page))
        .toBeGreaterThan(initialRows);
      for (const device of devices)
        await expectSingleLoad(device.page, device.label);
    });
    // Wait for status = sent and non-pending wrapId on both devices before rotation,
    // or a late publish receipt can copy the fixture into the new shard.
    await test.step("both messages finish publishing in shard 0 before rotation", async () => {
      for (const device of devices) {
        const ownerId = await hooks.shardOwnerId(device.page, "messages", 0);
        await expect
          .poll(async () => {
            const rows = await hooks.shardRows(
              device.page,
              "messages",
              "message",
            );
            return rows
              .filter(
                (row) =>
                  row.ownerId === ownerId &&
                  row.status === "sent" &&
                  typeof row.wrapId === "string" &&
                  !row.wrapId.startsWith("pending:"),
              )
              .map((row) => row.content)
              .sort();
          })
          .toEqual(["Also before rotation", "Before shard rotation"]);
      }
    });
    await topUp(source.page, 32);
    await expect.poll(() => readBalanceSat(source.page)).toBe(32);
    for (const device of devices) {
      await openRoute(device.page, "wallet/history");
      await expect(
        shown(device.page.getByTestId("transaction-card")),
      ).toHaveCount(1);
    }

    await test.step("rotate each scope from the debug page and observe its pointer on the other device", async () => {
      for (const scope of ROTATING_SCOPES) {
        await rotateFromDebugPage(source.page, scope);
        for (const device of devices) {
          await expect.poll(() => hooks.shardIndex(device.page, scope)).toBe(1);
        }
      }
    });

    await test.step("an edit of a row born in shard 0 lands as a copy in shard 1 on the other device", async () => {
      await openRoute(source.page, `contact/${contactId}/edit`);
      await shown(
        source.page.getByRole("textbox", { name: "Name", exact: true }),
      ).fill("Updated after rotation");
      await shown(
        source.page.getByRole("button", { name: "Save changes", exact: true }),
      ).click();
      const contactsShard1 = await hooks.shardOwnerId(
        follower.page,
        "contacts",
        1,
      );
      await expect
        .poll(async () => {
          const rows = await hooks.shardRows(
            follower.page,
            "contacts",
            "contact",
          );
          const row = rows.find((entry) => entry.id === contactId);
          return row ? { name: row.name, ownerId: row.ownerId } : null;
        })
        .toEqual({ name: "Updated after rotation", ownerId: contactsShard1 });
      const nextPeer = await createSeedIdentity();
      await addContactByNpub(source.page, nextPeer.npub);
      await openRoute(follower.page, "contacts");
      await expect(contactCards(follower.page)).toHaveCount(2);
    });

    await test.step("new messages and topups coexist with shard 0 history", async () => {
      await openRoute(source.page, `chat/${contactId}`);
      await guided(source.page, "chat-input").fill("After shard rotation");
      await guided(source.page, "chat-send").click();
      await topUp(source.page, 16);
      await expect.poll(() => readBalanceSat(source.page)).toBe(48);
      for (const device of devices) {
        await openRoute(device.page, "wallet/history");
        await expect(
          shown(device.page.getByTestId("transaction-card")),
        ).toHaveCount(2);
      }
      for (const device of devices) {
        await device.page.reload();
        await openRoute(device.page, "contacts");
        await expect(contactCards(device.page)).toHaveCount(2);
        await openRoute(device.page, `chat/${contactId}`);
        for (const text of [
          "Before shard rotation",
          "Also before rotation",
          "After shard rotation",
        ])
          await expect(
            bubbles(device.page).filter({ hasText: text }),
          ).toBeVisible();
        await openRoute(device.page, "wallet/history");
        await expect(
          shown(device.page.getByTestId("transaction-card")),
        ).toHaveCount(2);
        device.errors.assertClean();
      }
    });

    await test.step("an edit of a shard 0 message lands as a copy in shard 1 on the other device", async () => {
      await openRoute(source.page, `chat/${contactId}`);
      await bubbles(source.page)
        .filter({ hasText: "Before shard rotation" })
        .click({ button: "right" });
      await shown(source.page.getByRole("dialog", { name: "Message actions" }))
        .getByRole("button", { name: "Edit", exact: true })
        .click();
      await guided(source.page, "chat-input").fill(
        "Before shard rotation, edited",
      );
      await shown(
        source.page.getByRole("button", { name: "Save", exact: true }),
      ).click();
      const messagesShard1 = await hooks.shardOwnerId(
        follower.page,
        "messages",
        1,
      );
      await expect
        .poll(async () => {
          const rows = await hooks.shardRows(
            follower.page,
            "messages",
            "message",
          );
          const row = rows.find(
            (entry) => entry.content === "Before shard rotation, edited",
          );
          return row ? { isEdited: row.isEdited, ownerId: row.ownerId } : null;
        })
        .toEqual({ isEdited: "1", ownerId: messagesShard1 });
      await openRoute(follower.page, `chat/${contactId}`);
      // The Expo bubble holds the whole message, its edited mark too.
      await expect(
        (onExpoBuild()
          ? bubbles(follower.page)
          : follower.page.getByTestId("chat-message")
        ).filter({ hasText: "Before shard rotation, edited" }),
      ).toContainText("edited");
    });

    await test.step("a fresh device subscribes only the newest message shards", async () => {
      for (const index of [2, 3, 4]) {
        await rotateFromDebugPage(source.page, "messages");
        for (const device of devices) {
          await expect
            .poll(() => hooks.shardIndex(device.page, "messages"))
            .toBe(index);
        }
      }
      const messagesShard0 = await hooks.shardOwnerId(
        source.page,
        "messages",
        0,
      );
      expect(await hooks.forget(source.page)).toEqual([
        { scope: "messages", index: 0 },
      ]);
      expect(await hooks.syncOwnerIds(source.page)).not.toContain(
        messagesShard0,
      );

      const fresh = await openDevice(browser, baseURL, identity, "fresh");
      closers.push(fresh.context);
      // The edited message was copied into shard 1; the untouched one stayed
      // in shard 0, which a fresh device never subscribes.
      await expect
        .poll(async () => {
          const rows = await hooks.shardRows(fresh.page, "messages", "message");
          return rows.map((row) => row.content).sort();
        })
        .toEqual(["After shard rotation", "Before shard rotation, edited"]);
      expect(await hooks.syncOwnerIds(fresh.page)).not.toContain(
        messagesShard0,
      );
      await openRoute(fresh.page, "contacts");
      await expect(contactCards(fresh.page)).toHaveCount(2);
      await openRoute(fresh.page, `chat/${contactId}`);
      for (const text of [
        "After shard rotation",
        "Before shard rotation, edited",
      ])
        await expect(
          bubbles(fresh.page).filter({ hasText: text }),
        ).toBeVisible();
      await expect(
        bubbles(fresh.page).filter({ hasText: "Also before rotation" }),
      ).toHaveCount(0);
      await openRoute(fresh.page, "wallet/history");
      await expect(
        shown(fresh.page.getByTestId("transaction-card")),
      ).toHaveCount(2);
      await openRoute(fresh.page, "wallet");
      await expect.poll(() => readBalanceSat(fresh.page)).toBe(48);
      await testInfo.attach("fresh device after forgetting shard 0", {
        body: await fresh.page.screenshot(),
        contentType: "image/png",
      });
      fresh.errors.assertClean();
    });
  } finally {
    for (const context of closers) await context.close();
  }
});

test("natural message rotations retain local history until forget and sync only newest four to a fresh device", async ({
  browser,
}, testInfo) => {
  const identity = await createSeedIdentity();
  const peer = await createSeedIdentity();
  const source = await openDevice(
    browser,
    testInfo.project.use.baseURL,
    identity,
    "A",
  );
  const closers = [source.context];
  try {
    await source.page.evaluate(() =>
      localStorage.setItem("linky.inspector_enabled", "true"),
    );
    await source.page.reload();
    const contactId = await addContactByNpub(source.page, peer.npub);
    await topUp(source.page, 32);
    await expect.poll(() => readBalanceSat(source.page)).toBe(32);
    const proofs = await hooks.shardRows(source.page, "cashu", "cashuProof");
    expect(proofs.length).toBeGreaterThan(0);
    const contacts = await hooks.shardRows(source.page, "contacts", "contact");
    await openRoute(source.page, `chat/${contactId}`);
    await source.page.evaluate(() =>
      window.__linkyE2E?.setMessagesRotation(true),
    );
    const send = async (text: string) => {
      await guided(source.page, "chat-input").fill(text);
      await guided(source.page, "chat-send").click();
      await expect
        .poll(async () =>
          (await hooks.shardRows(source.page, "messages", "message")).some(
            (row) => row.content === text && row.rumorId,
          ),
        )
        .toBeTruthy();
    };
    await test.step("repository writes cross the e2e mutation threshold four times", async () => {
      for (
        let count = 0;
        count < 40 && (await hooks.shardIndex(source.page, "messages")) < 4;
        count += 1
      )
        await send(`Natural rotation message ${count}`);
      await expect
        .poll(() => hooks.shardIndex(source.page, "messages"))
        .toBe(4);
      await source.page.evaluate(() =>
        window.__linkyE2E?.setMessagesRotation(false),
      );
    });
    const oldOwner = await hooks.shardOwnerId(source.page, "messages", 0);
    expect(await hooks.syncOwnerIds(source.page)).toContain(oldOwner);
    const before = await hooks.shardRows(source.page, "messages", "message");
    expect(before.some((row) => row.ownerId === oldOwner)).toBe(true);
    await source.page.reload();
    await expect(guided(source.page, "chat-input")).toBeVisible();
    await expect
      .poll(() => hooks.syncOwnerIds(source.page))
      .toContain(oldOwner);

    await test.step("a new message advances the cursor and copies the active conversation into shard four", async () => {
      const beforeCursor = (
        await hooks.shardRows(source.page, "messages", "conversation")
      ).find((row) => row.contactId === contactId)?.lastSeenAtSec;
      await expect
        .poll(() => Math.floor(Date.now() / 1000))
        .toBeGreaterThan(Number(beforeCursor ?? 0));
      const sender = await openDevice(
        browser,
        testInfo.project.use.baseURL,
        peer,
        "C",
      );
      closers.push(sender.context);
      await addContactByNpub(sender.page, identity.npub);
      await guided(sender.page, "chat-input").fill(
        "Active chat after natural rotation",
      );
      await guided(sender.page, "chat-send").click();
      await source.page.bringToFront();
      await expect(
        bubbles(source.page).filter({
          hasText: "Active chat after natural rotation",
        }),
      ).toBeVisible();
      const newestOwner = await hooks.shardOwnerId(source.page, "messages", 4);
      await expect
        .poll(async () => {
          const row = (
            await hooks.shardRows(source.page, "messages", "conversation")
          ).find((entry) => entry.contactId === contactId);
          return (
            row &&
            row.ownerId === newestOwner &&
            Number(row.lastSeenAtSec) > Number(beforeCursor ?? 0)
          );
        })
        .toBe(true);
    });

    const allMessages = await hooks.shardRows(
      source.page,
      "messages",
      "message",
    );
    const forgottenContent = allMessages.find(
      (row) => row.ownerId === oldOwner,
    )?.content;
    if (typeof forgottenContent !== "string")
      throw new Error("no old-shard message to forget");
    const expectedIds = allMessages
      .filter((row) => row.ownerId !== oldOwner)
      .map((row) => row.id)
      .sort();
    const fresh = await openDevice(
      browser,
      testInfo.project.use.baseURL,
      identity,
      "B",
    );
    closers.push(fresh.context);
    await expect.poll(() => hooks.shardIndex(fresh.page, "messages")).toBe(4);
    await expect
      .poll(async () =>
        (await hooks.shardRows(fresh.page, "messages", "message"))
          .map((row) => row.id)
          .sort(),
      )
      .toEqual(expectedIds);
    expect(await hooks.syncOwnerIds(fresh.page)).not.toContain(oldOwner);
    for (const index of [1, 2, 3, 4])
      expect(await hooks.syncOwnerIds(fresh.page)).toContain(
        await hooks.shardOwnerId(fresh.page, "messages", index),
      );
    await expect
      .poll(async () =>
        (await hooks.shardRows(fresh.page, "contacts", "contact"))
          .map((row) => row.id)
          .sort(),
      )
      .toEqual(contacts.map((row) => row.id).sort());
    await expect
      .poll(async () =>
        (await hooks.shardRows(fresh.page, "cashu", "cashuProof"))
          .map((row) => row.id)
          .sort(),
      )
      .toEqual(proofs.map((row) => row.id).sort());
    await expect.poll(() => readBalanceSat(fresh.page)).toBe(32);
    await expect
      .poll(
        async () =>
          (await hooks.shardRows(fresh.page, "messages", "conversation")).find(
            (row) => row.contactId === contactId,
          )?.ownerId,
      )
      .toBe(await hooks.shardOwnerId(fresh.page, "messages", 4));

    await test.step("the settings action forgets only old chat shards and survives reload", async () => {
      await expect(
        shown(source.page.getByText(forgottenContent, { exact: true })),
      ).toBeVisible();
      await openRoute(source.page, "advanced/chat-storage");
      await expect(
        shown(source.page.getByTestId("chat-storage-total")),
      ).toHaveText("Chat shards created5");
      await expect(
        shown(source.page.getByTestId("chat-storage-subscribed")),
      ).toHaveText("Subscribed on this device5");
      const forgetButton = shown(
        source.page.getByRole("button", {
          name: "Forget old chat shards",
          exact: true,
        }),
      );
      // The first press arms the destructive action; the second confirms it.
      await forgetButton.click();
      await forgetButton.click();
      await expect(
        shown(
          source.page.getByText("Old chat shards forgotten on this device.", {
            exact: true,
          }),
        ),
      ).toBeVisible();
      await expect(
        shown(source.page.getByTestId("chat-storage-subscribed")),
      ).toHaveText("Subscribed on this device4");
      await expect(forgetButton).toBeDisabled();
      await testInfo.attach("chat storage after forget", {
        body: await source.page.screenshot(),
        contentType: "image/png",
      });
      await openRoute(source.page, `chat/${contactId}`);
      await expect(
        shown(source.page.getByText(forgottenContent, { exact: true })),
      ).toHaveCount(0);
      await expect(
        bubbles(source.page).filter({
          hasText: "Active chat after natural rotation",
        }),
      ).toBeVisible();
      await openRoute(source.page, "advanced/inspector/timeline");
      const forgottenRow = shown(
        source.page.getByTestId("timeline-row"),
      ).filter({ hasText: "ShardsForgotten" });
      await expect(forgottenRow).toHaveCount(1);
      await forgottenRow.click();
      if (onExpoBuild()) {
        // The Expo sheet lists links as text and filters the timeline to show related rows.
        const detail = shown(source.page.getByTestId("timeline-detail"));
        await expect(detail).toContainText(oldOwner);
        await expect(detail.getByTestId("inspector-payload")).toContainText(
          '"scope": "messages"',
        );
        await expect(detail.getByTestId("inspector-payload")).not.toContainText(
          '"deleted"',
        );
        await detail
          .getByRole("button", { name: "Show related", exact: true })
          .click();
        await expect(
          shown(source.page.getByTestId("timeline-row"))
            .filter({ hasText: "ShardsSubscribed" })
            .first(),
        ).toBeVisible();
      } else {
        const detail = shown(
          source.page.getByRole("complementary", { name: "Row detail" }),
        );
        await expect(detail.getByTestId("link-value")).toContainText(oldOwner);
        await expect(
          detail
            .getByTestId("related-row")
            .filter({ hasText: "ShardsSubscribed" })
            .first(),
        ).toBeVisible();
        await expect(detail.getByTestId("inspector-payload")).toContainText(
          '"scope": "messages"',
        );
        await expect(detail.getByTestId("inspector-payload")).not.toContainText(
          '"deleted"',
        );
      }
      await source.page.reload();
      await expect(shown(source.page.getByTestId("timeline"))).toBeVisible();
      await expect
        .poll(async () =>
          (await hooks.shardRows(source.page, "messages", "message"))
            .map((row) => row.id)
            .sort(),
        )
        .toEqual(expectedIds);
      expect(await hooks.syncOwnerIds(source.page)).not.toContain(oldOwner);
      await openRoute(source.page, "wallet");
      await expect.poll(() => readBalanceSat(source.page)).toBe(32);
    });
    source.errors.assertClean();
    fresh.errors.assertClean();
  } finally {
    for (const context of closers) await context.close();
  }
});
