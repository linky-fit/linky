import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import { test, expect, type Page } from "@playwright/test";
import { MOBILE_VIEWPORT, setBaseStorage } from "./helpers/appState";
import { savedContactId, unknownContactRows } from "./helpers/contacts";
import { visible } from "./helpers/expoAccounts";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { isHydrated } from "./helpers/linkyHooks";
import { stubFiatRates } from "./helpers/network";
import { watchAppErrors } from "./helpers/diagnostics";
import { sendDirectMessage, watchNostrInbox } from "./helpers/relay";
import { expectRoute, onExpoBuild, openRoute } from "./helpers/routes";
import { EVOLU_RELAY_URL, isNostrRelay } from "./helpers/stack";

test("an unknown sender's message reaches a device that has no Nostr relay, and moves when the sender is added", async ({
  browser,
}, testInfo) => {
  const identity = await createSeedIdentity();
  const unknownSender = await createSeedIdentity();
  const text = "Hello from an unknown sender";
  const open = async (label: string) => {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: MOBILE_VIEWPORT,
    });
    const page = await context.newPage();
    const errors = watchAppErrors(page, label);
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    await stubFiatRates(page);
    return { context, errors, page };
  };
  const nostrDevice = await open("nostr");
  const evoluOnlyDevice = await open("evolu-only");
  // This device hears nothing from the Nostr relay; only Evolu can bring the message.
  await evoluOnlyDevice.context.routeWebSocket(isNostrRelay, () => {});
  const devices = [nostrDevice, evoluOnlyDevice];
  const unknownCard = (page: Page) => unknownContactRows(page);
  try {
    const inboxReady = watchNostrInbox(nostrDevice.page, identity.npub);
    await nostrDevice.page.goto("/#contacts");
    await inboxReady();
    await evoluOnlyDevice.page.goto("/#contacts");
    await expect.poll(() => isHydrated(evoluOnlyDevice.page)).toBe(true);

    await sendDirectMessage(unknownSender.nsec, identity.npub, text);

    await test.step("both devices list the unknown sender's chat", async () => {
      await expect(unknownCard(nostrDevice.page)).toHaveCount(1);
      await expect(unknownCard(evoluOnlyDevice.page)).toHaveCount(1, {
        timeout: 30_000,
      });
      await unknownCard(evoluOnlyDevice.page).click();
      await expect(
        evoluOnlyDevice.page
          .getByTestId("chat-bubble")
          .filter({ hasText: text }),
      ).toBeVisible();
    });

    await test.step("adding the sender moves the message onto the contact on both devices", async () => {
      await unknownCard(nostrDevice.page).click();
      // The Expo contacts list below the chat has its own "Add contact" button.
      await (
        onExpoBuild()
          ? visible(nostrDevice.page, "chat-unknown-add")
          : nostrDevice.page.getByRole("button", {
              name: "Add contact",
              exact: true,
            })
      ).click();
      // Adding opens the contact's chat once the contact is saved.
      if (onExpoBuild())
        await expectRoute(
          nostrDevice.page,
          `chat/${await savedContactId(nostrDevice.page, unknownSender.npub)}`,
        );
      else await expect(nostrDevice.page).toHaveURL(/#chat\/(?!unknown)[^/]+$/);
      await expect(
        nostrDevice.page.getByTestId("chat-bubble").filter({ hasText: text }),
      ).toBeVisible();
      await openRoute(evoluOnlyDevice.page, "contacts");
      await expect(unknownCard(evoluOnlyDevice.page)).toHaveCount(0, {
        timeout: 30_000,
      });
      await evoluOnlyDevice.page
        .locator(
          "[data-guide='contact-card'], [data-testid^=contact-row-]:visible",
        )
        .first()
        .click();
      await expect(
        evoluOnlyDevice.page
          .getByTestId("chat-bubble")
          .filter({ hasText: text }),
      ).toBeVisible();
      await testInfo.attach("moved chat on the Evolu-only device", {
        body: await evoluOnlyDevice.page.screenshot(),
        contentType: "image/png",
      });
    });
    for (const { errors } of devices) errors.assertClean();
  } finally {
    for (const { context } of devices) await context.close();
  }
});

test("the Evolu wait status reserves space below the mobile navigation", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setBaseStorage(page);
  const identity = await createSeedIdentity();
  await setSeedLoginStorage(page, identity);
  await stubFiatRates(page);
  await page.addInitScript(
    ({ relay, ownerId }) => {
      localStorage.setItem(
        `linky.shards.awaitingFirstHydration.${ownerId}`,
        "1",
      );
      localStorage.setItem(
        "linky.evoluServers.disabled.v1",
        JSON.stringify([relay]),
      );
    },
    {
      relay: EVOLU_RELAY_URL,
      ownerId: appOwnerFromMnemonic(identity.evoluMnemonic)!.id,
    },
  );
  await page.goto("/#contacts");
  // The Expo app keeps the tabs it opened in the page, each screen with its own top bar and status.
  const screen = onExpoBuild()
    ? page
        .getByTestId("app-screen")
        .filter({ has: page.getByRole("heading", { name: "Contacts" }) })
    : page;
  const status = screen.getByRole("status").filter({
    hasText: "Waiting for the Evolu relay",
  });
  await expect(status).toBeVisible();
  await testInfo.attach("Evolu wait status on mobile", {
    body: await page.screenshot({
      path: testInfo.outputPath("evolu-wait-mobile.png"),
    }),
    contentType: "image/png",
  });
  const header = await screen.getByRole("banner").boundingBox();
  const banner = await status.boundingBox();
  const content = await screen.getByTestId("page-frame").boundingBox();
  await testInfo.attach("Evolu wait layout bounds", {
    body: JSON.stringify({ header, banner, content }),
    contentType: "application/json",
  });
  expect(header).not.toBeNull();
  expect(banner).not.toBeNull();
  expect(content).not.toBeNull();
  expect(banner!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
  expect(content!.y).toBeGreaterThanOrEqual(banner!.y + banner!.height);
  await expect(status.getByRole("progressbar")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  // The Expo app keeps one layout and puts the status inside each screen's frame.
  const desktopLayout = onExpoBuild()
    ? screen.getByTestId("page-frame")
    : page.getByTestId("desktop-layout");
  await expect(desktopLayout).toBeVisible();
  // The resize swaps the full-width status for the inset one, so measure once the wide layout has settled.
  await expect
    .poll(async () => {
      const desktopBanner = await status.boundingBox();
      const desktopContent = await desktopLayout.boundingBox();
      return (
        desktopBanner !== null &&
        desktopContent !== null &&
        desktopContent.y >= desktopBanner.y + desktopBanner.height &&
        desktopContent.y + desktopContent.height <= 800
      );
    })
    .toBe(true);
});
