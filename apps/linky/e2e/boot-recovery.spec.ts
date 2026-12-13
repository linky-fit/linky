import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { BOOT_DIAGNOSTIC_TEST_PHRASES } from "../src/platform/bootDiagnosticSecrets.fixture";
import * as h from "./helpers";

test.use({ serviceWorkers: "block" });

test("Evolu's SQLite rides out a pool lock failure before or after other acquisitions and keeps local contacts", async ({
  page: p,
}) => {
  await p.setViewportSize(h.MOBILE_VIEWPORT);
  await h.prep(p, await h.mkId());
  await h.setRelays(p);
  await h.go(p, "wallet");
  await h.see(p.getByLabel("Available balance"));
  await h.addC(p, (await h.mkId()).npub);
  await h.ctab(p, 1);
  let faults = 0;
  p.on("console", (m) => {
    if (m.text() === "pool lock fault injected") faults += 1;
  });
  let timing: "before" | "after" | null = null;
  await p.route(h.EVOLU_WORKER_BUNDLE, async (rt) => {
    if (!timing) return rt.continue();
    const fault = `const openH = FileSystemFileHandle.prototype.createSyncAccessHandle; let failed = false;
FileSystemFileHandle.prototype.createSyncAccessHandle = async function (...a) {
  if (this.name.startsWith(".")) return openH.apply(this, a);
  if (!failed) { failed = true; console.log("pool lock fault injected"); if (${timing === "after"}) await new Promise((r) => setTimeout(r, 100)); throw new DOMException("Injected pool lock conflict", "NoModificationAllowedError"); }
  const h = await openH.apply(this, a); if (${timing === "before"}) await new Promise((r) => setTimeout(r, 100)); return h;
};\n`;
    timing = null;
    const response = await rt.fetch();
    await rt.fulfill({ response, body: fault + (await response.text()) });
  });
  for (const when of ["before", "after"] as const) {
    const before = faults;
    timing = when;
    await p.reload();
    await h.cnt(h.cards(p), 1);
    expect(faults).toBe(before + 1);
  }
  await p.reload();
  await h.cnt(h.cards(p), 1);
});

test("redacts stored diagnostics before shell recovery and export", async ({
  page: p,
}) => {
  await h.stubFiatRates(p);
  await h.stubThirdPartyAssets(p);
  const [nsec, cashu] = [`nsec1${"q".repeat(58)}`, `cashuA${"a".repeat(40)}`];
  const leaky = (currentStage: string) => ({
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
  await p.addInitScript((prev) => {
    Reflect.set(window, "__linkyBootWatchdogMs", 50);
    if (sessionStorage.getItem("linky.test.diagnostics-seeded") !== null)
      return;
    sessionStorage.clear();
    Object.assign(sessionStorage, {
      "linky.test.diagnostics-seeded": "1",
      "linky.boot.shell_recovery_at.v1": String(Date.now()),
      "linky.boot.diagnostics.previous.v1": JSON.stringify(prev),
    });
  }, leaky("import-evolu"));
  await p.route(h.MAIN_BUNDLE, (rt) => rt.abort());
  const check = (text: string, stage: string) => {
    expect(text).toContain(stage);
    expect(text).toContain("[redacted recovery phrase]");
    for (const s of ["lilac", "abandon"])
      expect(text.toLowerCase()).not.toContain(s);
    for (const s of [nsec, cashu]) expect(text).not.toContain(s);
  };
  const stored = () => p.evaluate(() => JSON.stringify(sessionStorage));
  const dlBtn = p.getByRole("button", { name: "Download diagnostics" });
  await p.goto("/");
  await h.see(dlBtn);
  check(await stored(), "import-evolu");
  await p.evaluate(
    (c) =>
      sessionStorage.setItem(
        "linky.boot.diagnostics.current.v1",
        JSON.stringify(c),
      ),
    leaky("import-app"),
  );
  await p.reload();
  await h.see(dlBtn);
  check(await stored(), "import-app");
  await p.evaluate((ps) => {
    sessionStorage.setItem(
      "linky.boot.diagnostics.current.v1",
      JSON.stringify({
        currentStage: "render-failed",
        message: ps[0],
        words: ps[1]?.split(" "),
      }),
    );
    history.replaceState(null, "", `/${encodeURIComponent(ps[0] ?? "")}`);
  }, BOOT_DIAGNOSTIC_TEST_PHRASES);
  const dl = p.waitForEvent("download");
  await dlBtn.click();
  const report = await readFile((await (await dl).path())!, "utf8");
  expect(report).toContain("render-failed");
  check(report, "import-app");
});
