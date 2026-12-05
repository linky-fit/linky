// The beacon on the Expo web build: a browser has none, as in the Vite app;
// with a permission and sightings played in at the port boundary through the
// E2E hooks, the switch, the checklist task, the Nearby section and the
// conversation banner show what a phone shows.
import { expect, test, type Page } from "@playwright/test";
import { watchAppErrors } from "../helpers/diagnostics";
import { newAccount, saveContact, visible } from "../helpers/expoAccounts";
import { npubToHex } from "../helpers/relay";
import { expectRoute, openRoute } from "../helpers/routes";

const feed = (page: Page, step: "permission" | "nearby", value: unknown) =>
  page.evaluate(
    ([name, argument]) => {
      const hooks: unknown = Reflect.get(window, "__linkyE2E");
      const beacon: unknown =
        typeof hooks === "object" && hooks !== null
          ? Reflect.get(hooks, "beacon")
          : null;
      const call: unknown =
        typeof beacon === "object" && beacon !== null
          ? Reflect.get(beacon, name)
          : null;
      if (typeof call !== "function") throw new Error("no beacon hook");
      Reflect.apply(call, beacon, [argument]);
    },
    [step, value] as const,
  );

const checklistTotal = async (page: Page) => {
  const text =
    (await visible(page, "onboarding-checklist").textContent()) ?? "";
  return Number(/\d+\/(\d+)/.exec(text)?.[1]);
};

test("a browser shows no beacon until one is played in, then the switch, the checklist task and nearby contacts", async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([
    newAccount(browser, "Alice Beacon"),
    newAccount(browser, "Bob Beacon"),
  ]);
  const errors = [
    watchAppErrors(alice.page, "alice"),
    watchAppErrors(bob.page, "bob"),
  ];
  const page = alice.page;
  try {
    await saveContact(page, bob.npub);
    await expect(page.getByRole("button", { name: "Bob Beacon" })).toBeVisible({
      timeout: 30_000,
    });

    let tasksWithoutBeacon = 0;
    await test.step("like the Vite app in a browser, nothing of the beacon shows", async () => {
      tasksWithoutBeacon = await checklistTotal(page);
      expect(tasksWithoutBeacon).toBeGreaterThan(0);
      await expect(page.getByRole("heading", { name: "Nearby" })).toHaveCount(
        0,
      );
      await openRoute(page, "collaboration/cash");
      await expect(
        page.getByText(/^Only contacts who also saved you see your listings/),
      ).toBeVisible();
      await expect(page.getByRole("switch", { name: "Beacon" })).toHaveCount(0);
    });

    await test.step("a granted permission brings the switch and the checklist task", async () => {
      await feed(page, "permission", "granted");
      const beaconSwitch = page.getByRole("switch", { name: "Beacon" });
      await expect(beaconSwitch).toBeVisible();
      // The cash screen offers the beacon once per session.
      await expect(page.getByRole("dialog", { name: "Beacon" })).toBeVisible();
      await page.getByRole("button", { name: "Not now" }).click();
      await expect(beaconSwitch).not.toBeChecked();
      await expect(visible(page, "beacon-switch")).toContainText("Off");

      await beaconSwitch.click();
      await page.getByRole("button", { name: "Turn on beacon" }).click();
      await expect(beaconSwitch).toBeChecked();
      await expect(visible(page, "beacon-switch")).toContainText(
        "Not broadcasting",
      );

      await openRoute(page, "contacts");
      await expectRoute(page, "contacts");
      await expect
        .poll(() => checklistTotal(page))
        .toBe(tasksWithoutBeacon + 1);
    });

    await test.step("a sighting shows Bob nearby with his trade, in the list and in the conversation", async () => {
      await feed(page, "nearby", [
        { pubkey: npubToHex(bob.npub), state: "sell" },
      ]);
      const nearby = page.getByRole("group", { name: "Nearby" });
      await expect(nearby).toBeVisible();
      const bobNearby = nearby.getByRole("button", {
        name: "Bob Beacon, Sells BTC",
      });
      await expect(bobNearby).toBeVisible();
      await bobNearby.click();
      await expect(page.getByText("Nearby, sells BTC")).toBeVisible();
    });

    await test.step("without sightings the section goes", async () => {
      await feed(page, "nearby", []);
      await expect(page.getByText("Nearby, sells BTC")).toHaveCount(0);
      await openRoute(page, "contacts");
      await expect(page.getByRole("group", { name: "Nearby" })).toHaveCount(0);
    });
    for (const watcher of errors) watcher.assertClean();
  } finally {
    await Promise.all([alice.context.close(), bob.context.close()]);
  }
});
