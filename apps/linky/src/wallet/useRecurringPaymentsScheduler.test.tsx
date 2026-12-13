import * as LSH from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linksync";
import { useRecurringPaymentsScheduler as useCoreScheduler } from "@linky-fit/linky-core/react/wallet";
import type { CashuEnvelopes } from "@linky-fit/linky-core/state/linkshu";
import * as RO from "@linky-fit/linky-core/testing/index";
import type { ContactRowLike } from "@linky-fit/linky-core/utils";
import * as RP from "@linky-fit/recurring-payment";
import { Effect, Result } from "effect";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { makePlatformPorts } from "../platform/ports";
import { subscribeWakeups } from "../platform/device";
const logMock = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linky-core/inspector", () => ({ reportAppLog: logMock }));
const fetchLnurl = vi.hoisted(() =>
  vi.fn(async (_t: string, amt: number) => ({
    lightningAddress: "bob@example.com",
    pr: `lnbc-mock-${amt}`,
    successAction: null,
  })),
);
const { lifecycle } = makePlatformPorts();
type Params = Omit<
  Parameters<typeof useCoreScheduler>[0],
  | "acquireWalletWorkGuard"
  | "fetchLnurlInvoice"
  | "isOnline"
  | "subscribeWakeups"
  | "withTabLockIfFree"
>;
type Sched = ReturnType<typeof useCoreScheduler>;
const NOW = RO.DUE + 90;
const MINT = LSH.MintUrl.make("https://mint.example");
const ORDER_ID = RO.recurringPaymentIdFor("rp-1");
const NOSTR_ID = RO.contactIdFor("contact-1");
const LN_ID = RO.contactIdFor("contact-2");
const OP = LSH.OperationId.make("envelope-op");
const TOKEN = LSH.TokenText.make("cashuBenvelope");
const nostrC: ContactRowLike = {
  id: NOSTR_ID,
  name: "Alice",
  npub: "npub1alice",
};
const lnC: ContactRowLike = {
  id: LN_ID,
  name: "Bob",
  npub: "npub1bob",
  lnAddress: "bob@example.com",
};
const keyOf = (i: number) => RP.recurringEnvelopeKey(ORDER_ID, i);
const refOf = (i: number) => ({ mint: MINT, key: keyOf(i) });
const fakeMint = (st: Record<number, LSH.EnvelopeStatus> = {}) =>
  new Map(Object.entries(st).map(([i, s]) => [keyOf(Number(i)), s]));
