import * as LSH from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linksync";
import { useRecurringPaymentsScheduler as useCoreScheduler } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsScheduler";
import type { CashuEnvelopes } from "@linky-fit/linky-core/state/linkshu/commands";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import * as RO from "@linky-fit/linky-core/testing/recurringOrders";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import * as RP from "@linky-fit/recurring-payment";
import { Effect, Result } from "effect";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { makePlatformPorts } from "../platform/ports";
import { subscribeWakeups } from "../platform/wakeups";

const reportAppLogMock = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: reportAppLogMock,
}));

const fetchLnurlInvoice = vi.hoisted(() =>
  vi.fn(async (_t: string, amt: number) => ({
    lightningAddress: "bob@example.com",
    pr: `lnbc-mock-${amt}`,
    successAction: null,
  })),
);
const { lifecycle } = makePlatformPorts();
type CoreP = Parameters<typeof useCoreScheduler>[0];
type Params = Omit<
  CoreP,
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

const mkEnv = (
  mint: Map<string, LSH.EnvelopeStatus> = fakeMint(),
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

const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0));
  });
};

const mount = async (
  row: {
    amount?: number;
    contactId?: ReturnType<typeof RO.contactIdFor>;
    nextDueAtSec?: number;
    rail?: RP.RecurringRail;
    runCount?: number;
  } | null = {},
  o: Partial<Params> = {},
  repo: LS.RecurringPaymentsRepository = LS.makeRecurringPaymentsRepository(
    makeTestLinkyStore().store,
  ),
) => {
  if (row !== null) {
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
  }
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
  const Probe = ({ p, onR }: { p: Params; onR: (s: Sched) => void }) => {
    onR(
      useCoreScheduler({
        ...p,
        acquireWalletWorkGuard:
          lifecycle.acquireWalletWorkGuard ?? (async () => () => {}),
        fetchLnurlInvoice,
        isOnline: lifecycle.isOnline,
        subscribeWakeups,
        withTabLockIfFree: lifecycle.withTabLockIfFree,
      }),
    );
    return null;
  };
  const renderP = () => (
    <Probe
      p={params}
      onR={(s) => {
        sched = s;
      }}
    />
  );
  const view = await renderIntoDocument(renderP());
  await settle();
  const env = () => {
    if (!params.envelopes) throw new Error("no env");
    return params.envelopes;
  };
  const readRow = () => {
    const r = Effect.runSync(repo.byId(ORDER_ID));
    const rec = r === null ? null : LS.normalizeRecurringPayment(r);
    const ord = rec === null ? null : RP.readRecurringPaymentOrder(rec);
    if (!r || !ord) throw new Error("bad row");
    return { ...r, ...ord.schedule };
  };
  return {
    ...view,
    env,
    params,
    repo,
    row: readRow,
    setParams: async (next: Partial<Params>) => {
      params = { ...params, ...next };
      await view.rerender(renderP());
    },
    runNow: async () => {
      await act(async () => void (await sched?.runNow()));
      await settle();
    },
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
    expect(first.params.logPaymentEvent).not.toHaveBeenCalled();
    expect(first.params.showPaidOverlay).not.toHaveBeenCalled();
    await first.unmount();

    const next = await mount(null, { envelopes: mkEnv(mint) }, first.repo);
    expect(vi.mocked(next.env().open).mock.calls.map(([a]) => a.key)).toEqual([
      keyOf(0),
    ]);
    expect(next.env().send).toHaveBeenCalledWith({ ...refOf(0), memo: null });
    expect(next.params.sendTokenMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: vi.mocked(first.params.sendTokenMessage).mock.calls[0][0]
          .clientId,
        tokenText: TOKEN,
      }),
    );
    expect(next.row()).toMatchObject({ lastRunStatus: "paid", runCount: 1 });
    await next.unmount();

    for (const [st, expectedRow, toast] of [
      ["spent", { lastRunStatus: "paid", runCount: 1 }, null],
      [
        "mixed",
        { lastRunStatus: "failed", runCount: 0 },
        "recurringNeedsAttentionCashu",
      ],
    ] as const) {
      const v = await mount({}, { envelopes: mkEnv(fakeMint({ 0: st })) });
      expect(v.env().send).not.toHaveBeenCalled();
      expect(v.row()).toMatchObject(expectedRow);
      if (toast) expect(v.params.pushToast).toHaveBeenCalledWith(toast);
      else expect(v.params.showPaidOverlay).not.toHaveBeenCalled();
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
    expect(wait.env().open).not.toHaveBeenCalled();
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
    expect(funded.env().open).toHaveBeenCalledWith({
      ...refOf(0),
      amountSat: 100,
    });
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
    expect(ln.env().release).not.toHaveBeenCalled();
    Effect.runSync(ln.repo.remove(ORDER_ID));
    await ln.runNow();
    expect(ln.env().release).toHaveBeenCalledWith(refOf(0));
    expect(ln.params.sendTokenMessage).not.toHaveBeenCalled();
    await ln.unmount();

    const stale = await mount(
      { ...later, contactId: LN_ID, rail: "lightning" },
      { envelopes: mkEnv(fakeMint({ 0: "spent", 1: "unspent" })) },
    );
    Effect.runSync(stale.repo.remove(ORDER_ID));
    await stale.runNow();
    expect(stale.env().release).toHaveBeenCalledExactlyOnceWith(refOf(1));
    expect(stale.env().state).toHaveBeenLastCalledWith(refOf(2));
    await stale.unmount();

    const cashu = await mount(later, {
      envelopes: mkEnv(fakeMint({ 0: "unspent" })),
    });
    Effect.runSync(cashu.repo.remove(ORDER_ID));
    await cashu.runNow();
    expect(cashu.env().release).not.toHaveBeenCalled();
    expect(cashu.env().send).toHaveBeenCalledWith({ ...refOf(0), memo: null });
    expect(cashu.params.sendTokenMessage).toHaveBeenCalledWith(
      expect.objectContaining({ contactNpub: "npub1alice", tokenText: TOKEN }),
    );
    expect(cashu.params.maybeShowPwaNotification).toHaveBeenCalledWith(
      "recurringPaymentTitle",
      "recurringDeletedTokenSentBody",
      `recurring-deleted-delivered:${keyOf(0)}`,
    );
    expect(reportAppLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ tag: "recurring.deletedTokenDelivered" }),
    );
    await cashu.unmount();

    let now = NOW;
    const held = await mount(later, {
      contacts: [lnC],
      dependencies: { nowSec: () => now },
      envelopes: mkEnv(fakeMint({ 0: "unspent" })),
    });
    Effect.runSync(held.repo.remove(ORDER_ID));
    await held.runNow();
    now += RP.RECURRING_RUN_RETRY_DELAY_SEC;
    await held.runNow();
    expect(held.env().send).not.toHaveBeenCalled();
    expect(held.env().release).not.toHaveBeenCalled();
    expect(
      vi
        .mocked(held.params.maybeShowPwaNotification)
        .mock.calls.filter(([, b]) => b === "recurringDeletedTokenKeptBody"),
    ).toHaveLength(1);
    expect(reportAppLogMock).toHaveBeenCalledWith(
      expect.objectContaining({ tag: "recurring.deletedTokenKept" }),
    );

    await held.setParams({ contacts: [nostrC, lnC] });
    now += RP.RECURRING_RUN_RETRY_DELAY_SEC;
    await held.runNow();
    expect(held.env().send).toHaveBeenCalledWith({ ...refOf(0), memo: null });
    expect(held.params.sendTokenMessage).toHaveBeenCalledWith(
      expect.objectContaining({ contactNpub: "npub1alice" }),
    );
    await held.unmount();
  });
});
