import { expect, test, type Page } from "@playwright/test";
import { isDeepStrictEqual } from "node:util";
import { setBaseStorage, MOBILE_VIEWPORT } from "./helpers/appState";
import { addContactByNpub, savedContactRows } from "./helpers/contacts";
import { EVOLU_WORKER_BUNDLE, MAIN_BUNDLE } from "./helpers/bundles";
import { watchAppErrors } from "./helpers/diagnostics";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { expectRoute, onExpoBuild, openRoute } from "./helpers/routes";
import { guided } from "./helpers/targets";

const removeNewBuiltins = () => {
  Reflect.deleteProperty(Array, "fromAsync");
  Reflect.deleteProperty(Array.prototype, "toReversed");
  Reflect.deleteProperty(Array.prototype, "toSorted");
  Reflect.deleteProperty(Array.prototype, "toSpliced");
  Reflect.deleteProperty(Promise, "withResolvers");
  Reflect.deleteProperty(Set.prototype, "difference");
  Reflect.deleteProperty(String.prototype, "isWellFormed");
};

test.use({ serviceWorkers: "block", viewport: MOBILE_VIEWPORT });

// Evolu needs BroadcastChannel and Web Locks, which every browser since Safari 15.4 has.
test("an old Safari without newer built-ins boots and keeps a contact", async ({
  page,
}) => {
  test.skip(
    onExpoBuild(),
    "The Expo build ships no polyfills; the next test covers it.",
  );
  const errors = watchAppErrors(page, "old Safari");
  await setBaseStorage(page);
  await setSeedLoginStorage(page, await createSeedIdentity());
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await page.addInitScript(removeNewBuiltins);
  let workerRequests = 0;
  await page.route(EVOLU_WORKER_BUNDLE, async (route) => {
    workerRequests += 1;
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: `(${removeNewBuiltins.toString()})();\n${await response.text()}`,
    });
  });

  await page.goto("/#wallet");
  await expect(page.getByLabel("Available balance")).toBeVisible();
  const id = await addContactByNpub(page, (await createSeedIdentity()).npub);
  await page.reload();
  if (onExpoBuild()) await expectRoute(page, `chat/${id}`);
  else await expect(page).toHaveURL(new RegExp(`#chat/${id}$`));
  await expect(guided(page, "chat-input")).toBeVisible();
  await openRoute(page, "contacts");
  await expect(
    page.locator(
      '[data-guide="contact-card"], [data-testid^=contact-row-]:visible',
    ),
  ).toHaveCount(1);
  expect(workerRequests).toBeGreaterThanOrEqual(2);
  errors.assertClean();
});

/** Everything the origin stores, OPFS files by content, read from a blank page that runs none of the app. */
const storedData = async (page: Page) => {
  await page.goto("/storage-probe");
  return page.evaluate(async () => {
    const digest = async (file: Blob) =>
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
        ),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
    const files: Record<string, string> = {};
    const walk = async (directory: FileSystemDirectoryHandle, path: string) => {
      // @ts-expect-error OPFS FileSystemDirectoryHandle.values() is not in TS's DOM lib yet
      for await (const handle of directory.values()) {
        const name = `${path}/${handle.name}`;
        if (handle.kind === "directory") await walk(handle, name);
        else files[name] = await digest(await handle.getFile());
      }
    };
    await walk(await navigator.storage.getDirectory(), "");
    return {
      files,
      localStorage: Object.fromEntries(
        Object.keys(localStorage).map((key) => [
          key,
          localStorage.getItem(key),
        ]),
      ),
      indexedDb: (await indexedDB.databases())
        .map(({ name, version }) => `${name}@${version}`)
        .sort(),
      caches: await caches.keys(),
      serviceWorkers: (await navigator.serviceWorker.getRegistrations()).length,
    };
  });
};

test("an old browser opens the Expo build on the update message and its data stays for the updated one", async ({
  context,
  page,
}) => {
  test.skip(!onExpoBuild(), "The Vite build polyfills these built-ins.");
  await context.route("**/storage-probe", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await setBaseStorage(page);
  await setSeedLoginStorage(page, await createSeedIdentity());
  await page.goto("/#wallet");
  await expect(page.getByLabel("Available balance")).toBeVisible();
  await addContactByNpub(page, (await createSeedIdentity()).npub);
  await page.close();

  const probe = await context.newPage();
  // The closed page's database worker may still be finishing its writes.
  let stored = await storedData(probe);
  await expect
    .poll(async () => {
      const previous = stored;
      stored = await storedData(probe);
      return isDeepStrictEqual(stored, previous);
    })
    .toBe(true);

  const opensOnUpdateMessage = async (
    label: string,
    prepare: (page: Page) => Promise<void>,
  ) => {
    const old = await context.newPage();
    const requests: string[] = [];
    old.on("request", (request) =>
      requests.push(new URL(request.url()).pathname),
    );
    await prepare(old);
    await old.goto("/#wallet");
    await expect(
      old.getByRole("heading", { name: "Update your browser" }),
      label,
    ).toBeVisible();
    await expect(
      old.getByRole("heading", { name: "The app failed to start" }),
    ).toHaveCount(0);
    await old.close();
    expect(await storedData(probe), label).toEqual(stored);
    return requests;
  };

  const withoutBuiltins = await opensOnUpdateMessage(
    "built-ins removed",
    (old) => old.addInitScript(removeNewBuiltins),
  );
  expect(
    withoutBuiltins.filter(
      (path) => !["/", "/icon.svg", "/manifest.webmanifest"].includes(path),
    ),
  ).toEqual([]);
  await opensOnUpdateMessage("main bundle unparseable", (old) =>
    old.route(MAIN_BUNDLE, (route) =>
      route.fulfill({
        contentType: "application/javascript",
        body: "class { #unparseable",
      }),
    ),
  );

  const updated = await context.newPage();
  await stubFiatRates(updated);
  await stubThirdPartyAssets(updated);
  await updated.goto("/#contacts");
  await expect(savedContactRows(updated)).toHaveCount(1);
});
