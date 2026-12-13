import { expect, test } from "@playwright/test";
import { NOSTR_SLIP39_SEED_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { deriveNostrKeysFromSlip39 } from "@linky-fit/linky-core/utils/slip39Nostr";
import * as h from "./helpers";

test.describe("password save with service workers allow", () => {
  test.use({ serviceWorkers: "allow" });
  test("signup and manual backup keep the seed off HTTP when saved", async ({
    page: p,
    context,
  }) => {
    const errors = h.watchAppErrors(p, "fresh signup");
    const reqs: { url: string; body: string }[] = [];
    context.on("request", (r) =>
      reqs.push({ url: r.url(), body: r.postData() ?? "" }),
    );
    await p.setViewportSize(h.MOBILE_VIEWPORT);
    await h.prep(p, undefined, false);
    await p.addInitScript(() => {
      Object.defineProperty(navigator, "credentials", {
        configurable: true,
        value: {
          store: async (cred: { id: string; password: string }) => {
            const n =
              +(sessionStorage.getItem("e2e.password-save-count") ?? 0) + 1;
            sessionStorage.setItem("e2e.password-save-count", String(n));
            sessionStorage.setItem("e2e.saved-credential-id", cred.id);
            sessionStorage.setItem("e2e.saved-password", cred.password);
            return cred;
          },
        },
      });
    });
    await p.goto("/");
    await h.be(() => h.swCtrl(p), true);
    for (const name of ["Create a profile", "Continue", "Confirm profile"])
      await p.getByRole("button", { name }).click();
    await h.at(p, "wallet");
    const seed = await h.ls(p, NOSTR_SLIP39_SEED_STORAGE_KEY);
    if (!seed) throw new Error("Signup did not persist its recovery seed");
    const id = await deriveNostrKeysFromSlip39(seed);
    if (!id) throw new Error("Signup seed did not derive an identity");
    const checkCred = async () =>
      expect(await h.ss(p, "e2e.saved-credential-id")).toBe(
        `linky.seed:${id.npub}`,
      );
    const checkNoLeaks = () => {
      expect(
        reqs.filter(
          ({ url }) => new URL(url).pathname === "/password-save.html",
        ),
      ).toHaveLength(0);
      const encs = [
        seed,
        encodeURIComponent(seed),
        new URLSearchParams({ password: seed }).toString().slice(9),
      ];
      expect(
        reqs.some(({ url, body }) =>
          encs.some((e) => url.includes(e) || body.includes(e)),
        ),
      ).toBe(false);
    };
    await checkCred();
    checkNoLeaks();
    await h.open(p, "settings/master-keys");
    await h.tap(p, "Save to passwords", false);
    await h.see(h.txt(p, "Password manager save requested."));
    expect(Number((await h.ss(p, "e2e.password-save-count")) ?? "0")).toBe(2);
    checkNoLeaks();
    await checkCred();
    expect(await h.ss(p, "e2e.saved-password")).toBe(
      await h.ls(p, NOSTR_SLIP39_SEED_STORAGE_KEY),
    );
    const cid = await h.addC(p, (await h.mkId()).npub);
    const msg = "First message after signing up";
    await h.chat(p, msg);
    const bubble = h.bubbles(p).filter({ hasText: msg });
    await h.see(bubble);
    await p.reload();
    await h.at(p, `chat/${cid}`);
    await h.see(bubble);
    await h.ctab(p, 1);
    await h.cards(p).click();
    await h.at(p, `chat/${cid}`);
    await h.see(bubble);
    checkNoLeaks();
    errors.assertClean();
  });
});
