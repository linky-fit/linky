import { test, expect, type Locator, type Page } from "@playwright/test";
import { setBaseStorage } from "./helpers/appState";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { addContactByNpub } from "./helpers/contacts";
import { stubFiatRates } from "./helpers/network";
import { watchAppErrors, expectNoBootErrorPanel } from "./helpers/diagnostics";
import { onExpoBuild } from "./helpers/routes";
import { guided, shown } from "./helpers/targets";

/** The chat's messages; the Expo app keeps the screens below the chat mounted and hidden. */
const chatMessages = (page: Page): Locator =>
  shown(page.getByTestId("chat-message"));

const chatBubbles = (page: Page): Locator =>
  shown(page.getByTestId("chat-bubble"));

/** Opens a message's action and picks `name`: the Vite app's dialog, the Expo app's sheet rows. */
const messageAction = async (message: Locator, name: string) => {
  await message.getByTestId("chat-bubble").click({ button: "right" });
  const page = message.page();
  await (
    onExpoBuild()
      ? page
          .locator('[data-testid="message-action"]:visible')
          .filter({ hasText: name })
      : page
          .getByRole("dialog", { name: "Message actions" })
          .getByRole("button", { name, exact: true })
  ).click();
};

/** The 👍 of the reactions a right click on a message offers. */
const thumbsUp = (page: Page): Locator =>
  onExpoBuild()
    ? page.getByRole("button", { exact: true, name: "👍" })
    : page
        .getByRole("group", { name: "React" })
        .getByRole("button", { name: "👍", exact: true });

/** The chat's scrolling list of messages. */
const messageLog = (page: Page): Locator =>
  onExpoBuild()
    ? page.locator('[data-testid="chat-messages"]:visible')
    : page.getByRole("log");

