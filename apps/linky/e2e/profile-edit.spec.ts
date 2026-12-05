import { createHash } from "node:crypto";
import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { Schema } from "effect";
import {
  generateSecretKey,
  getPublicKey,
  nip19,
  SimplePool,
} from "nostr-tools";
import { MOBILE_VIEWPORT, setBaseStorage } from "./helpers/appState";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import {
  npubToHex,
  publishProfileToRelay,
  waitForProfileStatusOnRelay,
} from "./helpers/relay";
import { expectRoute, onExpoBuild, openRoute } from "./helpers/routes";
import { NOSTR_RELAY_URL } from "./helpers/stack";
import { shown } from "./helpers/targets";
import { AVATAR_SIZE_PX } from "../src/platform/avatarCrop";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";

test.use({ serviceWorkers: "block", viewport: MOBILE_VIEWPORT });

const decodeProfileContent = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

// An identity switch sets #contacts, then reloads the page; the Expo app reloads on the screen it was on.
const switchIdentityAndAwaitReload = async (
  page: Page,
  button: Locator,
): Promise<void> => {
  const reloaded = page.waitForEvent("load");
  await button.click();
  await reloaded;
  if (onExpoBuild()) await expectRoute(page, "settings/nostr-identity");
  else await expect(page).toHaveURL(/#contacts$/);
};

/** Opens `route`: the Vite app by its hash, the Expo app by navigating, which keeps its in-memory state. */
const openScreen = (page: Page, route: string) =>
  onExpoBuild() ? openRoute(page, route) : page.goto(`/#${route}`);

const pickPhoto = async (page: Page, color: string): Promise<void> => {
  const png = await page.evaluate((fill) => {
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas context");
    context.fillStyle = fill;
    context.fillRect(0, 0, 96, 64);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }, color);
  const chooser = page.waitForEvent("filechooser");
  await shown(page.getByRole("button", { name: /Upload photo/ })).click();
  await (
    await chooser
  ).setFiles({
    name: "avatar.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await shown(
    page.getByRole("button", { name: "Use crop", exact: true }),
  ).click();
};

test("profile edits save after switching to a custom identity", async ({
  page,
}) => {
  const secretKey = generateSecretKey();
  const pubkey = getPublicKey(secretKey);
  await setBaseStorage(page);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  const photos = new Map<string, Buffer>();
  const servePhotos = async (route: Route) => {
    const request = route.request();
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (request.method() === "PUT") {
      const body = request.postDataBuffer();
      if (!body) throw new Error("Empty photo upload");
      expect(request.headers()["content-type"]).toBe("image/jpeg");
      expect(body.subarray(0, 2).toString("hex")).toBe("ffd8");
      const sha256 = createHash("sha256").update(body).digest("hex");
      expect(request.headers()["x-sha-256"]).toBe(sha256);
      const url = `https://blossom.primal.net/${sha256}.jpg`;
      photos.set(url, body);
      await route.fulfill({ headers, json: { url, sha256 } });
      return;
    }
    const body = photos.get(request.url());
    if (!body) throw new Error(`Unknown photo ${request.url()}`);
    await route.fulfill({ headers, body, contentType: "image/jpeg" });
  };
  await page.route("https://blossom.primal.net/**", servePhotos);
  await page.addInitScript((nsec) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: async () => nsec, writeText: async () => {} },
    });
  }, nip19.nsecEncode(secretKey));

  await page.goto("/");
  await page.getByRole("button", { name: "Create a profile" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Alice");
  await page.getByRole("button", { name: "Continue" }).click();
  await pickPhoto(page, "#3498db");
  await page.getByRole("button", { name: "Confirm profile" }).click();
  // The Expo app opens the wallet after onboarding.
  if (onExpoBuild()) await expectRoute(page, "wallet");
  else await expect(page.getByTestId("profile-qr-button")).toBeVisible();
  expect(photos.size).toBe(1);
  await openScreen(page, "profile/edit");
  await expect(shown(page.getByLabel("Name", { exact: true }))).toHaveValue(
    "Alice",
  );

  await openScreen(page, "settings/nostr-identity");
  const paste = shown(
    page.getByRole("button", {
      name: "Paste a custom Nostr identity",
    }),
  );
  // The pasted identity has no profile, so Linky switches without asking.
  await switchIdentityAndAwaitReload(page, paste);
  await openScreen(page, "settings/nostr-identity");
  await expect(
    shown(
      page.getByRole("button", { name: "Switch back to the derived identity" }),
    ),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("linky.nostr_identity_source.v1"),
      ),
    )
    .toBe("custom");
  const keySwitchTime = nowSeconds();
  const customKeyAddress = `${nip19.npubEncode(pubkey)}@linky.fit`;

  await openScreen(page, "profile");
  await expect(shown(page.getByTestId("profile-detail"))).toContainText(
    "Alice",
  );
  await shown(page.getByRole("button", { name: "Edit", exact: true })).click();
  await expect(
    shown(
      page.getByRole("textbox", { name: "Lightning address", exact: true }),
    ),
  ).toHaveValue(customKeyAddress);
  await shown(page.getByLabel("Name", { exact: true })).fill("Alice updated");
  await shown(page.getByLabel("Status", { exact: true })).fill("Available");
  await pickPhoto(page, "#e74c3c");
  // Kind-0 replacements need a later second than the key-switch publish.
  await expect.poll(nowSeconds).toBeGreaterThan(keySwitchTime);
  await shown(page.getByRole("button", { name: "Save changes" })).click();
  await expect(shown(page.getByTestId("profile-detail"))).toContainText(
    "Alice updated",
  );
  await waitForProfileStatusOnRelay(nip19.npubEncode(pubkey), "Available");

  const pool = new SimplePool();
  try {
    const events = await pool.querySync([NOSTR_RELAY_URL], {
      authors: [pubkey],
      kinds: [0],
    });
    const newest = events.sort((a, b) => b.created_at - a.created_at)[0];
    const metadata = Schema.decodeUnknownSync(
      Schema.fromJsonString(
        Schema.Struct({
          name: Schema.String,
          lud16: Schema.String,
          picture: Schema.String,
        }),
      ),
    )(newest?.content);
    expect(photos.size).toBe(2);
    expect(metadata).toEqual({
      name: "Alice updated",
      lud16: customKeyAddress,
      picture: [...photos.keys()][1],
    });

    await test.step("an independent reader loads the photo URL published on Nostr", async () => {
      const reader = await page.context().newPage();
      try {
        await reader.route("https://blossom.primal.net/**", servePhotos);
        await reader.goto(metadata.picture);
        await expect
          .poll(() =>
            reader
              .locator("img")
              .evaluate((image: HTMLImageElement) => image.naturalWidth),
          )
          .toBe(AVATAR_SIZE_PX);
      } finally {
        await reader.close();
      }
    });

    await test.step("switching back to the derived identity keeps the custom one attached", async () => {
      await openScreen(page, "settings/nostr-identity");
      const switchBack = shown(
        page.getByRole("button", {
          name: "Switch back to the derived identity",
        }),
      );
      await switchBack.click();
      // The second press confirms; the derived identity keeps its own profile, so Linky asks nothing more.
      await switchIdentityAndAwaitReload(page, switchBack);
      await expect
        .poll(() =>
          page.evaluate(() =>
            localStorage.getItem("linky.nostr_identity_source.v1"),
          ),
        )
        .toBe("derived");
      await openScreen(page, "settings/nostr-identity");
      await expect(
        shown(page.getByRole("button", { name: "Use this identity" })),
      ).toBeVisible();
      await expect(switchBack).toHaveCount(0);
      const remove = shown(
        page.getByRole("button", { name: "Remove identity" }),
      );
      await remove.click();
      await remove.click();
      await expect(
        shown(
          page.getByRole("button", { name: "Paste a custom Nostr identity" }),
        ),
      ).toBeVisible();
    });
  } finally {
    pool.close([NOSTR_RELAY_URL]);
  }
});

