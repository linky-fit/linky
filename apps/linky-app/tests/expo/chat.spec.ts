// Two Expo web accounts on the local stack talk over the Nostr relay: an
// unknown sender's message arrives and is saved as a contact, messages go both
// ways, and a reply, a reaction, an edit and a deletion reach the other side.
// A draft and an edit stay with the chat they were started in, a message that
// arrives while the chat is scrolled back stays unread and unseen until it is
// on screen, messages arriving while the chat is open are seen one by one but
// one arriving while it is scrolled back only once scrolled to, a message
// never on screen is not reported seen by a later one that was, by our reply
// in a chat without a read cursor, or by an older message arriving off screen
// after it, and a token sent in the chat is received once.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import {
  MOBILE_VIEWPORT,
  readBalanceSat,
  setBaseStorage,
} from "../helpers/appState";
import { watchAppErrors } from "../helpers/diagnostics";
import { sessionNpub } from "../helpers/expoAccounts";
import { stubFiatRates, stubThirdPartyAssets } from "../helpers/network";
import { sendDirectMessage, seenUpToSecReported } from "../helpers/relay";
import { expectRoute, gotoRoute, routeOf } from "../helpers/routes";

const visible = (page: Page, testId: string) =>
  page.locator(`[data-testid=${testId}]:visible`);

const bubble = (page: Page, text: string, direction?: "in" | "out") =>
  page.locator(
    `[data-testid=chat-message]${direction ? `[data-direction=${direction}]` : ""}:visible`,
    { hasText: text },
  );

const newAccount = async (browser: Browser, name: string) => {
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: MOBILE_VIEWPORT,
  });
  const page = await context.newPage();
  await setBaseStorage(page);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Create a profile" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Confirm profile" }).click();
  await expectRoute(page, "wallet");
  await gotoRoute(page, "profile/edit");
  await visible(page, "profile-edit-name").fill(name);
  await visible(page, "profile-save").click();
  await expectRoute(page, "profile");
  return { context, page, npub: await sessionNpub(page) };
};

/** Saves `npub` from the contacts tab, reached through the UI so in-memory state survives. */
const saveContact = async (page: Page, npub: string) => {
  await page.getByRole("tab", { name: "Contacts" }).click();
  await expectRoute(page, "contacts");
  await visible(page, "contact-add-button").click();
  await expectRoute(page, "contact/new");
  await visible(page, "contact-search-input").fill(npub);
  await visible(page, "contact-search-input").press("Enter");
  await visible(page, "contact-candidate-save").click({ timeout: 30_000 });
  await expectRoute(page, "contacts");
};

const send = async (page: Page, text: string) => {
  await visible(page, "chat-input").fill(text);
  await visible(page, "chat-send").click();
  await expect(bubble(page, text)).toHaveAttribute("data-direction", "out");
  await expect(bubble(page, text)).not.toHaveAttribute("data-pending", "true", {
    timeout: 30_000,
  });
};

/** Opens a message's actions as a right click does on the web. */
const messageAction = async (
  page: Page,
  text: string,
  action: string,
  direction?: "in" | "out",
) => {
  await bubble(page, text, direction).click({ button: "right" });
  await visible(page, "message-action").filter({ hasText: action }).click();
};

