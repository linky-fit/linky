import { expect, test } from "@playwright/test";
import vercel from "../vercel.json" with { type: "json" };
import {
  mintUrl,
  targetMintUrl,
} from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";
import { NOSTR_RELAY_URL } from "./helpers/stack";

test.use({ serviceWorkers: "block" });

test("security headers cover the shell, assets, WASM and errors", async ({
  request,
}) => {
  const wasm = (await (await request.get("/sw.js")).text()).match(
    /assets\/[^"]+\.wasm/,
  )?.[0];
  expect(wasm).toBeDefined();
  const paths = [
    "/",
    "/index.html",
    "/icon.svg",
    "/icon-animated.svg",
    "/licenses/Manrope-OFL.txt",
    `/${wasm}`,
    "/missing-security-test",
    "/_expo/static/js/web/missing-security-test.js",
  ];
  for (const p of paths) {
    const res = await request.get(p);
    expect(res.status()).toBe(p.startsWith("/_expo/") ? 404 : 200);
    for (const { key, value } of vercel.headers[0].headers)
      expect(res.headers()[key.toLowerCase()], `${p}: ${key}`).toBe(value);
    if (p === "/" || p === "/index.html")
      expect(res.headers()["cache-control"]).toBe("no-store");
  }
  expect(
    await (await request.get("/licenses/Manrope-OFL.txt")).text(),
  ).toContain("SIL Open Font License");
});

test("built CSP leads the document, blocks injected code and allows local services", async ({
  page: p,
}) => {
  await h.setBaseStorage(p);
  await p.goto("/");
  const firstTag = await p.evaluate(async () =>
    new DOMParser()
      .parseFromString(await (await fetch("/")).text(), "text/html")
      .head.firstElementChild?.getAttribute("http-equiv"),
  );
  expect(firstTag).toBe("Content-Security-Policy");
  expect(
    await p.evaluate(() => document.documentElement.dataset.colorMode),
  ).toBe("light");
  const res = await p.evaluate(async () => {
    const violations: string[] = [];
    const done = new Promise<void>((resolve) => {
      document.addEventListener("securitypolicyviolation", (ev) => {
        if (
          ev.blockedURI === "inline" &&
          violations.push(ev.effectiveDirective) === 2
        )
          resolve();
      });
    });
    const s = Object.assign(document.createElement("script"), {
      textContent: 'document.body.dataset.injectedScript = "ran"',
    });
    const b = document.createElement("button");
    b.setAttribute("onclick", 'document.body.dataset.injectedHandler = "ran"');
    document.body.append(s, b);
    b.click();
    await done;
    b.remove();
    s.remove();
    return {
      violations,
      scriptRan: document.body.dataset.injectedScript,
      handlerRan: document.body.dataset.injectedHandler,
    };
  });
  expect(res.violations.sort()).toEqual(["script-src-attr", "script-src-elem"]);
  expect(res.scriptRan).toBeUndefined();
  expect(res.handlerRan).toBeUndefined();
  for (const m of [mintUrl, targetMintUrl])
    expect(
      await p.evaluate(async (u) => (await fetch(`${u}/v1/info`)).ok, m),
    ).toBe(true);
  expect(
    await p.evaluate(
      (relay) =>
        new Promise<boolean>((res) => {
          const ws = new WebSocket(relay);
          ws.onopen = () => (ws.close(), res(true));
          ws.onerror = () => (ws.close(), res(false));
        }),
      NOSTR_RELAY_URL,
    ),
  ).toBe(true);
});

test("the app cannot be embedded even by the same origin", async ({
  page: p,
}) => {
  await p.route("**/security-frame-host", (rt) =>
    rt.fulfill({
      contentType: "text/html",
      body: '<iframe src="/index.html"></iframe>',
    }),
  );
  const blocked = p.waitForEvent("console", (m) =>
    m.text().includes("frame-ancestors"),
  );
  await p.goto("/security-frame-host");
  await blocked;
  await h.cnt(p.frameLocator("iframe").locator("#root"), 0);
});