test("switching to a custom identity with a profile lets the user keep the Linky profile, import the Nostr one, or cancel", async ({
  page,
}) => {
  const bob = generateSecretKey();
  const carol = generateSecretKey();
  const bobNpub = nip19.npubEncode(getPublicKey(bob));
  const carolNpub = nip19.npubEncode(getPublicKey(carol));
  await publishProfileToRelay(nip19.nsecEncode(bob), {
    name: "Bob",
    about: "Bob's bio",
    website: "https://bob.example",
  });
  await publishProfileToRelay(nip19.nsecEncode(carol), {
    name: "Carol",
    website: "https://carol.example",
  });
  const existingProfileTime = nowSeconds();
  await setBaseStorage(page);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => sessionStorage.getItem("test.clipboard") ?? "",
        writeText: async () => {},
      },
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Create a profile" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Alice");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Confirm profile" }).click();
  // The Expo app opens the wallet after onboarding.
  if (onExpoBuild()) await expectRoute(page, "wallet");
  else await expect(page.getByTestId("profile-qr-button")).toBeVisible();

  const pool = new SimplePool();
  const newestRelayProfile = async (npub: string) => {
    const events = await pool.querySync([NOSTR_RELAY_URL], {
      authors: [npubToHex(npub)],
      kinds: [0],
    });
    const newest = events.sort((a, b) => b.created_at - a.created_at)[0];
    return newest ? decodeProfileContent(newest.content) : null;
  };
  const identitySource = () =>
    page.evaluate(() => localStorage.getItem("linky.nostr_identity_source.v1"));
  const choice = shown(page.getByTestId("identity-profile-choice"));
  const preview = shown(page.getByTestId("identity-profile-preview"));
  const button = (name: string) =>
    shown(page.getByRole("button", { name, exact: true }));
  /** Pastes the identity; a custom one in use is first switched away from and removed. */
  const requestSwitch = async (secretKey: Uint8Array) => {
    await openRoute(page, "settings/nostr-identity");
    if ((await identitySource()) === "custom") {
      const switchBack = button("Switch back to the derived identity");
      await switchBack.click();
      await switchIdentityAndAwaitReload(page, switchBack);
      await openRoute(page, "settings/nostr-identity");
      const remove = button("Remove identity");
      await remove.click();
      await remove.click();
    }
    await page.evaluate(
      (nsec) => sessionStorage.setItem("test.clipboard", nsec),
      nip19.nsecEncode(secretKey),
    );
    await button("Paste a custom Nostr identity").click();
    await expect(choice).toBeVisible();
  };
  const switchIdentity = async () => {
    await expect.poll(nowSeconds).toBeGreaterThan(existingProfileTime);
    await switchIdentityAndAwaitReload(page, button("Switch identity"));
  };

  try {
    await test.step("cancel keeps the current identity", async () => {
      await requestSwitch(bob);
      await button("Cancel").click();
      await expect(choice).toBeHidden();
      if (onExpoBuild()) await expectRoute(page, "settings/nostr-identity");
      else await expect(page).toHaveURL(/#settings\/nostr-identity$/);
      expect(await identitySource()).not.toBe("custom");
      expect(await newestRelayProfile(bobNpub)).toEqual({
        name: "Bob",
        about: "Bob's bio",
        website: "https://bob.example",
      });
    });

    await test.step("using the Nostr profile imports it with the Linky address", async () => {
      await requestSwitch(bob);
      await expect(preview).toContainText("Alice");
      await shown(
        page.getByRole("radio", { name: "Use Nostr profile" }),
      ).click();
      await expect(preview).toContainText("Bob's bio");
      await expect(preview).toContainText(`${bobNpub}@linky.fit`);
      await switchIdentity();
      await expect.poll(identitySource).toBe("custom");
      await expect
        .poll(() => newestRelayProfile(bobNpub))
        .toEqual({
          name: "Bob",
          about: "Bob's bio",
          website: "https://bob.example",
          lud16: `${bobNpub}@linky.fit`,
        });
      await openRoute(page, "profile");
      await expect(shown(page.getByTestId("profile-detail"))).toContainText(
        "Bob",
      );
    });

    await test.step("keeping the Linky profile overwrites the identity's own", async () => {
      // Pasting another identity first returns to Alice, so hers is the Linky profile on offer.
      await requestSwitch(carol);
      await expect(preview).toContainText("Alice");
      await switchIdentity();
      await expect
        .poll(() => newestRelayProfile(carolNpub))
        .toMatchObject({
          name: "Alice",
          website: "https://carol.example",
          lud16: `${carolNpub}@linky.fit`,
        });
    });
  } finally {
    pool.close([NOSTR_RELAY_URL]);
  }
});
