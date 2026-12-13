import { expect, type Locator, type Page } from "@playwright/test";
import {
  loadMintWallet,
  mintUrl,
  targetMintUrl,
} from "../../../packages/linkshu/tests/integration/helpers";
import { readBalanceSat, relaunchApp } from "../e2e/helpers/appState";
import { addContactByNpub } from "../e2e/helpers/contacts";
import { visible } from "../e2e/helpers/expoAccounts";
import {
  mintProofs,
  readSlowWritesSince,
  readStallsSince,
  seedHeavyAccount,
  type ProofFixture,
} from "../e2e/helpers/heavyAccount";
import { createSeedIdentity } from "../e2e/helpers/identity";
import {
  shardIndexes,
  shardOwnerId,
  shardRows,
  upsertRow,
} from "../e2e/helpers/linkyHooks";
import { enterAmount, test } from "../e2e/helpers/recurringPayments";
import { openRoute } from "../e2e/helpers/routes";
import { listEnv, median, throttleCpu, writeBenchResult } from "./helpers";

const FLOWS = {
  cashu: { amount: 32, spend: 64 },
  lightning: { amount: 32, spend: 64 },
  "lightning-confirm": { amount: 10_240, spend: 16_384 },
} as const;
type Flow = keyof typeof FLOWS;
type Profile = "fresh" | "heavy";

const RUNS = Number(process.env.BENCH_RUNS ?? 5);
const FLOW_NAMES = listEnv(
  "BENCH_FLOWS",
  "cashu,lightning,lightning-confirm",
).map((f): Flow => {
  if (f === "cashu" || f === "lightning" || f === "lightning-confirm") return f;
  throw new Error(`unknown flow ${f}`);
});
const ACCOUNTS = listEnv("BENCH_ACCOUNTS", "fresh,heavy").map((a): Profile => {
  if (a === "fresh" || a === "heavy") return a;
  throw new Error(`unknown profile ${a}`);
});
const PROOF_COUNTS = listEnv("BENCH_PROOFS", "5,128,512").map(Number);
const HEAVY_PROOFS = listEnv(
  "BENCH_HEAVY_PROOFS",
  process.env.BENCH_PROOFS ?? "128",
).map(Number);
const HEAVY_SCALE = Number(process.env.BENCH_HEAVY_SCALE ?? 1);
const LATENCIES = listEnv("BENCH_LATENCY", "0,50,150").map(Number);
const CPU = Number(process.env.BENCH_CPU_THROTTLE ?? 1);
const LABEL = process.env.BENCH_LABEL ?? "payments";
const now = () => performance.timeOrigin + performance.now();

declare global {
  interface Window {
    __bench?: { tapAt?: number; sentAt?: number };
  }
}

const setProofs = async (page: Page, wanted: ReadonlyArray<ProofFixture>) => {
  const owner = await shardOwnerId(
    page,
    "cashu",
    Number((await shardIndexes(page)).cashu ?? 0),
  );
  const avail = (await shardRows(page, "cashu", "cashuProof")).filter(
    (p) => p.state === "available",
  );
  const wantIds = new Set(wanted.map((p) => p.id));
  const availIds = new Set(avail.map((p) => String(p.id)));
  const clean = (r: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null));
  await Promise.all([
    ...avail
      .filter((p) => !wantIds.has(String(p.id)))
      .map(({ ownerId, ...row }) =>
        upsertRow(
          page,
          "cashuProof",
          clean({ ...row, state: "spent" }),
          String(ownerId),
        ),
      ),
    ...wanted
      .filter((p) => !availIds.has(p.id))
      .map((row) =>
        upsertRow(
          page,
          "cashuProof",
          clean({ ...row, state: "available" }),
          owner,
        ),
      ),
  ]);
  await openRoute(page, "wallet");
  await expect
    .poll(() => readBalanceSat(page))
    .toBe(wanted.reduce((s, p) => s + p.amount, 0));
};

