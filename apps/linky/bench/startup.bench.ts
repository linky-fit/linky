import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { Schema } from "effect";
import { mintUrl } from "../../../packages/linkshu/tests/integration/helpers";
import type { SeededAccountSummary } from "@linky-fit/linky-core/e2e/seedAccountHistory";
import { CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { LOAD_COUNTER_KEY, waitForNetworkReady } from "../e2e/helpers/appState";
import {
  readSlowWritesSince,
  seedHeavyAccount,
  type SlowWriteEvent,
} from "../e2e/helpers/heavyAccount";
import {
  appOwnerId,
  createRowId,
  isHydrated,
  upsertRow,
} from "../e2e/helpers/linkyHooks";
import { test } from "../e2e/helpers/recurringPayments";
import { startWsRelayProxy, type WsRelayProxy } from "./wsRelayProxy";

const listEnv = (name: string, fallback: string): string[] =>
  (process.env[name] ?? fallback).split(",").filter(Boolean);

const PROFILES = ["heavy", "heavy-legacy"] as const;
type StartupProfile = (typeof PROFILES)[number];
const isProfile = (value: string): value is StartupProfile =>
  PROFILES.some((profile) => profile === value);

const PROFILE_NAMES = listEnv("BENCH_PROFILES", PROFILES.join(",")).map(
  (profile) => {
    if (!isProfile(profile))
      throw new Error(`unknown startup profile ${profile}`);
    return profile;
  },
);
const RUNS = Number(process.env.BENCH_RUNS ?? 3);
/** Multiplier for DEFAULT_HEAVY_ACCOUNT (~1.5 reproduces ~120 shards, matching the user trace). */
const HEAVY_SCALE = Number(process.env.BENCH_HEAVY_SCALE ?? 1.5);
/** Chromium CPU slowdown factor; 4–6 is roughly a mid-range phone. */
const CPU_THROTTLE = Number(process.env.BENCH_CPU_THROTTLE ?? 1);
/** One-way Evolu WebSocket latency in ms (60 ms one-way = 120 ms RTT, typical mobile network). */
const RELAY_LATENCY_MS = Math.max(
  0,
  Number(process.env.BENCH_RELAY_LATENCY_MS ?? 60),
);
const EVOLU_RELAY_URL =
  process.env.BENCH_EVOLU_RELAY_URL ??
  `ws://localhost:${process.env.LINKY_E2E_EVOLU_PORT ?? "4001"}`;
const LABEL = process.env.BENCH_LABEL ?? "startup";
/** Optional regression budget on median cold-boot hydration time (ms). */
const MAX_HYDRATE_MS = process.env.BENCH_MAX_HYDRATE_MS
  ? Number(process.env.BENCH_MAX_HYDRATE_MS)
  : null;

/** Legacy lane indexes matching ~109 legacy lane owners (1 identity + 5 + 51 + 31 + 21). */
const LEGACY_LANE_POINTERS: ReadonlyArray<readonly [string, number]> = [
  ["contacts", 4],
  ["cashu", 50],
  ["messages", 30],
  ["transactions", 20],
];

const RawInspectorRow = Schema.Struct({
  at: Schema.Number,
  channel: Schema.String,
  tag: Schema.String,
  payload: Schema.Unknown,
});

const ShardsSubscribedPayload = Schema.Struct({
  reason: Schema.String,
  owners: Schema.Number,
});

const AccountHydratedPayload = Schema.Struct({
  owners: Schema.Number,
  sincePageLoadMs: Schema.Number,
});

const readInspectorRows = async (
  page: Page,
  channel: string,
  tag: string,
): Promise<ReadonlyArray<typeof RawInspectorRow.Type>> => {
  const raw = await page.evaluate(
    async ({ channel, tag }) => {
      if (window.__linkyE2E?.inspectorRows) {
        return window.__linkyE2E.inspectorRows({ channel, tag });
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
      return new Promise<ReadonlyArray<Record<string, unknown>>>((resolve) => {
        const open = indexedDB.open("linky.inspector_logs", 1);
        open.onerror = () => resolve([]);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("rows")) {
            db.close();
            resolve([]);
            return;
          }
          const req = db
            .transaction("rows", "readonly")
            .objectStore("rows")
            .getAll();
          req.onsuccess = () => {
            db.close();
            resolve(Array.isArray(req.result) ? req.result : []);
          };
          req.onerror = () => {
            db.close();
            resolve([]);
          };
        };
      });
    },
    { channel, tag },
  );
  if (!Array.isArray(raw)) return [];
  const out: Array<typeof RawInspectorRow.Type> = [];
  for (const entry of raw) {
    const decoded = Schema.decodeUnknownOption(RawInspectorRow)(entry);
    if (
      decoded._tag === "Some" &&
      decoded.value.channel === channel &&
      decoded.value.tag === tag
    ) {
      out.push(decoded.value);
    }
  }
  return out;
};

