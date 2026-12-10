import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { setBaseStorage, MOBILE_VIEWPORT } from "./helpers/appState";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { addContactByNpub } from "./helpers/contacts";
import { BOOT_DIAGNOSTIC_TEST_PHRASES } from "../src/platform/bootDiagnosticSecrets.fixture";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { openRoute } from "./helpers/routes";
import { shown } from "./helpers/targets";
import { EVOLU_RELAY_URL } from "./helpers/stack";
import { EVOLU_WORKER_BUNDLE, MAIN_BUNDLE } from "./helpers/bundles";

test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
});

test("Evolu's SQLite rides out a pool lock failure before or after other acquisitions and keeps local contacts", async ({
  page,
}) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  const contactCards = shown(page.locator("[data-testid^=contact-row-]"));
  await setBaseStorage(page);
  await setSeedLoginStorage(page, await createSeedIdentity());
  await page.addInitScript((relay) => {
    localStorage.setItem(
      "linky.evoluServers.disabled.v1",
      JSON.stringify([relay]),
    );
  }, EVOLU_RELAY_URL);
  await page.goto("/#wallet");
  await expect(page.getByLabel("Available balance")).toBeVisible();
  await addContactByNpub(page, (await createSeedIdentity()).npub);
  await openRoute(page, "contacts");
  await expect(contactCards).toHaveCount(1);

  let faults = 0;
  page.on("console", (message) => {
    if (message.text() === "pool lock fault injected") faults += 1;
  });
  let failureTiming: "before" | "after" | null = null;
  await page.route(EVOLU_WORKER_BUNDLE, async (route) => {
    if (failureTiming === null) return route.continue();
    const fault = `
      const openHandle = FileSystemFileHandle.prototype.createSyncAccessHandle;
      let failed = false;
      FileSystemFileHandle.prototype.createSyncAccessHandle = async function (...args) {
        if (this.name.startsWith(".")) return openHandle.apply(this, args);
        if (!failed) {
          failed = true;
          console.log("pool lock fault injected");
          if (${failureTiming === "after"}) {
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          throw new DOMException("Injected pool lock conflict", "NoModificationAllowedError");
        }
        const handle = await openHandle.apply(this, args);
        if (${failureTiming === "before"}) {
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        return handle;
      };
    `;
    failureTiming = null;
    const response = await route.fetch();
    await route.fulfill({ response, body: fault + (await response.text()) });
  });

  // "before" fails while other handles are still being acquired, which then
  // land after the pool gave up; "after" fails once the others are held.
  for (const timing of ["before", "after"] as const) {
    await test.step(`fail ${timing} the other acquisitions`, async () => {
      const faultsBefore = faults;
      failureTiming = timing;
      await page.reload();
      await expect(contactCards).toHaveCount(1);
      // A reload would load the faulty worker again and count another fault.
      expect(faults).toBe(faultsBefore + 1);
    });
  }
  await page.reload();
  await expect(contactCards).toHaveCount(1);
});

// One test covers both shell branches: an old previous attempt is redacted in
// place, then a current attempt is redacted as it rotates into previous.
test("redacts stored diagnostics before shell recovery and export", async ({
  page,
}) => {
  const nsec = `nsec1${"q".repeat(58)}`;
  const cashu = `cashuA${"a".repeat(40)}`;
  const leakyAttempt = (currentStage: string) => ({
    currentStage,
    events: BOOT_DIAGNOSTIC_TEST_PHRASES.map((phrase) => ({
      error: {
        message: phrase.toUpperCase().replaceAll(" ", "\n\t"),
        name: phrase,
        source: `https://app.linky.fit/${encodeURIComponent(phrase)}`,
        stack: `${nsec} ${cashu}`,
        words: phrase.split(" "),
        quotedWords: JSON.stringify(phrase.split(" ")),
      },
    })),
  });
  await page.addInitScript((previous) => {
    Reflect.set(window, "__linkyBootWatchdogMs", 50);
    if (sessionStorage.getItem("linky.test.diagnostics-seeded") !== null)
      return;
    sessionStorage.clear();
    sessionStorage.setItem("linky.test.diagnostics-seeded", "1");
    sessionStorage.setItem(
      "linky.boot.shell_recovery_at.v1",
      String(Date.now()),
    );
    sessionStorage.setItem(
      "linky.boot.diagnostics.previous.v1",
      JSON.stringify(previous),
    );
  }, leakyAttempt("import-evolu"));
  await page.route(MAIN_BUNDLE, (route) => route.abort());
  const expectRedacted = (text: string) => {
    expect(text).toContain("[redacted recovery phrase]");
    expect(text.toLowerCase()).not.toContain("lilac");
    expect(text.toLowerCase()).not.toContain("abandon");
    expect(text).not.toContain(nsec);
    expect(text).not.toContain(cashu);
  };
  const storedDiagnostics = () =>
    page.evaluate(() => JSON.stringify(sessionStorage));
  const downloadButton = page.getByRole("button", {
    name: "Download diagnostics",
  });

  await page.goto("/");
  await expect(downloadButton).toBeVisible();
  const storedPrevious = await storedDiagnostics();
  expect(storedPrevious).toContain("import-evolu");
  expectRedacted(storedPrevious);

  await page.evaluate(
    (current) =>
      sessionStorage.setItem(
        "linky.boot.diagnostics.current.v1",
        JSON.stringify(current),
      ),
    leakyAttempt("import-app"),
  );
  await page.reload();
  await expect(downloadButton).toBeVisible();
  const storedRotated = await storedDiagnostics();
  expect(storedRotated).toContain("import-app");
  expectRedacted(storedRotated);

  await page.evaluate((phrases) => {
    sessionStorage.setItem(
      "linky.boot.diagnostics.current.v1",
      JSON.stringify({
        currentStage: "render-failed",
        message: phrases[0],
        words: phrases[1]?.split(" "),
      }),
    );
    history.replaceState(null, "", `/${encodeURIComponent(phrases[0] ?? "")}`);
  }, BOOT_DIAGNOSTIC_TEST_PHRASES);
  const downloadPromise = page.waitForEvent("download");
  await downloadButton.click();
  const downloadPath = await (await downloadPromise).path();
  if (!downloadPath) throw new Error("Missing diagnostic download");
  const report = await readFile(downloadPath, "utf8");
  expect(report).toContain("import-app");
  expect(report).toContain("render-failed");
  expectRedacted(report);
});