const no = (fn: unknown) => expect(fn).not.toHaveBeenCalled();
const got = <A,>(fn: unknown, a: A) => expect(fn).toHaveBeenCalledWith(a);
const mkEnv = (
  mint = fakeMint(),
  o: Partial<CashuEnvelopes> = {},
): CashuEnvelopes => ({
  open: vi.fn<CashuEnvelopes["open"]>(async ({ key, amountSat }) => {
    const had = mint.has(key);
    if (!had) mint.set(key, "unspent");
    return Result.succeed(
      new LSH.EnvelopeOpened({
        outcome: had ? "adopted" : "created",
        operationId: OP,
        amount: LSH.Amount.make(amountSat),
      }),
    );
  }),
  state: vi.fn<CashuEnvelopes["state"]>(async ({ key }) => {
    const status = mint.get(key) ?? "absent";
    return Result.succeed(
      new LSH.EnvelopeState({
        status,
        amount: LSH.NonNegativeAmount.make(100),
        operationId: status === "absent" ? null : OP,
      }),
    );
  }),
  send: vi.fn<CashuEnvelopes["send"]>(async () =>
    Result.succeed(
      new LSH.EnvelopeToken({
        operationId: OP,
        tokenText: TOKEN,
        amount: LSH.Amount.make(100),
      }),
    ),
  ),
  melt: vi.fn<CashuEnvelopes["melt"]>(async () =>
    Result.succeed(
      new LSH.MeltReceipt({
        mint: MINT,
        quoteId: LSH.QuoteId.make("q1"),
        paidAmount: LSH.Amount.make(100),
        feeReserve: LSH.NonNegativeAmount.make(2),
        feePaid: LSH.NonNegativeAmount.make(1),
        changeAmount: LSH.NonNegativeAmount.make(1),
      }),
    ),
  ),
  release: vi.fn<CashuEnvelopes["release"]>(async () =>
    Result.succeed(
      new LSH.EnvelopeReleased({ amount: LSH.NonNegativeAmount.make(99) }),
    ),
  ),
  ...o,
});
const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  });
const mount = async (
  row: {
    amount?: number;
    contactId?: ReturnType<typeof RO.contactIdFor>;
    nextDueAtSec?: number;
    rail?: RP.RecurringRail;
    runCount?: number;
  } | null = {},
  o: Partial<Params> = {},
  repo = LS.makeRecurringPaymentsRepository(RO.makeTestLinkyStore().store),
) => {
  if (row)
    Effect.runSync(
      repo.insert({
        id: ORDER_ID,
        createdAtSec: RO.DUE - RO.HOUR,
        contactId: row.contactId ?? NOSTR_ID,
        mintUrl: MINT,
        rail: row.rail ?? "cashu",
        amount: row.amount ?? 100,
        unit: "sat",
        intervalUnit: "hour",
        intervalCount: 6,
        anchorAtSec: RO.DUE,
        timeZone: "UTC",
        progress: RP.recurringProgressColumn({
          runCount: row.runCount ?? 0,
          nextDueAtSec: row.nextDueAtSec ?? RO.DUE,
        }),
      }),
    );
  let params: Params = {
    contacts: [nostrC, lnC],
    dismissPaymentSending: vi.fn(),
    envelopes: mkEnv(),
    fiatRates: null,
    formatDisplayedAmountParts: (n) => ({
      amountText: String(n),
      approxPrefix: "",
      unitLabel: "sat",
    }),
    hydrated: true,
    logPaymentEvent: vi.fn(),
    maybeShowPwaNotification: vi.fn(async () => {}),
    mintBalances: [{ mint: MINT, amount: 1_000 }],
    pushToast: vi.fn(),
    repository: repo,
    sendTokenMessage: vi.fn(async () => ({ status: "sent" as const })),
    showPaidOverlay: vi.fn(),
    showPaymentSending: vi.fn(),
    t: (k) => k,
    dependencies: { nowSec: () => NOW },
    ...o,
  };
  let sched: Sched | null = null;
  const Probe = ({ p, onR }: { p: Params; onR: (s: Sched) => void }) => (
    onR(
      useCoreScheduler({
        ...p,
        acquireWalletWorkGuard:
          lifecycle.acquireWalletWorkGuard ?? (async () => () => {}),
        fetchLnurlInvoice: fetchLnurl,
        isOnline: lifecycle.isOnline,
        subscribeWakeups,
        withTabLockIfFree: lifecycle.withTabLockIfFree,
      }),
    ),
    null
  );
  const renderP = () => <Probe p={params} onR={(s) => (sched = s)} />;
  const view = await renderIntoDocument(renderP());
  await settle();
  const env = () => {
    if (!params.envelopes) throw new Error("no env");
    return params.envelopes;
  };
  const readRow = () => {
    const r = Effect.runSync(repo.byId(ORDER_ID));
    const rec = r ? LS.normalizeRecurringPayment(r) : null;
    const ord = rec ? RP.readRecurringPaymentOrder(rec) : null;
    if (!r || !ord) throw new Error("bad row");
    return { ...r, ...ord.schedule };
  };
  const runNow = async () => (
    await act(async () => void (await sched?.runNow())),
    await settle()
  );
  return {
    ...view,
    env,
    params,
    repo,
    row: readRow,
    setParams: (next: Partial<Params>) => (
      (params = { ...params, ...next }),
      view.rerender(renderP())
    ),
    runNow,
    removeAndRun: () => (Effect.runSync(repo.remove(ORDER_ID)), runNow()),
  };
};
afterEach(() => vi.clearAllMocks());
describe("useRecurringPaymentsScheduler", () => {
  it("completes queued runs on replacement device, handles spent/mixed/busy, and respects balance vs pre-funded envelopes", async () => {
    const mint = fakeMint();
    const first = await mount(
      {},
      {
        envelopes: mkEnv(mint),
        sendTokenMessage: vi.fn(async () => ({ status: "queued" as const })),
      },
    );
    expect(first.row()).toMatchObject({ lastRunStatus: null, runCount: 0 });
    no(first.params.logPaymentEvent);
    no(first.params.showPaidOverlay);
    await first.unmount();
    const next = await mount(null, { envelopes: mkEnv(mint) }, first.repo);
    expect(vi.mocked(next.env().open).mock.calls.map(([a]) => a.key)).toEqual([
      keyOf(0),
    ]);
    got(next.env().send, { ...refOf(0), memo: null });
    got(
      next.params.sendTokenMessage,
      expect.objectContaining({
        clientId: vi.mocked(first.params.sendTokenMessage).mock.calls[0][0]
          .clientId,
        tokenText: TOKEN,
      }),
    );
    expect(next.row()).toMatchObject({ lastRunStatus: "paid", runCount: 1 });
    await next.unmount();
    for (const [st, exp, toast] of [
      ["spent", { lastRunStatus: "paid", runCount: 1 }, null],
      [
        "mixed",
        { lastRunStatus: "failed", runCount: 0 },
        "recurringNeedsAttentionCashu",
      ],
    ] as const) {
      const v = await mount({}, { envelopes: mkEnv(fakeMint({ 0: st })) });
      no(v.env().send);
      expect(v.row()).toMatchObject(exp);
      if (toast) got(v.params.pushToast, toast);
      else no(v.params.showPaidOverlay);
      await v.unmount();
    }
    const busy = await mount(
      {},
      {
        envelopes: mkEnv(fakeMint(), {
          open: vi.fn(async () =>
            Result.fail(
              new LSH.EnvelopeBusy({
                mint: MINT,
                key: LSH.EnvelopeKey.make(keyOf(0)),
              }),
            ),
          ),
        }),
      },
    );
    expect(busy.env().open).toHaveBeenCalledTimes(1);
    expect(busy.row()).toMatchObject({ lastRunStatus: null, runCount: 0 });
    await busy.unmount();
    const wait = await mount(
      { amount: 500 },
      {
        mintBalances: [
          { mint: MINT, amount: 100 },
          { mint: LSH.MintUrl.make("https://other.example"), amount: 5_000 },
        ],
      },
    );
    await wait.runNow();
    no(wait.env().open);
    expect(wait.params.pushToast).toHaveBeenCalledExactlyOnceWith(
      "recurringWaitingForFunds",
    );
    expect(
      wait.params.maybeShowPwaNotification,
    ).toHaveBeenCalledExactlyOnceWith(
      "recurringPaymentTitle",
      "recurringWaitingForFundsBody",
      `recurring-waiting:${ORDER_ID}:${RO.DUE}`,
    );
    await wait.unmount();
    const funded = await mount(
      { amount: 500 },
      { envelopes: mkEnv(fakeMint({ 0: "unspent" })), mintBalances: [] },
    );
    got(funded.env().open, { ...refOf(0), amountSat: 100 });
    expect(funded.row()).toMatchObject({ lastRunStatus: "paid", runCount: 1 });
    expect(funded.params.pushToast).not.toHaveBeenCalledWith(
      "recurringWaitingForFunds",
    );
    await funded.unmount();
  });
  it("recovers deleted Lightning envelopes (including above stale count) and delivers or holds deleted Cashu envelopes", async () => {
    const later = { nextDueAtSec: RO.DUE + 5 * RO.HOUR };
    const ln = await mount(
      { ...later, contactId: LN_ID, rail: "lightning" },
      { envelopes: mkEnv(fakeMint({ 0: "unspent" })) },
    );
    no(ln.env().release);
    await ln.removeAndRun();
    got(ln.env().release, refOf(0));
    no(ln.params.sendTokenMessage);
    await ln.unmount();
    const stale = await mount(
      { ...later, contactId: LN_ID, rail: "lightning" },
      { envelopes: mkEnv(fakeMint({ 0: "spent", 1: "unspent" })) },
    );
    await stale.removeAndRun();
    expect(stale.env().release).toHaveBeenCalledExactlyOnceWith(refOf(1));
    expect(stale.env().state).toHaveBeenLastCalledWith(refOf(2));
    await stale.unmount();
    const cashu = await mount(later, {
      envelopes: mkEnv(fakeMint({ 0: "unspent" })),
    });
    await cashu.removeAndRun();
    no(cashu.env().release);
    got(cashu.env().send, { ...refOf(0), memo: null });
    got(
      cashu.params.sendTokenMessage,
      expect.objectContaining({ contactNpub: "npub1alice", tokenText: TOKEN }),
    );
    expect(cashu.params.maybeShowPwaNotification).toHaveBeenCalledWith(
      "recurringPaymentTitle",
      "recurringDeletedTokenSentBody",
      `recurring-deleted-delivered:${keyOf(0)}`,
    );
    got(
      logMock,
      expect.objectContaining({ tag: "recurring.deletedTokenDelivered" }),
    );
    await cashu.unmount();
    let now = NOW;
    const held = await mount(later, {
      contacts: [lnC],
      dependencies: { nowSec: () => now },
      envelopes: mkEnv(fakeMint({ 0: "unspent" })),
    });
    await held.removeAndRun();
    now += RP.RECURRING_RUN_RETRY_DELAY_SEC;
    await held.runNow();
    no(held.env().send);
    no(held.env().release);
    expect(
      vi
        .mocked(held.params.maybeShowPwaNotification)
        .mock.calls.filter(([, b]) => b === "recurringDeletedTokenKeptBody"),
    ).toHaveLength(1);
    got(
      logMock,
      expect.objectContaining({ tag: "recurring.deletedTokenKept" }),
    );
    await held.setParams({ contacts: [nostrC, lnC] });
    now += RP.RECURRING_RUN_RETRY_DELAY_SEC;
    await held.runNow();
    got(held.env().send, { ...refOf(0), memo: null });
    got(
      held.params.sendTokenMessage,
      expect.objectContaining({ contactNpub: "npub1alice" }),
    );
    await held.unmount();
  });
});
