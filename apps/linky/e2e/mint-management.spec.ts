import { expect, type Page } from "@playwright/test";
import * as Helpe from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";
const SRC_HOST = new URL(Helpe.mintUrl).host;
const DST_HOST = new URL(Helpe.targetMintUrl).host;
const mintBal = async (p: Page, url: string) => {
  await h.open(p, `advanced/mint/${encodeURIComponent(url)}`);
  return Number(
    (await h.lbl(p, "Balance").innerText()).replace(/[^0-9]/g, "") || "0",
  );
};
const setTestMints = async (p: Page, allow: boolean) => {
  await h.open(p, "settings");
  const sw = h.sw(p, "Allow test mints");
  await expect(sw).toBeChecked({ checked: !allow });
  await sw.click();
  await expect(sw).toBeChecked({ checked: allow });
};
h.test(
  "test mints can be hidden and funds move between mints",
  async ({ bootAccount: boot }) => {
    const { page: p } = await boot("A", { singleLoad: true });
    await h.fund(p, 100);
    await h.cnt(p.locator('[aria-live="assertive"]'), 0);
    await setTestMints(p, false);
    await h.wBal(p, 0);
    await h.open(p, "advanced/mints");
    await h.cnt(h.btn(p, SRC_HOST, false), 0);
    await setTestMints(p, true);
    await h.wBal(p, 100);
    await h.open(p, "advanced/mints");
    await h.attr(
      h.btn(p, new RegExp(`^${SRC_HOST}\\b`), false),
      "aria-pressed",
      "true",
    );
    await h.importToken(p, await Helpe.fundToken(16, Helpe.targetMintUrl));
    await expect.poll(() => mintBal(p, Helpe.targetMintUrl)).toBeGreaterThan(0);
    const before = await mintBal(p, Helpe.targetMintUrl);
    await h.open(p, `advanced/mint/${encodeURIComponent(Helpe.mintUrl)}`);
    await h.tid(p, "mint-move-open").click();
    const form = h.tid(p, "mint-move-form");
    await h.teq(form.getByTestId("amount-display"), /^100\s*sat$/i);
    await h.has(form, "Maximum 100 sat");
    const toTarget = h
      .shown(p.getByLabel("To mint"))
      .getByRole("button", { name: DST_HOST });
    await toTarget.click();
    await h.attr(toTarget, "aria-pressed", "true");
    await h.tap(p, "Clear form");
    await h.typeAmount(p, 30);
    await h.tap(p, "Estimate fees");
    const est = h.lbl(p, "Estimate fees");
    await h.has(est, "Leaves this mint (at most)");
    await h.has(est, "30 sat");
    const estTotal = Number(
      (
        await est
          .getByLabel("Leaves this mint (at most)", { exact: true })
          .innerText()
      ).replace(/[^0-9]/g, ""),
    );
    expect(estTotal).toBeGreaterThanOrEqual(30);
    await h.tap(p, "Move");
    await h.be(() => mintBal(p, Helpe.targetMintUrl), before + 30, 60_000);
    const srcAfter = await mintBal(p, Helpe.mintUrl);
    expect(srcAfter).toBeLessThanOrEqual(70);
    expect(srcAfter).toBeGreaterThanOrEqual(100 - estTotal);
  },
);
