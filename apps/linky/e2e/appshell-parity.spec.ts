import { createSlip39Share } from "@linky-fit/identity";
import { test } from "@playwright/test";
import { Effect } from "effect";
import * as h from "./helpers";

test.use({ serviceWorkers: "block" });
test("restores an account when private browsing disables OPFS", async ({
  page: p,
}) => {
  const share = await Effect.runPromise(createSlip39Share());
  await h.prep(p);
  await p.addInitScript(() =>
    Object.defineProperty(navigator.storage, "getDirectory", {
      configurable: true,
      writable: true,
      value: () =>
        Promise.reject(
          new DOMException("OPFS is unavailable", "NotSupportedError"),
        ),
    }),
  );
  await p.setViewportSize(h.MOBILE_VIEWPORT);
  await h.go(p, "wallet");
  await p
    .getByRole("button", { name: "Continue with temporary session" })
    .click();
  await p.getByRole("button", { name: "I already have a profile" }).click();
  const reloaded = p.waitForEvent("load");
  await p.getByLabel("Word 1", { exact: true }).fill(share);
  await reloaded;
  await h.go(p, "wallet");
  await h.see(p.getByLabel("Available balance"), 30_000);
  await h.cnt(
    p.getByRole("button", { name: "Continue with temporary session" }),
    0,
  );
});
