import { expect, test } from "@playwright/test";
import vercel from "../vercel.json" with { type: "json" };
import { setBaseStorage } from "./helpers/appState";
import { NOSTR_RELAY_URL } from "./helpers/stack";
import {
  mintUrl,
  targetMintUrl,
} from "../../../packages/linkshu/tests/integration/helpers";

test.use({ serviceWorkers: "block" });

test("security headers cover the shell, assets, WASM and errors", async ({
  request,
}) => {
  // Evolu's SQLite wasm is a hashed asset, which the service worker precaches; Metro keeps its package path.
  const wasm = (await (await request.get("/sw.js")).text()).match(
    /assets\/[^"]+\.wasm/,
  )?.[0];
  expect(wasm).toBeDefined();
  for (const path of [
    "/",
    "/index.html",
    "/icon.svg",
    "/icon-animated.svg",
    "/licenses/Manrope-OFL.txt",
    `/${wasm}`,
    "/missing-security-test",
    "/_expo/static/js/web/missing-security-test.js",
  ]) {
    const response = await request.get(path);
    // The app routes with paths, so its server answers an unknown path with the app, but a missing bundle with 404.
    expect(response.status()).toBe(path.startsWith("/_expo/") ? 404 : 200);
    for (const { key, value } of vercel.headers[0].headers) {
      expect(response.headers()[key.toLowerCase()], `${path}: ${key}`).toBe(
        value,
      );
    }
    if (path === "/" || path === "/index.html") {
      expect(response.headers()["cache-control"]).toBe("no-store");
    }
  }
  // The bundled Manrope ships with its licence, as the Vite build served it.
  expect(
    await (await request.get("/licenses/Manrope-OFL.txt")).text(),
  ).toContain("SIL Open Font License");
});

// Script hashing and the policy text are covered by src/platform/contentSecurityPolicy.web.test.ts and scripts/indexHtml.test.ts.
test("built CSP leads the document, blocks injected code and allows local services", async ({
  page,
}) => {
  await setBaseStorage(page);
  await page.goto("/");
  // The served document, because Tamagui and react-native-web prepend style tags at runtime.
  const firstTag = await page.evaluate(async () =>
    new DOMParser()
      .parseFromString(await (await fetch("/")).text(), "text/html")
      .head.firstElementChild?.getAttribute("http-equiv"),
  );
  expect(firstTag).toBe("Content-Security-Policy");
  // The page's inline color mode script ran under the policy: Playwright's light scheme paints light.
  expect(
    await page.evaluate(() => document.documentElement.dataset.colorMode),
  ).toBe("light");

  const violations = await page.evaluate(async () => {
    const violations: string[] = [];
    const blocked = new Promise<void>((resolve) => {
      document.addEventListener("securitypolicyviolation", (event) => {
        if (event.blockedURI === "inline") {
          violations.push(event.effectiveDirective);
          if (violations.length === 2) resolve();
        }
      });
    });
    const script = document.createElement("script");
    script.textContent = 'document.body.dataset.injectedScript = "ran"';
    document.body.append(script);
    const button = document.createElement("button");
    button.setAttribute(
      "onclick",
      'document.body.dataset.injectedHandler = "ran"',
    );
    document.body.append(button);
    button.click();
    await blocked;
    button.remove();
    script.remove();
    return {
      violations,
      scriptRan: document.body.dataset.injectedScript,
      handlerRan: document.body.dataset.injectedHandler,
    };
  });
  expect(violations.violations.sort()).toEqual([
    "script-src-attr",
    "script-src-elem",
  ]);
  expect(violations.scriptRan).toBeUndefined();
  expect(violations.handlerRan).toBeUndefined();

  for (const mint of [mintUrl, targetMintUrl]) {
    expect(
      await page.evaluate(
        async (mint) => (await fetch(`${mint}/v1/info`)).ok,
        mint,
      ),
    ).toBe(true);
  }
  expect(
    await page.evaluate(
      (relay) =>
        new Promise<boolean>((resolve) => {
          const socket = new WebSocket(relay);
          socket.onopen = () => {
            socket.close();
            resolve(true);
          };
          socket.onerror = () => {
            socket.close();
            resolve(false);
          };
        }),
      NOSTR_RELAY_URL,
    ),
  ).toBe(true);
});

test("the app cannot be embedded even by the same origin", async ({ page }) => {
  await page.route("**/security-frame-host", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<iframe src="/index.html"></iframe>',
    }),
  );
  const blocked = page.waitForEvent("console", (message) =>
    message.text().includes("frame-ancestors"),
  );
  await page.goto("/security-frame-host");
  await blocked;
  await expect(page.frameLocator("iframe").locator("#root")).toHaveCount(0);
});