const timeTap = async (page: Page, btn: Locator) => {
  const sent = page.getByRole("status").getByText("Sent", { exact: true });
  await expect(sent).toBeHidden({ timeout: 30_000 });
  await page.evaluate(() => {
    const at = () => performance.timeOrigin + performance.now();
    const b: NonNullable<Window["__bench"]> = {};
    window.__bench = b;
    document.addEventListener("click", () => (b.tapAt ??= at()), {
      capture: true,
      once: true,
    });
    const obs = new MutationObserver(() => {
      if (
        b.tapAt !== undefined &&
        [...document.querySelectorAll("[role='status'] *")].some(
          (el) => el.textContent?.trim() === "Sent",
        )
      ) {
        b.sentAt = at();
        obs.disconnect();
      }
    });
    obs.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  await btn.click();
  await expect(sent).toBeVisible({ timeout: 120_000 });
  const { tapAt, sentAt } = await page.evaluate(() => window.__bench ?? {});
  if (tapAt === undefined || sentAt === undefined)
    throw new Error("tap or Sent not observed");
  return { tapAt, sentAt };
};

const openFlow = async (page: Page, flow: Flow, contactId: string) => {
  const { amount } = FLOWS[flow];
  if (flow === "cashu") {
    await openRoute(page, `contact/${encodeURIComponent(contactId)}/pay`);
    await enterAmount(page, amount);
    return visible(page, "pay-send");
  }
  await openRoute(page, "wallet/pay");
  await visible(page, "manual-pay-input").fill(
    (await (await loadMintWallet(targetMintUrl)).createMintQuoteBolt11(amount))
      .request,
  );
  const cont = visible(page, "manual-pay-continue");
  if (flow === "lightning") return cont;
  await cont.click();
  const dlg = page.getByRole("dialog", { name: "Pay", exact: true });
  await expect(dlg.getByText(/Plus up to/)).toBeVisible({ timeout: 30_000 });
  return dlg.getByRole("button", { name: "Pay", exact: true });
};

const proofsFor = (a: Profile) => (a === "heavy" ? HEAVY_PROOFS : PROOF_COUNTS);
const samples: Array<{
  account: Profile;
  flow: Flow;
  proofs: number;
  latencyMs: number;
  run: number;
  ms: number;
  mintRequests: number;
  mintMs: number;
  slowWrites: number;
  jsStalls: number;
}> = [];

for (const account of ACCOUNTS)
  for (const proofs of proofsFor(account))
    test(`payments (${account}) from ${proofs} proofs`, async ({
      bootAccount,
    }) => {
      test.setTimeout(30 * 60_000);
      const { page } = await bootAccount(`payer-${account}-${proofs}`, {
        inspector: true,
      });
      if (account === "heavy") {
        await seedHeavyAccount(page, { mintUrl, scale: HEAVY_SCALE });
        await relaunchApp(page, "/#wallet", async () => {});
      }
      const mints = {
        delayMs: 0,
        reqs: new Array<{ start: number; end?: number }>(),
      };
      const origins = [mintUrl, targetMintUrl].map((u) => new URL(u).origin);
      await page.context().route(
        (u) => origins.includes(u.origin) && u.pathname.startsWith("/v1/"),
        async (route) => {
          const req: { start: number; end?: number } = { start: now() };
          mints.reqs.push(req);
          await new Promise((r) => setTimeout(r, mints.delayMs));
          const response = await route.fetch().catch(() => null);
          req.end = now();
          await (response ? route.fulfill({ response }) : route.abort());
        },
      );
      const contactId = await addContactByNpub(
        page,
        (await createSeedIdentity()).npub,
      );
      const payments = LATENCIES.length * RUNS + 1;
      const spares = FLOW_NAMES.reduce(
        (s, f) => s + payments * Math.ceil(FLOWS[f].spend / 1024 + 1),
        0,
      );
      const filler = await mintProofs(
        mintUrl,
        Array<number>(proofs - 1 + spares).fill(1024),
      );
      const spends = new Map<Flow, ProofFixture[]>();
      for (const f of FLOW_NAMES)
        spends.set(f, [
          ...(await mintProofs(
            mintUrl,
            Array<number>(payments).fill(FLOWS[f].spend),
          )),
        ]);
      const spent = new Set<string>();
      const pay = async (flow: Flow, latencyMs: number) => {
        mints.delayMs = 0;
        for (const p of await shardRows(page, "cashu", "cashuProof"))
          if (p.state !== "available") spent.add(String(p.id));
        const unspent = filler.filter((p) => !spent.has(p.id));
        const spend = spends.get(flow)?.pop();
        if (unspent.length < proofs - 1 || !spend)
          throw new Error("ran out of proofs");
        await setProofs(page, [spend, ...unspent.slice(0, proofs - 1)]);
        mints.delayMs = latencyMs;
        const { tapAt, sentAt } = await timeTap(
          page,
          await openFlow(page, flow, contactId),
        );
        const inWin = mints.reqs.filter(
          (r) => r.start >= tapAt && r.start <= sentAt,
        );
        let busy = 0;
        let until = tapAt;
        for (const { start, end = sentAt } of inWin) {
          const clip = Math.min(end, sentAt);
          busy += Math.max(0, clip - Math.max(start, until));
          until = Math.max(until, clip);
        }
        const [writes, stalls] = await Promise.all([
          readSlowWritesSince(page, Math.floor(tapAt)),
          readStallsSince(page, Math.floor(tapAt)),
        ]);
        return {
          account,
          flow,
          proofs,
          latencyMs,
          ms: Math.round(sentAt - tapAt),
          mintRequests: inWin.length,
          mintMs: Math.round(busy),
          slowWrites: writes.length,
          jsStalls: stalls.jsStalls,
        };
      };
      await pay(FLOW_NAMES[0] ?? "cashu", 0);
      await throttleCpu(page, CPU);
      for (let run = 0; run < RUNS; run++)
        for (const latencyMs of LATENCIES)
          for (const flow of FLOW_NAMES) {
            const s = { ...(await pay(flow, latencyMs)), run };
            console.log(JSON.stringify(s));
            samples.push(s);
          }
    });

test.afterAll(async () => {
  if (samples.length === 0) return;
  const rows = ACCOUNTS.flatMap((account) =>
    FLOW_NAMES.flatMap((flow) =>
      proofsFor(account).flatMap((proofs) =>
        LATENCIES.flatMap((latencyMs) => {
          const c = samples.filter(
            (s) =>
              s.account === account &&
              s.flow === flow &&
              s.proofs === proofs &&
              s.latencyMs === latencyMs,
          );
          return c.length === 0
            ? []
            : {
                account,
                flow,
                proofs,
                latencyMs,
                runs: c.length,
                ms: median(c.map((s) => s.ms)),
                mintRequests: median(c.map((s) => s.mintRequests)),
                mintMs: median(c.map((s) => s.mintMs)),
                slowWrites: c.reduce((a, s) => a + s.slowWrites, 0),
                jsStalls: c.reduce((a, s) => a + s.jsStalls, 0),
              };
        }),
      ),
    ),
  );
  console.table(rows);
  await writeBenchResult(LABEL, {
    label: LABEL,
    cpuThrottle: CPU,
    median: rows,
    samples,
  });
});
