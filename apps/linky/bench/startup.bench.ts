import { expect, type Page } from "@playwright/test";
import { Schema } from "effect";
import { mintUrl } from "../../../packages/linkshu/tests/integration/helpers";
import { CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { LOAD_COUNTER_KEY, waitForNetworkReady } from "../e2e/helpers/appState";
import {
  inspectorRowsSince,
  readSlowWritesSince,
  readStallsSince,
  seedHeavyAccount,
} from "../e2e/helpers/heavyAccount";
import {
  appOwnerId,
  createRowId,
  isHydrated,
  upsertRow,
} from "../e2e/helpers/linkyHooks";
import { test } from "../e2e/helpers/recurringPayments";
import { listEnv, median, throttleCpu, writeBenchResult } from "./helpers";
import { startWsRelayProxy, type WsRelayProxy } from "./wsRelayProxy";

type Profile = "heavy" | "heavy-legacy";
const PROFILES = listEnv("BENCH_PROFILES", "heavy,heavy-legacy").map(
  (p): Profile => {
    if (p === "heavy" || p === "heavy-legacy") return p;
    throw new Error(`unknown startup profile ${p}`);
  },
);
const RUNS = Number(process.env.BENCH_RUNS ?? 3);
const SCALE = Number(process.env.BENCH_HEAVY_SCALE ?? 1.5);
const CPU = Number(process.env.BENCH_CPU_THROTTLE ?? 1);
const RELAY_MS = Math.max(0, Number(process.env.BENCH_RELAY_LATENCY_MS ?? 60));
const RELAY_URL =
  process.env.BENCH_EVOLU_RELAY_URL ??
  `ws://localhost:${process.env.LINKY_E2E_EVOLU_PORT ?? "4001"}`;
const LABEL = process.env.BENCH_LABEL ?? "startup";
const MAX_MS = process.env.BENCH_MAX_HYDRATE_MS
  ? Number(process.env.BENCH_MAX_HYDRATE_MS)
  : null;
const ShardsSub = Schema.Struct({
  reason: Schema.String,
  owners: Schema.Number,
});
const Hydrated = Schema.Struct({
  owners: Schema.Number,
  sincePageLoadMs: Schema.Number,
});

const measureBoot = async (
  page: Page,
  profile: Profile,
  run: number,
  proxy: WsRelayProxy | null,
) => {
  await page.evaluate((k) => sessionStorage.setItem(k, "0"), LOAD_COUNTER_KEY);
  await page.goto("about:blank");
  await page.waitForTimeout(300);
  proxy?.resetStats();
  let banner = false;
  const t0 = Date.now();
  await page.goto("/#wallet");
  await expect(page.getByLabel("Available balance")).toBeVisible({
    timeout: 120_000,
  });
  const uiReadyMs = Date.now() - t0;
  await expect
    .poll(
      async () => {
        if (
          !banner &&
          (await page
            .getByText(/Waiting for the Evolu relay/i)
            .isVisible()
            .catch(() => false))
        )
          banner = true;
        return isHydrated(page);
      },
      { timeout: 120_000, intervals: [100, 200, 250] },
    )
    .toBe(true);
  const hydratedWallMs = Date.now() - t0;
  const relay = proxy?.stats() ?? null;
  await waitForNetworkReady(page);
  const [subRows, hydRows, writes, stalls] = await Promise.all([
    inspectorRowsSince(page, {
      channel: "evolu.sync",
      tag: "ShardsSubscribed",
    }),
    inspectorRowsSince(page, { channel: "evolu.sync", tag: "AccountHydrated" }),
    readSlowWritesSince(page, t0),
    readStallsSince(page, t0),
  ]);
  const sub = subRows
    .map((r) => Schema.decodeUnknownOption(ShardsSub)(r.payload))
    .find((d) => d._tag === "Some" && d.value.reason === "boot");
  const hyd = hydRows.at(-1)
    ? Schema.decodeUnknownOption(Hydrated)(hydRows.at(-1)?.payload)
    : undefined;
  return {
    profile,
    run,
    uiReadyMs,
    hydratedMs:
      hyd?._tag === "Some"
        ? Math.round(hyd.value.sincePageLoadMs)
        : hydratedWallMs,
    hydratedWallMs,
    subscribedOwners: sub?._tag === "Some" ? sub.value.owners : null,
    hydratedOwners: hyd?._tag === "Some" ? hyd.value.owners : null,
    relayFrames: relay?.clientFrames ?? null,
    relayBannerShown: banner,
    slowWrites: writes.length,
    maxWriteMs: writes.reduce((m, e) => Math.max(m, e.durationMs), 0),
    ...stalls,
  };
};

const samples: Array<Awaited<ReturnType<typeof measureBoot>>> = [];
const proxies: WsRelayProxy[] = [];

for (const profile of PROFILES)
  test(`cold startup hydration (${profile})`, async ({ bootAccount }) => {
    test.setTimeout(15 * 60_000);
    const { page } = await bootAccount(`startup-${profile}`, {
      inspector: true,
    });
    await seedHeavyAccount(page, { mintUrl, scale: SCALE });
    if (profile === "heavy-legacy") {
      const ownerId = await appOwnerId(page);
      for (const [scope, index] of [
        ["contacts", 4],
        ["cashu", 50],
        ["messages", 30],
        ["transactions", 20],
      ] as const)
        await upsertRow(
          page,
          "ownerMeta",
          {
            id: await createRowId(page),
            scope,
            value: JSON.stringify({
              index,
              baseline: 0,
              rotatedAtMs: Date.now(),
            }),
          },
          ownerId,
        );
      await page.evaluate((k) => {
        localStorage.setItem("linky.laneMigration.done.v1", "1");
        localStorage.setItem(k, "1");
      }, CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY);
    }
    await measureBoot(page, profile, -1, null);
    const proxy = await startWsRelayProxy(RELAY_URL, RELAY_MS);
    proxies.push(proxy);
    await page.evaluate(
      ({ d, p }) => {
        localStorage.setItem(
          "linky.evoluServers.disabled.v1",
          JSON.stringify([d]),
        );
        localStorage.setItem("linky.evoluServers.user.v1", JSON.stringify([p]));
      },
      { d: RELAY_URL, p: proxy.url },
    );
    await throttleCpu(page, CPU);
    const mine = [];
    for (let run = 0; run < RUNS; run += 1) {
      const s = await measureBoot(page, profile, run, proxy);
      console.log(JSON.stringify(s));
      samples.push(s);
      mine.push(s);
    }
    if (MAX_MS !== null)
      expect(median(mine.map((s) => s.hydratedMs))).toBeLessThanOrEqual(MAX_MS);
  });

test.afterAll(async () => {
  for (const p of proxies.splice(0)) await p.close();
  if (samples.length === 0) return;
  const rows = PROFILES.flatMap((profile) => {
    const c = samples.filter((s) => s.profile === profile);
    return c.length === 0
      ? []
      : {
          profile,
          runs: c.length,
          uiReadyMs: median(c.map((s) => s.uiReadyMs)),
          hydratedMs: median(c.map((s) => s.hydratedMs)),
          hydratedWallMs: median(c.map((s) => s.hydratedWallMs)),
          slowWrites: c.reduce((a, s) => a + s.slowWrites, 0),
          jsStalls: c.reduce((a, s) => a + s.jsStalls, 0),
        };
  });
  console.table(rows);
  await writeBenchResult(`${LABEL}-startup`, {
    label: LABEL,
    cpuThrottle: CPU,
    relayLatencyMs: RELAY_MS,
    median: rows,
    samples,
  });
});