test("two accounts chat both ways, save an unknown sender, keep drafts per chat and receive a token once", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const [alice, bob] = await Promise.all([
    newAccount(browser, "Alice Chat"),
    newAccount(browser, "Bob Chat"),
  ]);
  const errors = [
    watchAppErrors(alice.page, "alice"),
    watchAppErrors(bob.page, "bob"),
  ];
  try {
    await test.step("Alice writes to Bob, who sees an unknown sender and saves her", async () => {
      await saveContact(alice.page, bob.npub);
      await alice.page.getByRole("button", { name: "Bob Chat" }).click({
        timeout: 30_000,
      });
      await expect.poll(() => routeOf(alice.page)).toMatch(/^chat\//);
      await send(alice.page, "Hello Bob from Alice");

      await gotoRoute(bob.page, "contacts");
      await visible(bob.page, "contact-row-unknown").click({
        timeout: 30_000,
      });
      await expect(bubble(bob.page, "Hello Bob from Alice")).toHaveAttribute(
        "data-direction",
        "in",
      );
      const unknownChat = routeOf(bob.page);
      await visible(bob.page, "chat-unknown-add").click();
      await expect.poll(() => routeOf(bob.page)).not.toBe(unknownChat);
      await expect(visible(bob.page, "chat-unknown-add")).toHaveCount(0);
      await expect(bubble(bob.page, "Hello Bob from Alice")).toBeVisible();
    });

    await test.step("Bob answers and Alice replies to it, reacts and takes the reaction back, edits, copies and deletes", async () => {
      await send(bob.page, "Hi Alice, Bob here");
      await expect(bubble(alice.page, "Hi Alice, Bob here")).toHaveAttribute(
        "data-direction",
        "in",
        { timeout: 30_000 },
      );

      await bubble(alice.page, "Hi Alice, Bob here", "in").click({
        button: "right",
      });
      await visible(alice.page, "message-action")
        .filter({ hasText: "Reply" })
        .click();
      await send(alice.page, "This is a reply");
      await expect(
        bubble(alice.page, "This is a reply").getByTestId("chat-reply-quote"),
      ).toHaveText("Hi Alice, Bob here");
      await expect(
        bubble(bob.page, "This is a reply").getByTestId("chat-reply-quote"),
      ).toHaveText("Hi Alice, Bob here", { timeout: 30_000 });

      await bubble(alice.page, "Hi Alice, Bob here", "in").click({
        button: "right",
      });
      await alice.page.getByRole("button", { exact: true, name: "👍" }).click();
      await expect(
        bubble(bob.page, "Hi Alice, Bob here", "out").getByTestId(
          "message-reactions",
        ),
      ).toHaveText("👍", { timeout: 30_000 });
      const aliceReactions = bubble(
        alice.page,
        "Hi Alice, Bob here",
        "in",
      ).getByTestId("message-reactions");
      await aliceReactions.getByText("👍", { exact: true }).click();
      await expect(aliceReactions).toHaveCount(0);

      await messageAction(alice.page, "This is a reply", "Edit");
      await expect(visible(alice.page, "chat-input")).toHaveValue(
        "This is a reply",
      );
      await visible(alice.page, "chat-input").fill("This is an edited reply");
      await visible(alice.page, "chat-send").click();
      await expect(bubble(bob.page, "This is an edited reply")).toContainText(
        "edited",
        { timeout: 30_000 },
      );

      await messageAction(alice.page, "This is an edited reply", "Copy");
      await expect(alice.page.getByText("Copied to clipboard.")).toBeVisible();

      await messageAction(alice.page, "Hello Bob from Alice", "Delete");
      await expect(bubble(alice.page, "Hello Bob from Alice")).toHaveCount(0);
      await expect(bubble(bob.page, "Hello Bob from Alice")).toHaveCount(0, {
        timeout: 30_000,
      });
      await expect(
        bob.page.locator("[data-testid=chat-message][data-deleted=true]"),
      ).toHaveCount(1);
    });

    await test.step("Bob's draft and edit stay with Alice's chat: another chat sends its own text plainly", async () => {
      const aliceChat = routeOf(bob.page);
      await visible(bob.page, "chat-input").fill("A draft for Alice");
      await messageAction(bob.page, "Hi Alice, Bob here", "Edit", "out");
      await expect(visible(bob.page, "chat-input")).toHaveValue(
        "Hi Alice, Bob here",
      );
      const stranger = nip19.npubEncode(getPublicKey(generateSecretKey()));
      await visible(bob.page, "topbar-back").click();
      await saveContact(bob.page, stranger);
      await visible(bob.page, "contact-row-saved")
        .filter({ hasNotText: "Alice Chat" })
        .first()
        .click();
      await expect.poll(() => routeOf(bob.page)).toMatch(/^chat\//);
      await expect(visible(bob.page, "chat-input")).toHaveValue("");
      await send(bob.page, "Hello stranger");
      await expect(bubble(bob.page, "Hello stranger")).not.toContainText(
        "edited",
      );
      await visible(bob.page, "topbar-back").click();
      await expectRoute(bob.page, "contacts");
      await bob.page.getByRole("button", { name: "Alice Chat" }).click();
      await expect.poll(() => routeOf(bob.page)).toBe(aliceChat);
      await expect(visible(bob.page, "chat-input")).toHaveValue(
        "Hi Alice, Bob here",
      );
      await expect(
        bubble(bob.page, "Hi Alice, Bob here", "out"),
      ).not.toContainText("edited");
      await visible(bob.page, "chat-compose")
        .getByRole("button", { name: "Close" })
        .click();
      await expect(visible(bob.page, "chat-input")).toHaveValue(
        "A draft for Alice",
      );
      await visible(bob.page, "chat-input").fill("");
      await expect(bubble(alice.page, "Hello stranger")).toHaveCount(0);
      await expect(
        bubble(alice.page, "Hi Alice, Bob here", "in"),
      ).not.toContainText("edited");
    });

    await test.step("a message that arrives while Bob is scrolled back stays unread for him and unseen for Alice until he scrolls to it", async () => {
      const filler = (n: number) =>
        `Filler ${n}: ${"a long line that wraps over several rows of the bubble ".repeat(5)}`;
      for (let n = 1; n <= 6; n++) await send(alice.page, filler(n));
      await expect(bubble(alice.page, filler(6))).toHaveAttribute(
        "data-seen",
        "true",
        { timeout: 30_000 },
      );

      await visible(bob.page, "chat-messages").hover();
      await bob.page.mouse.wheel(0, -5_000);
      await expect(visible(bob.page, "chat-scroll-latest")).toBeVisible();
      // Read state is kept in whole seconds, so the new message must not share the last seen one's second.
      const seenSecond = Math.floor(Date.now() / 1000);
      await expect
        .poll(() => Math.floor(Date.now() / 1000))
        .toBeGreaterThan(seenSecond);
      await send(alice.page, "Arrives while Bob reads back");
      await expect(
        bob.page.locator("[data-testid=chat-message]", {
          hasText: "Arrives while Bob reads back",
        }),
      ).toHaveCount(1, { timeout: 30_000 });
      // eslint-disable-next-line no-restricted-properties -- asserting no seen receipt goes out while the message is off screen
      await bob.page.waitForTimeout(5_000);
      await expect(
        bubble(alice.page, "Arrives while Bob reads back"),
      ).not.toHaveAttribute("data-seen", "true");

      await visible(bob.page, "topbar-back").click();
      await expectRoute(bob.page, "contacts");
      await expect(
        visible(bob.page, "contact-row-saved").filter({
          hasText: "Alice Chat",
        }),
      ).toHaveAttribute("data-unread", "true");
      await expect(
        bubble(alice.page, "Arrives while Bob reads back"),
      ).not.toHaveAttribute("data-seen", "true");

      await bob.page.getByRole("button", { name: "Alice Chat" }).click();
      await expect(
        bubble(bob.page, "Arrives while Bob reads back"),
      ).toBeInViewport();
      await expect(
        bubble(alice.page, "Arrives while Bob reads back"),
      ).toHaveAttribute("data-seen", "true", { timeout: 30_000 });
    });

    await test.step("messages arriving in Bob's open chat are seen one by one, and one arriving while he is scrolled back only once he scrolls to it", async () => {
      for (let n = 1; n <= 3; n++) {
        const text = `Arrives in the open chat ${n}: ${"a line that wraps ".repeat(8)}`;
        await send(alice.page, text);
        await expect(bubble(alice.page, text)).toHaveAttribute(
          "data-seen",
          "true",
          { timeout: 30_000 },
        );
      }

      await visible(bob.page, "chat-messages").hover();
      await bob.page.mouse.wheel(0, -5_000);
      await expect(visible(bob.page, "chat-scroll-latest")).toBeVisible();
      const seenSecond = Math.floor(Date.now() / 1000);
      await expect
        .poll(() => Math.floor(Date.now() / 1000))
        .toBeGreaterThan(seenSecond);
      await send(alice.page, "Arrives while Bob is scrolled back");
      await expect(
        bob.page.locator("[data-testid=chat-message]", {
          hasText: "Arrives while Bob is scrolled back",
        }),
      ).toHaveCount(1, { timeout: 30_000 });
      // eslint-disable-next-line no-restricted-properties -- asserting no seen receipt goes out while the message is off screen
      await bob.page.waitForTimeout(5_000);
      await expect(
        bubble(alice.page, "Arrives while Bob is scrolled back"),
      ).not.toHaveAttribute("data-seen", "true");

      await visible(bob.page, "chat-scroll-latest").click();
      await expect(
        bubble(bob.page, "Arrives while Bob is scrolled back"),
      ).toBeInViewport();
      await expect(
        bubble(alice.page, "Arrives while Bob is scrolled back"),
      ).toHaveAttribute("data-seen", "true", { timeout: 30_000 });
    });

    await test.step("of two messages in one second, the one never on Bob's screen is not reported seen when a later message is on it", async () => {
      const aliceNsec = await alice.page.evaluate(() =>
        localStorage.getItem("linky.nostr_nsec"),
      );
      expect(aliceNsec).toMatch(/^nsec1/);
      // A second ahead, so no message Bob has already reported shares it.
      const atSec = Math.floor(Date.now() / 1000) + 1;
      const offScreen = `Never on screen: ${"a line that wraps ".repeat(300)}`;
      const sameSecond = "Same second, on screen";
      const later = `A second later: ${"a line that wraps ".repeat(40)}`;
      // Bob is away from the chat while they arrive, so he opens it knowing all three and no scroll passes over the long one.
      await visible(bob.page, "topbar-back").click();
      await expectRoute(bob.page, "contacts");
      for (const [text, sec] of [
        [offScreen, atSec],
        [sameSecond, atSec],
        [later, atSec + 1],
      ] as const)
        await sendDirectMessage(aliceNsec!, bob.npub, text, sec);
      const aliceRow = visible(bob.page, "contact-row-saved").filter({
        hasText: "A second later",
      });
      await expect(aliceRow).toHaveAttribute("data-unread", "true", {
        timeout: 30_000,
      });

      await aliceRow.click();
      await expect(bubble(bob.page, later)).toBeInViewport({ ratio: 0.5 });
      await expect(bubble(bob.page, sameSecond)).toBeInViewport({
        ratio: 0.5,
      });
      // eslint-disable-next-line no-restricted-properties -- asserting no seen receipt covers the message while it is off screen
      await bob.page.waitForTimeout(5_000);
      expect(await seenUpToSecReported(aliceNsec!, bob.npub)).toBeLessThan(
        atSec,
      );

      await visible(bob.page, "chat-messages").hover();
      for (let step = 0; step < 6; step++) {
        await bob.page.mouse.wheel(0, -300);
        // eslint-disable-next-line no-restricted-properties -- lets each scroll step report its rows on screen
        await bob.page.waitForTimeout(300);
      }
      await visible(bob.page, "chat-scroll-latest").click();
      await expect
        .poll(() => seenUpToSecReported(aliceNsec!, bob.npub), {
          timeout: 30_000,
        })
        .toBe(atSec + 1);
    });

    await test.step("an older message Bob never had on screen is not reported seen after he replies in a chat without a read cursor and a newer message is on screen", async () => {
      const peerKey = generateSecretKey();
      const peerNsec = nip19.nsecEncode(peerKey);
      const peerNpub = nip19.npubEncode(getPublicKey(peerKey));
      await visible(bob.page, "topbar-back").click();
      await expectRoute(bob.page, "contacts");
      await saveContact(bob.page, peerNpub);

      const atSec = Math.floor(Date.now() / 1000) - 20;
      const offScreen = `Older, never on screen: ${"a line that wraps ".repeat(300)}`;
      const filler = `Fills Bob's screen: ${"a line that wraps ".repeat(70)}`;
      await sendDirectMessage(peerNsec, bob.npub, offScreen, atSec);
      await sendDirectMessage(peerNsec, bob.npub, filler, atSec + 1);
      const peerRow = visible(bob.page, "contact-row-saved").filter({
        hasText: "Fills Bob's screen",
      });
      await expect(peerRow).toHaveAttribute("data-unread", "true", {
        timeout: 30_000,
      });
      await peerRow.click();
      await expect(bubble(bob.page, filler)).toBeInViewport({ ratio: 0.5 });
      await expect(bubble(bob.page, offScreen)).not.toBeInViewport();

      await send(bob.page, "A reply without scrolling up");
      const newer = "Newer, on Bob's screen";
      await sendDirectMessage(peerNsec, bob.npub, newer);
      await expect(bubble(bob.page, newer)).toBeInViewport({ timeout: 30_000 });
      // eslint-disable-next-line no-restricted-properties -- asserting no seen receipt covers the message while it is off screen
      await bob.page.waitForTimeout(5_000);
      expect(await seenUpToSecReported(peerNsec, bob.npub)).toBeLessThan(atSec);

      await visible(bob.page, "topbar-back").click();
      await expectRoute(bob.page, "contacts");
      // Bob's own badge still counts the messages before his reply as read.
      const readRow = visible(bob.page, "contact-row-saved").filter({
        hasText: newer,
      });
      await expect(readRow).toBeVisible();
      await expect(readRow).not.toHaveAttribute("data-unread", "true");
    });

    await test.step("a message arriving off screen older than another off-screen one is not reported seen to Alice until Bob scrolls to both", async () => {
      const aliceNsec = await alice.page.evaluate(() =>
        localStorage.getItem("linky.nostr_nsec"),
      );
      expect(aliceNsec).toMatch(/^nsec1/);
      await bob.page.getByRole("button", { name: "Alice Chat" }).click();
      await expect.poll(() => routeOf(bob.page)).toMatch(/^chat\//);
      const reported = await seenUpToSecReported(aliceNsec!, bob.npub);
      // The older message must still be newer than every position Bob reported.
      await expect
        .poll(() => Math.floor(Date.now() / 1000))
        .toBeGreaterThan(reported + 2);

      await visible(bob.page, "chat-messages").hover();
      await bob.page.mouse.wheel(0, -5_000);
      await expect(visible(bob.page, "chat-scroll-latest")).toBeVisible();
      const newer = "Newest, sent while Bob is scrolled back";
      const olderAtSec = Math.floor(Date.now() / 1000) - 1;
      await send(alice.page, newer);
      await expect(
        bob.page.locator("[data-testid=chat-message]", { hasText: newer }),
      ).toHaveCount(1, { timeout: 30_000 });
      const older = "Older, arriving after it while Bob is scrolled back";
      await sendDirectMessage(aliceNsec!, bob.npub, older, olderAtSec);
      await expect(
        bob.page.locator("[data-testid=chat-message]", { hasText: older }),
      ).toHaveCount(1, { timeout: 30_000 });
      // eslint-disable-next-line no-restricted-properties -- asserting no seen receipt goes out while both messages are off screen
      await bob.page.waitForTimeout(5_000);
      await expect(bubble(alice.page, newer)).not.toHaveAttribute(
        "data-seen",
        "true",
      );
      expect(await seenUpToSecReported(aliceNsec!, bob.npub)).toBeLessThan(
        olderAtSec,
      );

      await visible(bob.page, "chat-scroll-latest").click();
      await expect(bubble(bob.page, older)).toBeInViewport();
      await expect(bubble(alice.page, newer)).toHaveAttribute(
        "data-seen",
        "true",
        { timeout: 30_000 },
      );
    });

    await test.step("a token Alice sends Bob in the chat is received once", async () => {
      await gotoRoute(alice.page, "wallet");
      await visible(alice.page, "wallet-receive").click();
      await expectRoute(alice.page, "wallet/topup");
      for (const digit of "300")
        await alice.page
          .getByRole("button", { exact: true, name: digit })
          .click();
      const quoteCreated = alice.page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/v1/mint/quote/bolt11",
        { timeout: 60_000 },
      );
      await visible(alice.page, "topup-show-invoice").click();
      await expectRoute(alice.page, "wallet/topup/invoice");
      await quoteCreated;
      await alice.page.goto("/");
      await expect
        .poll(() => readBalanceSat(alice.page), { timeout: 60_000 })
        .toBeGreaterThanOrEqual(300);

      await gotoRoute(alice.page, "wallet/tokens");
      await visible(alice.page, "tokens-emit").click();
      for (const digit of "50")
        await alice.page
          .getByRole("button", { exact: true, name: digit })
          .click();
      await visible(alice.page, "token-emit-submit").click();
      await visible(alice.page, "token-send-to-contact").click({
        timeout: 30_000,
      });
      await expectRoute(alice.page, "contacts");
      await expect(
        visible(alice.page, "token-contact-send-banner"),
      ).toBeVisible();
      await alice.page.getByRole("button", { name: "Bob Chat" }).click();
      await expect.poll(() => routeOf(alice.page)).toMatch(/^chat\//);
      await expect(visible(alice.page, "cashu-token-pill")).toBeVisible({
        timeout: 30_000,
      });

      await gotoRoute(bob.page, "contacts");
      await bob.page.getByRole("button", { name: "Alice Chat" }).click();
      await expect(visible(bob.page, "cashu-token-pill")).toBeVisible({
        timeout: 30_000,
      });
      await bob.page.goto("/");
      await expect
        .poll(() => readBalanceSat(bob.page), { timeout: 60_000 })
        .toBeGreaterThanOrEqual(45);
      const received = await readBalanceSat(bob.page);
      await bob.page.reload();
      await expect(bob.page.getByLabel("Available balance")).toBeVisible();
      // eslint-disable-next-line no-restricted-properties -- asserting the token is not received a second time after a restart
      await bob.page.waitForTimeout(5_000);
      expect(await readBalanceSat(bob.page)).toBe(received);
    });
    for (const watcher of errors) watcher.assertClean();
  } finally {
    await Promise.all([alice.context.close(), bob.context.close()]);
  }
});
