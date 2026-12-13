import { expect, test, type Page } from "@playwright/test";
import * as h from "./helpers";

const logins: ReadonlyArray<[string, (p: Page) => Promise<void>]> = [
  [
    "a new profile",
    async (p) => {
      await p.goto("/");
      for (const name of ["Create a profile", "Continue", "Confirm profile"])
        await p.getByRole("button", { name }).click();
      await h.at(p, "wallet");
    },
  ],
  [
    "a device upgraded with the account on it",
    async (p) => h.setSeedLoginStorage(p, await h.mkId()),
  ],
];

for (const [device, login] of logins) {
  test(`${device} writes before the Evolu relay answers`, async ({
    page: p,
  }) => {
    const relay = await h.startSilentEvoluRelay();
    try {
      const errors = h.watchAppErrors(p, device);
      await p.setViewportSize(h.MOBILE_VIEWPORT);
      await h.prep(p);
      await h.holdEvoluRelay(p, relay);
      await login(p);
      const cid = await h.addC(p, (await h.mkId()).npub);
      await expect
        .poll(() => h.col(p, "contacts", "contact", "id"))
        .toContain(cid);
      expect(relay.hasReceivedRequest()).toBe(true);
      expect(await h.isHydrated(p)).toBe(false);
      errors.assertClean();
    } finally {
      await relay.close();
    }
  });
}
