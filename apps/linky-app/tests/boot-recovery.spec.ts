import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { generateSecretKey, nip19 } from "nostr-tools";
import { setBaseStorage, MOBILE_VIEWPORT } from "./helpers/appState";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { addContactByNpub } from "./helpers/contacts";
import { topUp } from "./helpers/wallet";
import { BOOT_DIAGNOSTIC_TEST_PHRASES } from "../src/utils/bootDiagnosticSecrets.fixture";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { onExpoBuild, openRoute } from "./helpers/routes";
import { shown } from "./helpers/targets";
import { EVOLU_RELAY_URL } from "./helpers/stack";
import {
  EVOLU_WORKER_BUNDLE,
  EVOLU_WORKER_REQUEST,
  MAIN_BUNDLE,
} from "./helpers/bundles";

test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
});

test("recovers once when the main bundle cannot start", async ({ page }) => {
  test.skip(
    onExpoBuild(),
    "The Expo app has no boot shell yet: no reload to recover a failed start, boot watchdog or stored boot diagnostics.",
  );
  let mainBundleRequests = 0;

  await page.addInitScript(() => {
    const initializedKey = "linky.test.boot-recovery-initialized";
    if (sessionStorage.getItem(initializedKey) !== "1") {
      localStorage.clear();
      sessionStorage.clear();
      sessionStorage.setItem(initializedKey, "1");
    }
    Object.defineProperty(window, "__linkyBootWatchdogMs", {
      configurable: true,
      value: 50,
    });
  });
  await page.route(MAIN_BUNDLE, async (route) => {
    mainBundleRequests += 1;
    await route.abort();
  });

  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "The app failed to start" }),
  ).toBeVisible({ timeout: 10_000 });
  expect(mainBundleRequests).toBeGreaterThanOrEqual(2);
  await expect(
    page.getByRole("button", { name: "Clear cache and reload" }),
  ).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download diagnostics" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^linky-boot-diagnostics-.*\.json$/,
  );
  const path = await download.path();
  expect(path).not.toBeNull();
  if (path === null) return;
  const report: unknown = JSON.parse(await readFile(path, "utf8"));
  expect(report).toMatchObject({
    environment: {
      page: { pathname: "/" },
    },
    shell: {
      watchdogMs: 50,
    },
  });
});

test("does not reload forever when session storage is unavailable", async ({
  page,
}) => {
  test.skip(
    onExpoBuild(),
    "The Expo app has no boot shell yet: no reload to recover a failed start, boot watchdog or stored boot diagnostics.",
  );
  let mainBundleRequests = 0;

  await page.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", {
      configurable: true,
      get() {
        throw new DOMException("Storage unavailable", "SecurityError");
      },
    });
    Object.defineProperty(window, "__linkyBootWatchdogMs", {
      configurable: true,
      value: 50,
    });
  });
  await page.route(MAIN_BUNDLE, async (route) => {
    mainBundleRequests += 1;
    await route.abort();
  });

  await page.goto("/");

  // The shell renders this panel only on the branch that gives up reloading.
  await expect(
    page.getByRole("heading", { name: "The app failed to start" }),
  ).toBeVisible({ timeout: 10_000 });
  expect(mainBundleRequests).toBe(1);
});

test("recovers when the authenticated app never commits", async ({ page }) => {
  test.skip(
    onExpoBuild(),
    "The Expo app has no boot shell yet: no reload to recover a failed start, boot watchdog or stored boot diagnostics.",
  );
  const nsec = nip19.nsecEncode(generateSecretKey());
  const mnemonic = generateMnemonic(wordlist, 128);
  let databaseWorkerRequests = 0;

  await page.addInitScript(
    ([nextNsec, nextMnemonic]) => {
      const initializedKey = "linky.test.commit-recovery-initialized";
      if (sessionStorage.getItem(initializedKey) !== "1") {
        localStorage.clear();
        sessionStorage.clear();
        sessionStorage.setItem(initializedKey, "1");
      }
      localStorage.setItem("linky.lang", "en");
      localStorage.setItem("linky.nostr_nsec", nextNsec);
      localStorage.setItem("linky.initialMnemonic", nextMnemonic);
      Object.defineProperty(window, "__linkyBootWatchdogMs", {
        configurable: true,
        value: 2_000,
      });
    },
    [nsec, mnemonic],
  );
  // A database worker that never loads leaves the app waiting on it.
  await page.route(EVOLU_WORKER_REQUEST, () => {
    databaseWorkerRequests += 1;
  });

  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "The app failed to start" }),
  ).toBeVisible({ timeout: 15_000 });
  expect(databaseWorkerRequests).toBeGreaterThanOrEqual(1);

  await test.step("a database worker that fails to load offers the temporary session", async () => {
    await page.unroute(EVOLU_WORKER_REQUEST);
    await page.route(EVOLU_WORKER_REQUEST, (route) => route.abort());
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Boot error" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Continue with temporary session" }),
    ).toBeVisible();
  });
});

test("Evolu's SQLite rides out a pool lock failure before or after other acquisitions and keeps local contacts", async ({
  page,
}) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  const contactCards = shown(
    page.locator('[data-guide="contact-card"], [data-testid^=contact-row-]'),
  );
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
  test.skip(
    onExpoBuild(),
    "The Expo app has no boot shell yet: no reload to recover a failed start, boot watchdog or stored boot diagnostics.",
  );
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

test("shows saved contacts and balance on the first paint of a returning boot without flashing empty state", async ({
  page,
}) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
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
  await topUp(page, 21);
  await expect(page.getByLabel("Available balance")).toContainText("21", {
    timeout: 60_000,
  });
  await addContactByNpub(page, (await createSeedIdentity()).npub);
  await page.goto("/#contacts");
  await expect(page.locator('[data-guide="contact-card"]')).toHaveCount(1);

  await page.addInitScript(() => {
    const flags = { sawEmptyContacts: false, sawZeroBalance: false };
    Reflect.set(window, "__linkyBootFlashFlags", flags);
    const check = () => {
      const root = document.getElementById("root");
      if (!root) return;
      if ((root.textContent ?? "").includes("No contacts yet"))
        flags.sawEmptyContacts = true;
      const balance = root.querySelector('[aria-label="Available balance"]');
      if (balance) {
        const digits = (balance.textContent ?? "").replace(/\D+/g, "");
        if (digits === "0") flags.sawZeroBalance = true;
      }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    window.addEventListener("linky-app-mounted", check);
  });

  await page.reload();
  await expect(page.locator('[data-guide="contact-card"]')).toHaveCount(1);
  const contactsFlags = await page.evaluate(() =>
    Reflect.get(window, "__linkyBootFlashFlags"),
  );
  expect(contactsFlags).toEqual({
    sawEmptyContacts: false,
    sawZeroBalance: false,
  });

  await page.goto("about:blank");
  await page.goto("/#wallet");
  await expect(page.getByLabel("Available balance")).toContainText("21");
  const walletFlags = await page.evaluate(() =>
    Reflect.get(window, "__linkyBootFlashFlags"),
  );
  expect(walletFlags).toEqual({
    sawEmptyContacts: false,
    sawZeroBalance: false,
  });
});