const seedLegacyLanePointers = async (page: Page): Promise<number> => {
  const ownerId = await appOwnerId(page);
  for (const [scope, index] of LEGACY_LANE_POINTERS) {
    const id = await createRowId(page);
    await upsertRow(
      page,
      "ownerMeta",
      {
        id,
        scope,
        value: JSON.stringify({
          index,
          baseline: 0,
          rotatedAtMs: Date.now(),
        }),
      },
      ownerId,
    );
  }
  // Mark first-run migration completed, replicating a returning device during the grace period.
  await page.evaluate((onboardingDismissedKey) => {
    localStorage.setItem("linky.laneMigration.done.v1", "1");
    localStorage.setItem(onboardingDismissedKey, "1");
  }, CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY);
  return (
    1 + LEGACY_LANE_POINTERS.reduce((total, [, index]) => total + index + 1, 0)
  );
};

interface StartupSample {
  readonly profile: StartupProfile;
  readonly run: number;
  readonly uiReadyMs: number;
  readonly hydratedMs: number;
  readonly hydratedWallMs: number;
  readonly subscribedOwners: number | null;
  readonly hydratedOwners: number | null;
  readonly relayFramesBeforeHydrated: number | null;
  readonly relayBytesBeforeHydrated: number | null;
  readonly relayBannerShown: boolean;
  readonly slowWrites: number;
  readonly maxWriteMs: number;
  readonly slowWriteEvents: ReadonlyArray<SlowWriteEvent>;
}

const median = (values: ReadonlyArray<number>): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? NaN;
};

