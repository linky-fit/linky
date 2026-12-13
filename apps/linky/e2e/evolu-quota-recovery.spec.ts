import { expect, type Page } from "@playwright/test";
import * as h from "./helpers";
import { EVOLU_QUOTA_RELAY_URL, EVOLU_RELAY_URL } from "./helpers/stack";

h.test.use({ actionTimeout: 20_000 });
const addRecoveryRelay = async (p: Page) => {
  await h.open(p, `evolu-server/${encodeURIComponent(EVOLU_RELAY_URL)}`);
  await h.cnt(h.btn(p, "Clear Evolu storage"), 0);
  await h.sw(p, "Offline").click();
  const reloadNow = h.btn(p, "Reload now");
  await h.see(reloadNow);
  await Promise.all([p.waitForEvent("load"), reloadNow.click()]);
  await h.open(p, "wallet");
  await h.waitForNetworkReady(p);
};

h.test(
  "adding a relay with capacity syncs quota-rejected token history and spent marks",
  async ({ bootAccount: boot }) => {
    const id = await h.mkId();
    const opts = {
      identity: id,
      assets: false,
      serviceWorkers: "allow" as const,
      setup: (p: Page) => h.setRelays(p, EVOLU_QUOTA_RELAY_URL),
    };
    const [src, second] = await Promise.all([
      boot("over quota", opts),
      boot("stale device", opts),
    ]);
    const mintRes: number[] = [];
    await h.fund(src.page, 512);
    await h.eqBal(second.page, 512);
    await h.open(second.page, "wallet/tokens/proofs");
    await h.has(h.availableProofs(second.page), "Available · 512 sat");
    await second.page.close();
    for (let i = 0; i < 12; i += 1) {
      await h.open(src.page, "wallet/token/emit");
      await h.tap(src.page, "2");
      await h.tap(src.page, "Issue");
      await h.routeMatch(src.page, /^wallet\/token\/[0-9a-f]{16}$/);
    }
    await h.open(src.page, "evolu-servers");
    await h.has(
      h.shown(src.page.getByRole("alert")),
      "Sync storage limit reached",
    );
    await expect(h.btn(src.page, "Clear SQLite file")).toBeDisabled();
    await h.wBal(src.page, 476);
    await addRecoveryRelay(src.page);
    second.page = await second.context.newPage();
    second.errors = h.watchAppErrors(second.page, second.label);
    await second.page.route("**/v1/checkstate", (rt) =>
      rt.abort("internetdisconnected"),
    );
    second.page.on("response", (res) => {
      if (new URL(res.url()).pathname === "/v1/checkstate")
        mintRes.push(res.status());
    });
    await addRecoveryRelay(second.page);
    for (const d of [src, second]) {
      await h.eqBal(d.page, 476);
      await h.reload(d.page);
      await h.eqBal(d.page, 476);
    }
    await h.open(second.page, "wallet/tokens/proofs");
    await h.has(h.availableProofs(second.page), "Available · 476 sat");
    expect(mintRes).toEqual([]);
  },
);
