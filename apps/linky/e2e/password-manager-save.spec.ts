import { expect, test } from "@playwright/test";
import { NOSTR_SLIP39_SEED_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { deriveNostrKeysFromSlip39 } from "@linky-fit/linky-core/utils/slip39Nostr";
import { MOBILE_VIEWPORT, setBaseStorage } from "./helpers/appState";
import { addContactByNpub } from "./helpers/contacts";
import { watchAppErrors } from "./helpers/diagnostics";
import { createSeedIdentity } from "./helpers/identity";
import { stubFiatRates } from "./helpers/network";
import { publishDmInboxToRelay } from "./helpers/relay";
import { expectRoute, openRoute } from "./helpers/routes";
import { shown } from "./helpers/targets";
import { visible } from "./helpers/expoAccounts";

test.describe("password save with service workers allow", () => {
  test.use({ serviceWorkers: "allow" });

  test("signup and manual backup keep the seed off HTTP when saved", async ({
    page,
    context,
  }) => {
    const errors = watchAppErrors(page, "fresh signup");
    const requests: { url: string; body: string }[] = [];
    context.on("request", (request) => {
      requests.push({ url: request.url(), body: request.postData() ?? "" });
    });
    await page.setViewportSize(MOBILE_VIEWPORT);
    await setBaseStorage(page);
    await stubFiatRates(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "credentials", {
        configurable: true,
        value: {
          store: async (credential: { id: string; password: string }) => {
            sessionStorage.setItem(
              "e2e.password-save-count",
              String(
                Number(
                  sessionStorage.getItem("e2e.password-save-count") ?? "0",
                ) + 1,
              ),
            );
            sessionStorage.setItem("e2e.saved-credential-id", credential.id);
            sessionStorage.setItem("e2e.saved-password", credential.password);
            return credential;
          },
        },
      });
    });

    await page.goto("/");
    await expect
      .poll(() =>
        page.evaluate(() => navigator.serviceWorker.controller !== null),
      )
      .toBe(true);
    await page.getByRole("button", { name: "Create a profile" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Confirm profile" }).click();
    await expectRoute(page, "wallet");

    const seed = await page.evaluate(
      (key) => localStorage.getItem(key),
      NOSTR_SLIP39_SEED_STORAGE_KEY,
    );
    if (!seed) throw new Error("Signup did not persist its recovery seed");
    const identity = await deriveNostrKeysFromSlip39(seed);
    if (!identity) throw new Error("Signup seed did not derive an identity");
    const assertCredentialId = async () => {
      expect(
        await page.evaluate(() =>
          sessionStorage.getItem("e2e.saved-credential-id"),
        ),
      ).toBe(`linky.seed:${identity.npub}`);
    };
    await assertCredentialId();
    const assertNoSeedRequests = () => {
      expect(
        requests.filter(
          ({ url }) => new URL(url).pathname === "/password-save.html",
        ).length,
      ).toBe(0);
      const encodings = [
        seed,
        encodeURIComponent(seed),
        new URLSearchParams({ password: seed })
          .toString()
          .slice("password=".length),
      ];
      expect(
        requests.some(({ url, body }) =>
          encodings.some(
            (encoded) => url.includes(encoded) || body.includes(encoded),
          ),
        ),
      ).toBe(false);
    };
    assertNoSeedRequests();

    await openRoute(page, "settings/master-keys");
    await shown(
      page.getByRole("button", { name: "Save to passwords" }),
    ).click();
    await expect(
      shown(
        page.getByText("Password manager save requested.", { exact: true }),
      ),
    ).toBeVisible();
    expect(
      await page.evaluate(() =>
        Number(sessionStorage.getItem("e2e.password-save-count") ?? "0"),
      ),
    ).toBe(2);
    assertNoSeedRequests();
    await assertCredentialId();

    expect(
      await page.evaluate(
        (key) =>
          sessionStorage.getItem("e2e.saved-password") ===
          localStorage.getItem(key),
        NOSTR_SLIP39_SEED_STORAGE_KEY,
      ),
    ).toBe(true);

    const contact = await createSeedIdentity();
    await publishDmInboxToRelay(contact.nsec);
    const contactId = await addContactByNpub(page, contact.npub);
    const message = "First message after signing up";
    await visible(page, "chat-input").fill(message);
    await visible(page, "chat-send").click();
    const bubble = shown(
      page.getByTestId("chat-bubble").filter({ hasText: message }),
    );
    const expectChat = () => expectRoute(page, `chat/${contactId}`);
    await expect(bubble).toBeVisible();

    await page.reload();
    await expectChat();
    await expect(bubble).toBeVisible();
    await openRoute(page, "contacts");
    const contactCard = shown(page.locator("[data-testid^=contact-row-]"));
    await expect(contactCard).toHaveCount(1);
    await contactCard.click();
    await expectChat();
    await expect(bubble).toBeVisible();
    assertNoSeedRequests();
    errors.assertClean();
  });
});