const measureColdBoot = async (
  page: Page,
  profile: StartupProfile,
  run: number,
  proxy: WsRelayProxy | null,
): Promise<StartupSample> => {
  await page.evaluate(
    (key) => sessionStorage.setItem(key, "0"),
    LOAD_COUNTER_KEY,
  );
  // Leave the origin briefly so Chromium tears down the Evolu SharedWorker.
  await page.goto("about:blank");
  await page.waitForTimeout(300);

  proxy?.resetStats();
  let relayBannerShown = false;
  const startedAt = Date.now();
  await page.goto("/#wallet");

  await expect(page.getByLabel("Available balance")).toBeVisible({
    timeout: 120_000,
  });
  const uiReadyMs = Date.now() - startedAt;

  // Poll until the shard store reports hydrated, watching for the Evolu relay wait banner.
  await expect
    .poll(
      async () => {
        if (
          !relayBannerShown &&
          (await page
            .getByText(/Waiting for the Evolu relay/i)
            .isVisible()
            .catch(() => false))
        ) {
          relayBannerShown = true;
        }
        return isHydrated(page);
      },
      { timeout: 120_000, intervals: [100, 200, 250] },
    )
    .toBe(true);
  const hydratedWallMs = Date.now() - startedAt;
  const relayStats = proxy?.stats() ?? null;

  await waitForNetworkReady(page);

  const [subscribedRows, hydratedRows, slowWriteEvents] = await Promise.all([
    readInspectorRows(page, "evolu.sync", "ShardsSubscribed"),
    readInspectorRows(page, "evolu.sync", "AccountHydrated"),
    readSlowWritesSince(page, startedAt),
  ]);

  const bootSub = subscribedRows.find((row) => {
    const decoded = Schema.decodeUnknownOption(ShardsSubscribedPayload)(
      row.payload,
    );
    return decoded._tag === "Some" && decoded.value.reason === "boot";
  });
  const bootSubDecoded = bootSub
    ? Schema.decodeUnknownOption(ShardsSubscribedPayload)(bootSub.payload)
    : { _tag: "None" as const };
  const subscribedOwners =
    bootSubDecoded._tag === "Some" ? bootSubDecoded.value.owners : null;

  const latestHydrated = hydratedRows.at(-1);
  const hydratedPayload = latestHydrated
    ? Schema.decodeUnknownOption(AccountHydratedPayload)(latestHydrated.payload)
    : { _tag: "None" as const };
  const hydratedMs =
    hydratedPayload._tag === "Some"
      ? Math.round(hydratedPayload.value.sincePageLoadMs)
      : hydratedWallMs;
  const hydratedOwners =
    hydratedPayload._tag === "Some" ? hydratedPayload.value.owners : null;

  const maxWriteMs = slowWriteEvents.reduce(
    (max, event) => Math.max(max, event.durationMs),
    0,
  );

  return {
    profile,
    run,
    uiReadyMs,
    hydratedMs,
    hydratedWallMs,
    subscribedOwners,
    hydratedOwners,
    relayFramesBeforeHydrated: relayStats?.clientFrames ?? null,
    relayBytesBeforeHydrated: relayStats?.clientBytes ?? null,
    relayBannerShown,
    slowWrites: slowWriteEvents.length,
    maxWriteMs,
    slowWriteEvents,
  };
};

const samples: StartupSample[] = [];
const summaries = new Map<
  StartupProfile,
  { seeded: SeededAccountSummary; legacyOwners: number }
>();
const proxies: WsRelayProxy[] = [];

for (const profile of PROFILE_NAMES) {
  test(`cold startup hydration (${profile})`, async ({ bootAccount }) => {
    test.setTimeout(15 * 60_000);
    const { page } = await bootAccount(`startup-${profile}`, {
      inspector: true,
    });

    const seeded = await seedHeavyAccount(page, {
      mintUrl,
      scale: HEAVY_SCALE,
    });
    const legacyOwners =
      profile === "heavy-legacy" ? await seedLegacyLanePointers(page) : 0;

    // Warm-up relaunch on direct localhost so seeded shards finish uploading and retention settles.
    await measureColdBoot(page, profile, -1, null);

    const syncOwners = await page.evaluate(async () =>
      window.__linkyE2E
        ? (await window.__linkyE2E.syncOwnerIds()).length
        : null,
    );
    summaries.set(profile, {
      seeded: { ...seeded, syncOwners: syncOwners ?? seeded.syncOwners },
      legacyOwners,
    });

    // Route timed cold boots through the local WebSocket proxy to count Evolu frames and inject RTT.
    const proxy = await startWsRelayProxy(EVOLU_RELAY_URL, RELAY_LATENCY_MS);
    proxies.push(proxy);
    await page.evaluate(
      ({ directUrl, proxyUrl }) => {
        localStorage.setItem(
          "linky.evoluServers.disabled.v1",
          JSON.stringify([directUrl]),
        );
        localStorage.setItem(
          "linky.evoluServers.user.v1",
          JSON.stringify([proxyUrl]),
        );
      },
      { directUrl: EVOLU_RELAY_URL, proxyUrl: proxy.url },
    );

    if (CPU_THROTTLE > 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", {
        rate: CPU_THROTTLE,
      });
    }

    const profileSamples: StartupSample[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const sample = await measureColdBoot(page, profile, run, proxy);
      console.log(JSON.stringify(sample));
      samples.push(sample);
      profileSamples.push(sample);
    }

    if (MAX_HYDRATE_MS !== null) {
      const medianHydrated = median(
        profileSamples.map((sample) => sample.hydratedMs),
      );
      expect(
        medianHydrated,
        `median cold-boot hydration for ${profile} (${medianHydrated} ms) exceeded ${MAX_HYDRATE_MS} ms`,
      ).toBeLessThanOrEqual(MAX_HYDRATE_MS);
    }
  });
}

