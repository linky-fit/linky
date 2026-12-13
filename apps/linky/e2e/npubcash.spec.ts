import { expect } from "@playwright/test";
import { targetMintUrl } from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";

h.test(
  "a payment to the address is minted from its quote, and a new default mint reaches the server",
  async ({ bootAccount }) => {
    h.test.setTimeout(120_000);
    const { page: p, identity } = await bootAccount("owner");
    await h.payLightningAddress(identity.npub, 300);
    await h.eqBal(p, 300);

    await h.go(p, "advanced/mints/new");
    await p.getByLabel("Mint URL").fill(targetMintUrl);
    await p.getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(() => h.routeOf(p)).toMatch(/^advanced\/mint\//);
    expect((await h.fetchUserInfo(identity.nsec)).mintUrl).toBe(targetMintUrl);
  },
);
