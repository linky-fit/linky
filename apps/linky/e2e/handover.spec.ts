// The nightly switch: a browser that ran the released Vite build opens this
// build on the same origin, its service worker included, and later rolls back.
// It needs the released build's files, made with this stack's endpoints, in
// LINKY_E2E_RELEASE_DIST (`bun run e2e release linky-v26.12.1 <dir>`). Without
// them it skips, except in CI, which builds them.
import {
  expect,
  test,
  type BrowserContext,
  type Page,
  type Response,
  type Route,
  type WebSocketRoute,
} from "@playwright/test";
import { Schema } from "effect";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  mintUrl,
  targetMintUrl,
} from "../../../packages/linkshu/tests/integration/helpers";
import {
  MOBILE_VIEWPORT,
  readBalanceSat,
  setBaseStorage,
} from "./helpers/appState";
import { savedContactRows } from "./helpers/contacts";
import { expectNoBootErrorPanel, watchAppErrors } from "./helpers/diagnostics";
import {
  startHandoverOrigin,
  startSwitchableRelay,
} from "./helpers/handoverOrigin";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { shown } from "./helpers/targets";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { EVOLU_RELAY_URL } from "./helpers/stack";

const releaseDist = process.env.LINKY_E2E_RELEASE_DIST;

test.skip(
  !releaseDist && !process.env["CI"],
  "LINKY_E2E_RELEASE_DIST names no released build",
);
test.use({
  viewport: MOBILE_VIEWPORT,
  // Chrome treats a document Playwright serves as public and would refuse its requests to the stack on localhost.
  launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] },
});

const MintQuote = Schema.Struct({
  quote: Schema.String,
  request: Schema.String,
});
const QuoteState = Schema.Struct({ state: Schema.String });
const MeltQuoteChange = Schema.Struct({
  change: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.Struct({ amount: Schema.Number }))),
  ),
});
const Amounts = Schema.Array(Schema.Struct({ amount: Schema.Number }));
const SwapRequest = Schema.Struct({ inputs: Amounts, outputs: Amounts });
const sumOf = (items: ReadonlyArray<{ readonly amount: number }>) =>
  items.reduce((sum, { amount }) => sum + amount, 0);
const MeltRequest = Schema.Struct({
  quote: Schema.String,
  inputs: Schema.Array(Schema.Struct({ amount: Schema.Number })),
});
const Melts = Schema.Array(
  Schema.Struct({
    status: Schema.String,
    quoteId: Schema.NullOr(Schema.String),
    heldProofs: Schema.Number,
  }),
);