test.afterAll(async () => {
  for (const proxy of proxies) await proxy.close();
  proxies.length = 0;

  if (samples.length === 0) return;
  const rows = PROFILE_NAMES.flatMap((profile) => {
    const cell = samples.filter((sample) => sample.profile === profile);
    if (cell.length === 0) return [];
    const summary = summaries.get(profile);
    const frameCounts = cell
      .map((sample) => sample.relayFramesBeforeHydrated)
      .filter((value): value is number => value !== null);
    return {
      profile,
      runs: cell.length,
      totalSyncOwners: summary?.seeded.syncOwners ?? null,
      legacyOwners: summary?.legacyOwners ?? 0,
      bootOwners: cell[0]?.subscribedOwners ?? null,
      hydratedOwners: cell[0]?.hydratedOwners ?? null,
      relayFrames: frameCounts.length > 0 ? median(frameCounts) : null,
      uiReadyMs: median(cell.map((sample) => sample.uiReadyMs)),
      hydratedMs: median(cell.map((sample) => sample.hydratedMs)),
      hydratedWallMs: median(cell.map((sample) => sample.hydratedWallMs)),
      bannerRuns: cell.filter((sample) => sample.relayBannerShown).length,
      slowWrites: cell.reduce((sum, sample) => sum + sample.slowWrites, 0),
      maxWriteMs: cell.reduce(
        (max, sample) => Math.max(max, sample.maxWriteMs),
        0,
      ),
    };
  });

  const headerLines = [
    `${LABEL}: ${process.env.BENCH_BASE_URL ?? "default base URL"}, CPU x${CPU_THROTTLE}, relay RTT ${RELAY_LATENCY_MS * 2} ms, scale ${HEAVY_SCALE}, medians`,
  ];
  for (const [profile, { seeded, legacyOwners }] of summaries) {
    const shards = Object.entries(seeded.shards)
      .map(([scope, count]) => `${scope}: ${count}`)
      .join(", ");
    headerLines.push(
      `${profile}: ${seeded.syncOwners} total shard owners (${shards}; ${seeded.rows.contacts} contacts, ${seeded.rows.messages} messages, ${seeded.rows.transactions} transactions, ${seeded.rows.cashuOperations} cashu ops, ${seeded.rows.cashuProofs} spent proofs; ${legacyOwners} legacy lane owners)`,
    );
  }
  const table = [
    ...headerLines,
    "",
    "| Profile | Total owners | Legacy lanes | Boot owners | Hydrated owners | Relay frames | UI ready (ms) | AccountHydrated (ms) | Hydrated wall (ms) | Banner shown | Slow writes | Max slow write (ms) |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map(
      (row) =>
        `| ${row.profile} | ${row.totalSyncOwners ?? "-"} | ${row.legacyOwners} | ${row.bootOwners ?? "-"} | ${row.hydratedOwners ?? "-"} | ${row.relayFrames ?? "-"} | ${row.uiReadyMs} | ${row.hydratedMs} | ${row.hydratedWallMs} | ${row.bannerRuns}/${row.runs} | ${row.slowWrites} | ${row.maxWriteMs} |`,
    ),
  ].join("\n");
  console.log(`\n${table}\n`);

  const outDir = path.join(import.meta.dirname, "results");
  await mkdir(outDir, { recursive: true });
  await writeFile(
    path.join(outDir, `${LABEL}-startup-${new Date().toISOString()}.json`),
    JSON.stringify(
      {
        label: LABEL,
        baseUrl: process.env.BENCH_BASE_URL,
        cpuThrottle: CPU_THROTTLE,
        relayLatencyMs: RELAY_LATENCY_MS,
        heavyScale: HEAVY_SCALE,
        summaries: Object.fromEntries(summaries),
        median: rows,
        samples,
      },
      null,
      2,
    ),
  );
});
