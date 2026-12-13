import { expect, test, type Page } from "@playwright/test";
import { isDeepStrictEqual } from "node:util";
import * as h from "./helpers";

test.use({ serviceWorkers: "block", viewport: h.MOBILE_VIEWPORT });
const storedData = async (p: Page) => {
  await p.goto("/storage-probe");
  return p.evaluate(async () => {
    const digest = async (f: Blob) =>
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", await f.arrayBuffer()),
        ),
        (b) => b.toString(16).padStart(2, "0"),
      ).join("");
    const files: Record<string, string> = {};
    const walk = async (dir: FileSystemDirectoryHandle, pre: string) => {
      // @ts-expect-error OPFS FileSystemDirectoryHandle.values() is not in TS's DOM lib yet
      for await (const e of dir.values()) {
        const n = `${pre}/${e.name}`;
        if (e.kind === "directory") await walk(e, n);
        else files[n] = await digest(await e.getFile());
      }
    };
    await walk(await navigator.storage.getDirectory(), "");
    return {
      files,
      localStorage: Object.fromEntries(
        Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]),
      ),
      indexedDb: (await indexedDB.databases())
        .map((d) => `${d.name}@${d.version}`)
        .sort(),
      caches: await caches.keys(),
      serviceWorkers: (await navigator.serviceWorker.getRegistrations()).length,
    };
  });
};

test("an old browser opens the Expo build on the update message, shows the recovery seed on a tap, and its data stays for the updated one", async ({
  context,
  page: p,
}) => {
  await context.route("**/storage-probe", (rt) =>
    rt.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  const id = await h.mkId();
  await h.prep(p, id);
  await h.go(p, "wallet");
  await h.see(p.getByLabel("Available balance"));
  await h.addC(p, (await h.mkId()).npub);
  await p.close();
  const probe = await context.newPage();
  let stored = await storedData(probe);
  await h.be(async () => {
    const prev = stored;
    stored = await storedData(probe);
    return isDeepStrictEqual(stored, prev);
  }, true);
  const old = await context.newPage();
  const reqs: string[] = [];
  old.on("request", (r) => reqs.push(new URL(r.url()).pathname));
  await old.addInitScript(() => {
    for (const [obj, prop] of [
      [Array, "fromAsync"],
      [Array.prototype, "toReversed"],
      [Array.prototype, "toSorted"],
      [Array.prototype, "toSpliced"],
      [Promise, "withResolvers"],
      [Set.prototype, "difference"],
      [String.prototype, "isWellFormed"],
    ] as const)
      Reflect.deleteProperty(obj, prop);
  });
  await h.go(old, "wallet");
  await h.see(h.hdg(old, "Update your browser"));
  await h.cnt(h.hdg(old, "The app failed to start"), 0);
  await h.cnt(old.getByText(id.share), 0);
  await old.getByRole("button", { name: "Show recovery seed" }).click();
  await h.teq(old.locator("#linky-account-secret"), id.share);
  await old.close();
  expect(await storedData(probe)).toEqual(stored);
  const allowed = [
    "/",
    "/icon.svg",
    "/icon-animated.svg",
    "/manifest.webmanifest",
  ];
  expect(reqs.filter((x) => !allowed.includes(x))).toEqual([]);
  const updated = await context.newPage();
  await h.stubFiatRates(updated);
  await h.stubThirdPartyAssets(updated);
  await h.go(updated, "contacts");
  await h.cnt(h.savedContactRows(updated), 1);
});