const quoteAt = async (mint: string, sats: number) =>
  Schema.decodeUnknownSync(MintQuote)(
    await (
      await fetch(`${mint}/v1/mint/quote/bolt11`, {
        body: JSON.stringify({ amount: sats, unit: "sat" }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      })
    ).json(),
  );

const quoteStateAt = async (
  mint: string,
  kind: "mint" | "melt",
  quote: string,
) =>
  Schema.decodeUnknownSync(QuoteState)(
    await (await fetch(`${mint}/v1/${kind}/quote/bolt11/${quote}`)).json(),
  ).state;

/** The change the mint returned for a paid melt, by its own record of the quote. */
const meltChangeAt = async (mint: string, quote: string): Promise<number> =>
  (
    Schema.decodeUnknownSync(MeltQuoteChange)(
      await (await fetch(`${mint}/v1/melt/quote/bolt11/${quote}`)).json(),
    ).change ?? []
  ).reduce((sum, { amount }) => sum + amount, 0);

const RELEASE_DOCUMENT = "/assets/index-";
const THIS_DOCUMENT = "/_expo/static/js/web/";

/** Expects a service worker to answer `load` with the document of the build `marker` names, whichever build the server serves. */
const expectWorkerDocument = async (
  load: Promise<Response | null>,
  marker: string,
  label: string,
) => {
  const response = await load;
  expect(response?.fromServiceWorker(), `${label}: answered by a worker`).toBe(
    true,
  );
  expect(await response?.text(), `${label}: the worker's build`).toContain(
    marker,
  );
};

const controlled = (page: Page): Promise<boolean> =>
  page.evaluate(() => navigator.serviceWorker.controller !== null);

/** Whether the page runs this build, whose e2e hooks the released build lacks. */
const runsThisBuild = (page: Page): Promise<boolean> =>
  page
    .evaluate(() => typeof Reflect.get(window, "__linkyE2E") === "object")
    .catch(() => false);

const expectThisBuild = (page: Page) =>
  expect
    .poll(
      () =>
        page
          .evaluate(() => {
            const hooks: unknown = Reflect.get(window, "__linkyE2E");
            const mounts: unknown =
              typeof hooks === "object" && hooks !== null
                ? Reflect.get(hooks, "shellMounts")
                : null;
            return typeof mounts === "function" ? Number(mounts()) : 0;
          })
          .catch(() => 0),
      { timeout: 90_000 },
    )
    .toBeGreaterThan(0);

/** Either build switches to the other on its own within 5 s of a load, or else offers an update banner a user taps. */
const takeUpdate = async (
  page: Page,
  switched: () => Promise<boolean>,
): Promise<void> => {
  const update = page.getByRole("button", { exact: true, name: "Update" });
  let tapped = false;
  await expect
    .poll(
      async () => {
        if (await switched()) return true;
        // One tap has to be enough; it fails only when the page reloads into the update before it.
        if (!tapped && (await update.isVisible()))
          tapped = await update.click({ timeout: 1_000 }).then(
            () => true,
            () => false,
          );
        return switched();
      },
      { timeout: 90_000 },
    )
    .toBe(true);
};

const hook = (page: Page, name: string) =>
  page.evaluate((key) => {
    const hooks: unknown = Reflect.get(window, "__linkyE2E");
    const read: unknown =
      typeof hooks === "object" && hooks !== null
        ? Reflect.get(hooks, key)
        : null;
    return typeof read === "function" ? read() : null;
  }, name);

const readMelts = async (page: Page) =>
  Schema.decodeUnknownSync(Melts)(await hook(page, "melts"));

const typeAmount = async (page: Page, sats: number) => {
  for (const digit of String(sats))
    await page.getByRole("button", { exact: true, name: digit }).click();
};

/** The released build: tops up from the local mint and answers the mint quote's id. */
const releaseTopUp = async (page: Page, sats: number): Promise<string> => {
  await page.goto("/#wallet/topup");
  await typeAmount(page, sats);
  const quoteCreated = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/mint/quote/bolt11",
    { timeout: 60_000 },
  );
  await page.locator("[data-guide='topup-show-invoice']").click();
  const { quote } = Schema.decodeUnknownSync(MintQuote)(
    await (await quoteCreated).json(),
  );
  await page.goto("/#wallet");
  return quote;
};