test("chat reaches a peer, edit and reaction survive reload with the service worker active", async ({
  browser,
}, testInfo) => {
  const errors: ReturnType<typeof watchAppErrors>[] = [];
  const accounts = [];
  const removalErrors: string[] = [];
  for (const label of ["sender", "receiver"]) {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    errors.push(watchAppErrors(page, label));
    page.on("console", (message) => {
      if (message.text().includes("reaction removal write failed"))
        removalErrors.push(message.text());
    });
    const identity = await createSeedIdentity();
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    await page.addInitScript(() => {
      localStorage.setItem("linky.seen_receipts_enabled_at_sec.v1", "1");
    });
    await stubFiatRates(page);
    await page.goto("/#wallet");
    await expect(page.getByLabel("Available balance")).toBeVisible();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    accounts.push({ context, page, identity });
  }
  const [a, b] = accounts;
  try {
    await addContactByNpub(a.page, b.identity.npub);
    await addContactByNpub(b.page, a.identity.npub);
    await test.step("send and edit reach the second browser", async () => {
      await guided(a.page, "chat-input").fill("Audit smoke original");
      await guided(a.page, "chat-send").click();
      await expect(
        chatBubbles(b.page).filter({ hasText: "Audit smoke original" }),
      ).toBeVisible();
      await expect(
        shown(
          a.page.locator('[data-testid="chat-message"][data-direction="out"]'),
        ),
      ).toHaveAttribute("data-seen", "true");
      const originalSecond = Math.floor(Date.now() / 1000);
      await expect
        .poll(() => Math.floor(Date.now() / 1000))
        .toBeGreaterThan(originalSecond);
      await messageAction(
        chatMessages(a.page).filter({ hasText: "Audit smoke original" }),
        "Edit",
      );
      await guided(a.page, "chat-input").fill("Audit smoke edited");
      // The Vite app saves an edit with its own button, the Expo app with send.
      await (
        onExpoBuild()
          ? guided(a.page, "chat-send")
          : a.page.getByRole("button", { name: "Save", exact: true })
      ).click();
      await expect(
        chatMessages(b.page).filter({ hasText: "Audit smoke edited" }),
      ).toContainText("edited");
    });
    await expect(
      shown(
        a.page.locator('[data-testid="chat-message"][data-direction="out"]'),
      ),
    ).toHaveAttribute("data-seen", "true");
    await test.step("reaction reaches peer and persists after reload", async () => {
      const received = chatMessages(b.page).filter({
        hasText: "Audit smoke edited",
      });
      await received.getByTestId("chat-bubble").click({ button: "right" });
      await b.context.setOffline(true);
      await thumbsUp(b.page).click();
      await expect(
        shown(b.page.getByTestId("message-reactions")).getByRole("button", {
          name: "👍",
        }),
      ).toBeVisible();
      await expect
        .poll(() =>
          b.page.evaluate(() => localStorage.getItem("linky.outbox") ?? ""),
        )
        .toContain('"reaction"');
      await b.page.reload();
      await b.context.setOffline(false);
      await expect(
        shown(a.page.getByTestId("message-reactions")).getByRole("button", {
          name: "👍",
        }),
      ).toBeVisible();
      await expect(
        chatMessages(b.page).filter({ hasText: "Audit smoke edited" }),
      ).toBeVisible();
      await expect(
        shown(b.page.getByTestId("message-reactions")).getByRole("button", {
          name: "👍",
        }),
      ).toBeVisible();
      await testInfo.attach("chat after reload", {
        body: await b.page.screenshot(),
        contentType: "image/png",
      });
    });
    await test.step("removing a reaction tolerates its self-echo and stays removed after reload", async () => {
      await shown(b.page.getByTestId("message-reactions"))
        .getByRole("button", { name: "👍" })
        .click();
      for (const account of accounts)
        await expect(
          shown(account.page.getByTestId("message-reactions")).getByRole(
            "button",
          ),
        ).toHaveCount(0);
      expect(removalErrors).toEqual([]);
      for (const account of accounts) {
        await account.page.reload();
        await expect(
          shown(account.page.getByText("Audit smoke edited", { exact: true })),
        ).toBeVisible();
        await expect(
          shown(account.page.getByTestId("message-reactions")).getByRole(
            "button",
          ),
        ).toHaveCount(0);
      }
      expect(removalErrors).toEqual([]);
    });
    await test.step("a long unbroken message wraps and the newest message opens in view, scrolling up to the composer", async () => {
      const unbroken = "x".repeat(300);
      await guided(a.page, "chat-input").fill(unbroken);
      await guided(a.page, "chat-send").click();
      await expect(
        chatBubbles(b.page).filter({ hasText: unbroken }),
      ).toBeVisible();
      const log = messageLog(b.page);
      expect(
        await log.evaluate((list) => list.scrollWidth - list.clientWidth),
      ).toBeLessThanOrEqual(0);
      await b.page.reload();
      await expect(
        chatBubbles(b.page).filter({ hasText: unbroken }),
      ).toBeVisible();
      await expect
        .poll(() =>
          log.evaluate((list) => {
            const messages = list.querySelectorAll(
              '[data-testid="chat-message"]',
            );
            const last = messages[messages.length - 1];
            if (!last) return false;
            const visible = list.getBoundingClientRect();
            const message = last.getBoundingClientRect();
            return (
              message.top >= visible.top && message.bottom <= visible.bottom
            );
          }),
        )
        .toBe(true);
      const composerTop = await guided(b.page, "chat-input").evaluate(
        (input) => input.getBoundingClientRect().top,
      );
      const logBottom = await log.evaluate(
        (list) => list.getBoundingClientRect().bottom,
      );
      expect(Math.abs(logBottom - composerTop)).toBeLessThanOrEqual(1);
    });
    await test.step("the service worker controls the reloaded pages", async () => {
      for (const account of accounts)
        await expect
          .poll(() =>
            account.page.evaluate(
              () => navigator.serviceWorker.controller?.state,
            ),
          )
          .toBe("activated");
    });
    for (const watcher of errors) watcher.assertClean();
    for (const account of accounts)
      await expectNoBootErrorPanel(account.page, "chat recovery");
  } finally {
    for (const account of accounts) await account.context.close();
  }
});