/** The released build: saves `npub`, opens its chat and sends `message`. */
const releaseMessageNewContact = async (
  page: Page,
  npub: string,
  message: string,
) => {
  await page.goto("/#contacts");
  const cards = page.locator("[data-guide='contact-card']");
  await page.locator("[data-guide='contact-add-button']").first().click();
  await page.waitForURL(/#contact\/new$/);
  const search = page.locator("[data-guide='contact-search-input']");
  await search.fill(npub);
  await search.press("Enter");
  await page
    .getByRole("button", { exact: true, name: "Add" })
    .click({ timeout: 30_000 });
  await expect(cards).toHaveCount(1);
  await cards.first().click();
  await page.waitForURL(/#chat\/[^/]+$/);
  await page.locator('[data-guide="chat-input"]').fill(message);
  await page.locator('[data-guide="chat-send"]').click();
  await expect(
    page.getByTestId("chat-bubble").filter({ hasText: message }),
  ).toBeVisible();
};

/** The released build: issues a token nobody claims. */
const releaseIssueToken = async (page: Page, sats: number) => {
  await page.goto("/#wallet");
  await page.locator("[data-guide='wallet-send']").click();
  await page.getByRole("button", { exact: true, name: "Issue" }).click();
  await page.waitForURL(/#wallet\/token\/emit$/);
  await typeAmount(page, sats);
  await page.getByRole("button", { exact: true, name: "Issue" }).click();
  await page.waitForURL(/#wallet\/token\/(?!emit)[^/]+$/);
};

/** The released build: pays `invoice`, which it sends at once under its auto-pay limit. */
const releasePay = async (page: Page, invoice: string) => {
  await page.goto("/#wallet");
  await page.locator("[data-guide='wallet-send']").click();
  await page.getByRole("button", { name: "Type recipient" }).click();
  await page.getByPlaceholder("Address or invoice").fill(invoice);
  await page.getByRole("button", { name: "Continue" }).click();
};

/** A 404 the released build's outgoing page met for one of its own files once this build's worker had taken over. */
const isOutgoingReleaseAsset = (entry: string): boolean => {
  const [build, pathname = ""] = entry.split(" ");
  return (
    build === "head" &&
    pathname.startsWith("/assets/") &&
    existsSync(path.join(releaseDist ?? "", pathname))
  );
};

/** Faults the switch must not show: a policy violation, the shell's recovery reload, the boot error panel. */
const watchSwitchFaults = (page: Page) => {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (
      /Content Security Policy|Refused to (load|execute|connect)/.test(
        message.text(),
      )
    )
      violations.push(message.text());
  });
  return {
    violations,
    expectClean: async (label: string) => {
      expect(violations, `${label}: policy violations`).toEqual([]);
      await expectNoBootErrorPanel(page, label);
      await expect(
        page.getByRole("heading", { name: "The app failed to start" }),
      ).toHaveCount(0);
      expect(
        await page.evaluate(() =>
          sessionStorage.getItem("linky.boot.shell_recovery_at.v1"),
        ),
        `${label}: the shell's recovery reload`,
      ).toBeNull();
    },
  };
};

const openSecondDevice = async (
  context: BrowserContext,
  storage: (page: Page) => Promise<void>,
) => {
  const page = await context.newPage();
  await setBaseStorage(page);
  await storage(page);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  return page;
};

test("a device of the released build switches to this one and back without losing its data or a payment in flight", async ({
  browser,
}, testInfo) => {
  test.setTimeout(600_000);
  expect(releaseDist, "LINKY_E2E_RELEASE_DIST").toBeTruthy();
  const headUrl = testInfo.project.use.baseURL ?? "";
  const origin = await startHandoverOrigin({
    releaseDist: releaseDist ?? "",
    headUrl,
  });
  const relay = await startSwitchableRelay(EVOLU_RELAY_URL);
  const context = await browser.newContext({
    baseURL: origin.url,
    serviceWorkers: "allow",
    viewport: MOBILE_VIEWPORT,
  });
  const secondContext = await browser.newContext({
    baseURL: headUrl,
    serviceWorkers: "block",
    viewport: MOBILE_VIEWPORT,
  });
  try {
    const identity = await createSeedIdentity();
    const page = await context.newPage();
    const errors = watchAppErrors(page, "device");
    const faults = watchSwitchFaults(page);
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    // The device reaches the Evolu relay only through the passage the test cuts and restores.
    await page.addInitScript(
      ({ proxied, direct }) => {
        const written = "linky.test.relay-written";
        if (sessionStorage.getItem(written) === "1") return;
        sessionStorage.setItem(written, "1");
        localStorage.setItem(
          "linky.evoluServers.user.v1",
          JSON.stringify([proxied]),
        );
        localStorage.setItem(
          "linky.evoluServers.disabled.v1",
          JSON.stringify([direct]),
        );
      },
      { proxied: relay.url, direct: EVOLU_RELAY_URL },
    );
    await stubFiatRates(page);
    await stubThirdPartyAssets(page);

    // The mint answers the released build as if the late top-up were still unpaid and the held payment unknown.
    let holdTopUp = false;
    let holdMelt = false;
    let meltQuote: string | null = null;
    let meltInputs = 0;
    // Fees of the swaps the payment makes before its melt, by what each request sent and asked back.
    let paymentSwapFees: number | null = null;
    let meltReachedMint = () => {};
    const meltPaid = new Promise<void>(
      (resolve) => (meltReachedMint = resolve),
    );
    const mintSockets = new Set<WebSocketRoute>();
    const heldForRelease = async () => !(await runsThisBuild(page));
    // Routes on the page, not the context: those also intercept the workers' own requests, and Chrome then can hang the reload into a new worker.
    await page.route(`${mintUrl}/v1/mint/quote/bolt11/*`, async (route) => {
      if (
        route.request().method() !== "GET" ||
        !holdTopUp ||
        !(await heldForRelease())
      )
        return route.continue();
      const response = await route.fetch().catch(() => null);
      if (response === null) return route.abort();
      const body: unknown = await response.json();
      await route.fulfill({
        response,
        json: { ...Object(body), state: "UNPAID", paid: false },
      });
    });
    await page.route(`${mintUrl}/v1/melt/quote/bolt11/*`, async (route) =>
      holdMelt && (await heldForRelease()) ? route.abort() : route.continue(),
    );
    await page.route(`${mintUrl}/v1/swap`, async (route) => {
      if (paymentSwapFees !== null) {
        const swap = Schema.decodeUnknownSync(SwapRequest)(
          route.request().postDataJSON(),
        );
        paymentSwapFees += sumOf(swap.inputs) - sumOf(swap.outputs);
      }
      await route.continue();
    });
    await page.route(`${mintUrl}/v1/melt/bolt11`, async (route: Route) => {
      if (meltQuote !== null) return route.continue();
      const melt = Schema.decodeUnknownSync(MeltRequest)(
        route.request().postDataJSON(),
      );
      meltQuote = melt.quote;
      meltInputs = sumOf(melt.inputs);
      holdMelt = true;
      // The mint pays; its answer never reaches the released build.
      await route.fetch();
      meltReachedMint();
    });
    await context.routeWebSocket(
      `${mintUrl.replace(/^http/, "ws")}/v1/ws`,
      async (socket) => {
        mintSockets.add(socket);
        if (!holdTopUp || !(await heldForRelease())) socket.connectToServer();
      },
    );

    const npub = (await createSeedIdentity()).npub;
    const message = "Written by the released build while the relay was down";
    let releaseBalance = 0;
    let inFlightBalance = 0;
    let lateTopUpQuote = "";
    const payment = await quoteAt(targetMintUrl, 30);

    await test.step("the released build holds a balance, local-only rows, a pending token, a late top-up and a payment in flight", async () => {
      await page.goto("/#wallet");
      await expect(page.getByLabel("Available balance")).toBeVisible({
        timeout: 60_000,
      });
      expect(await runsThisBuild(page)).toBe(false);
      await releaseTopUp(page, 300);
      await expect
        .poll(() => readBalanceSat(page), { timeout: 60_000 })
        .toBe(300);

      relay.setReachable(false);
      await releaseMessageNewContact(page, npub, message);

      await releaseIssueToken(page, 20);
      await page.goto("/#wallet");
      // 300 less the 20 sat token and the local mint's 1 sat fee on its inputs.
      releaseBalance = 279;
      await expect.poll(() => readBalanceSat(page)).toBe(releaseBalance);

      holdTopUp = true;
      for (const socket of mintSockets) await socket.close();
      lateTopUpQuote = await releaseTopUp(page, 50);
      // The mint has the invoice paid; the released build hears only that it is not.
      await expect
        .poll(() => quoteStateAt(mintUrl, "mint", lateTopUpQuote), {
          timeout: 30_000,
        })
        .toBe("PAID");

      paymentSwapFees = 0;
      await releasePay(page, payment.request);
      await meltPaid;
      expect(await quoteStateAt(mintUrl, "melt", meltQuote ?? "")).toBe("PAID");
      expect(await quoteStateAt(targetMintUrl, "mint", payment.quote)).toBe(
        "PAID",
      );
      await page.goto("/#wallet");
      // The inputs the melt request sent the mint are held while the payment is in flight; a swap before it cost its fee.
      inFlightBalance = releaseBalance - (paymentSwapFees ?? 0) - meltInputs;
      await expect.poll(() => readBalanceSat(page)).toBe(inFlightBalance);
      console.log(
        `[handover] released build: ${releaseBalance} sat before the payment, ${inFlightBalance} sat shown while it is in flight (melt inputs ${meltInputs} sat, swap fees ${paymentSwapFees ?? 0} sat)`,
      );
      expect(origin.notFound).toEqual([]);
      await testInfo.attach("the released build before the switch", {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    let headBalance = 0;
    await test.step("the switch: the released build applies this build's worker and reloads into it", async () => {
      expect(await controlled(page), "the released worker controls").toBe(true);
      origin.serve("head");
      // The server now serves this build, so only the released worker can answer with the released document.
      await expectWorkerDocument(
        page.goto("/"),
        RELEASE_DOCUMENT,
        "the first load after the deploy",
      );
      await takeUpdate(page, () => runsThisBuild(page));
      await expectThisBuild(page);
      await expectWorkerDocument(
        page.goto("/"),
        THIS_DOCUMENT,
        "a load after the switch",
      );
      await expectThisBuild(page);
      expect(await hook(page, "npub")).toBe(identity.npub);
      expect(
        await page.evaluate(() => localStorage.getItem("linky.nostr_nsec")),
      ).toBe(identity.nsec);
      const worker = await page.evaluate(
        async () =>
          (await navigator.serviceWorker.getRegistration())?.active
            ?.scriptURL ?? null,
      );
      expect(worker).toBe(`${origin.url}/sw.js`);
    });

    await test.step("this build has the local-only contact and message", async () => {
      await page.goto("/#contacts");
      await expect(savedContactRows(page)).toHaveCount(1);
      await savedContactRows(page).click();
      await expect(
        page
          .locator("[data-testid=chat-bubble]:visible")
          .filter({ hasText: message }),
      ).toBeVisible();
    });

    await test.step("this build settles the held payment once and credits the late top-up once", async () => {
      await page.goto("/#wallet");
      await expect
        .poll(
          async () =>
            (await readMelts(page)).filter(
              ({ status, quoteId }) =>
                status === "paid" && quoteId === meltQuote,
            ).length,
          { timeout: 90_000 },
        )
        .toBe(1);
      await expect
        .poll(
          async () =>
            (await readMelts(page)).filter(({ status }) => status === "pending")
              .length,
        )
        .toBe(0);
      expect(
        (await readMelts(page)).reduce(
          (sum, { heldProofs }) => sum + heldProofs,
          0,
        ),
      ).toBe(0);
      await expect
        .poll(() => quoteStateAt(mintUrl, "mint", lateTopUpQuote), {
          timeout: 90_000,
        })
        .toBe("ISSUED");
      expect(await quoteStateAt(mintUrl, "melt", meltQuote ?? "")).toBe("PAID");
      // What the released build kept while the payment held its inputs, the change the mint returned for it, and the top-up the mint issued once.
      const change = await meltChangeAt(mintUrl, meltQuote ?? "");
      headBalance = inFlightBalance + change + 50;
      await expect(
        shown(page.getByTestId("wallet-review-token")),
      ).toContainText(`${headBalance} sat`, { timeout: 60_000 });
      expect(await readBalanceSat(page)).toBe(0);
      await shown(page.getByTestId("mint-quick-trust")).click();
      await expect
        .poll(() => readBalanceSat(page), { timeout: 60_000 })
        .toBe(headBalance);
      console.log(
        `[handover] released build ${releaseBalance} sat, ${inFlightBalance} sat while paying 30; the mint returned ${change} sat change; this build ${headBalance} sat after the top-up of 50`,
      );
    });

    await test.step("this build keeps the pending token", async () => {
      await page.goto("/wallet/tokens");
      await expect(
        page
          .locator("[data-testid=cashu-transfer-row]:visible")
          .filter({ hasText: "20" }),
      ).toHaveCount(1);
    });

    await test.step("with the relay back, the local-only rows reach another device", async () => {
      relay.setReachable(true);
      const other = await openSecondDevice(secondContext, (device) =>
        setSeedLoginStorage(device, identity),
      );
      await other.goto("/#contacts");
      await expect(savedContactRows(other)).toHaveCount(1, { timeout: 90_000 });
      await savedContactRows(other).click();
      await expect(
        other
          .locator("[data-testid=chat-bubble]:visible")
          .filter({ hasText: message }),
      ).toBeVisible({ timeout: 60_000 });
      await other.close();
    });

    await test.step("this build's switch showed no 404, policy violation or recovery reload", async () => {
      await faults.expectClean("this build");
      console.log(
        `[handover] 404s of the released build's outgoing page: ${JSON.stringify(origin.notFound.filter(isOutgoingReleaseAsset))}`,
      );
      expect(
        origin.notFound.filter((entry) => !isOutgoingReleaseAsset(entry)),
      ).toEqual([]);
      await page.goto("/");
      await page.reload();
      await expectThisBuild(page);
      await expect.poll(() => readBalanceSat(page)).toBe(headBalance);
    });

    await test.step("the rollback from a deep path of this build lands on the released build with the same data", async () => {
      await page.goto("/wallet/history");
      await expectThisBuild(page);
      expect(await controlled(page), "this build's worker controls").toBe(true);
      origin.serve("release");
      // The server now serves the released build, so only this build's worker can answer with this build's document.
      await expectWorkerDocument(
        page.reload(),
        THIS_DOCUMENT,
        "the first load after the rollback",
      );
      await takeUpdate(
        page,
        async () =>
          !(await runsThisBuild(page)) && new URL(page.url()).pathname === "/",
      );
      await expect(page.getByLabel("Available balance")).toBeVisible({
        timeout: 60_000,
      });
      expect(
        await page.evaluate(() => localStorage.getItem("linky.nostr_nsec")),
      ).toBe(identity.nsec);
      await expect.poll(() => readBalanceSat(page)).toBe(headBalance);
      await page.goto("/#contacts");
      await expect(page.locator("[data-guide='contact-card']")).toHaveCount(1);
      await page.locator("[data-guide='contact-card']").first().click();
      await expect(
        page.getByTestId("chat-bubble").filter({ hasText: message }),
      ).toBeVisible();
      await expectWorkerDocument(
        page.goto("/"),
        RELEASE_DOCUMENT,
        "a load after the rollback",
      );
      // Only the rollback's probe of the deep path, which the released build does not serve.
      expect(
        origin.notFound.filter((entry) => !isOutgoingReleaseAsset(entry)),
      ).toEqual(["release /wallet/history"]);
    });

    errors.assertClean();
  } finally {
    await context.close();
    await secondContext.close();
    await relay.close();
    await origin.close();
  }
});
