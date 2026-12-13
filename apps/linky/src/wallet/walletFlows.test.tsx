import * as LSH from "@linky-fit/linkshu";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import * as LS from "@linky-fit/linksync";
import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import * as LW from "@linky-fit/linky-core/lib/wallet";
import * as RW from "@linky-fit/linky-core/react/wallet";
import type * as Cmd from "@linky-fit/linky-core/state/linkshu";
import * as SW from "@linky-fit/linky-core/state/wallet";
import * as T from "@linky-fit/linky-core/testing/index";
import * as U from "@linky-fit/linky-core/utils";
import { Effect, Result, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { nip19 } from "nostr-tools";
import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as WebReg from "../../test/webAppRegistry";
import { render, settle } from "../../test/render";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { localStorageKv } from "../platform/browserStorage.web";
import { appConfig } from "../platform/config";
import { useNetworkReady } from "../shell/shellHooks";
import { useLegacyAcceptedTokenDrain } from "./hooks";
const NO_REC = () => () => {};
const dec = Schema.decodeUnknownSync;
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const no = (fn: unknown) => expect(fn).not.toHaveBeenCalled();
const got = <A,>(fn: unknown, a: A) => expect(fn).toHaveBeenCalledWith(a);
const nCalls = (fn: unknown, n: number) => expect(fn).toHaveBeenCalledTimes(n);
const makeOnlineReg = () => {
  const dev = { online: true };
  const ports = WebReg.testPlatformPorts();
  return {
    reg: WebReg.makeTestAppRegistry({
      ports: {
        ...ports,
        lifecycle: { ...ports.lifecycle, isOnline: () => dev.online },
      },
    }),
    setOnline: (v: boolean) => {
      dev.online = v;
    },
  };
};
const { legacyReceive } = vi.hoisted(() => ({
  legacyReceive: vi.fn<Cmd.ReceiveCashuToken>(),
}));
vi.mock("./useLinkshuCommands", () => ({
  useLinkshuCommands: () => ({ receiveCashuToken: legacyReceive }),
}));
type Sp<S extends string> = S extends `${infer A} ${infer B}` ? A | Sp<B> : S;
function nulls<S extends string>(s: S): Record<Sp<S>, null>;
function nulls(s: string) {
  return Object.fromEntries(s.split(" ").map((k) => [k, null]));
}
const MINT = LSH.MintUrl.make("https://mint.example");
const OTHER = "https://other-mint.example";
const INV = "lnbc2100n1pfakeinvoice";
const NPROFILE = nip19.nprofileEncode({
  pubkey: "1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f",
  relays: ["wss://relay.example"],
});
const fmtParts = (n: number) => ({
  approxPrefix: "",
  amountText: String(n),
  unitLabel: "sat",
});
const proof = (secret = "send-secret") => ({
  id: "009a1f293253e41e",
  amount: 21,
  secret,
  C: `02${"cd".repeat(32)}`,
});
const msg = (
  dir: "in" | "out",
  content: string,
  status?: "sent" | "pending",
): U.LocalNostrMessage => ({
  contactId: "contact-1",
  content,
  createdAtSec: 2,
  direction: dir,
  id: "message-1",
  pubkey: "me",
  rumorId: "rumor-1",
  wrapId: "wrap-1",
  ...(status ? { status } : {}),
});
describe("useMeltRecovery", () => {
  type Params = Omit<
    RW.UseMeltRecoveryParams,
    "online" | "subscribeReconnect" | "visible"
  >;
  const upd = vi.fn<Params["transactions"]["update"]>(() => Effect.void);
  const txId = (s: string) => LS.TransactionId.orThrow(s.padEnd(22, "A"));
  const meltRes = (status: LSH.MeltResumeResult["status"], q = "quote-1") =>
    new LSH.MeltResumeResult({
      quoteId: LSH.QuoteId.make(q),
      mint: MINT,
      operationId: LSH.OperationId.make("op-1"),
      amount: LSH.Amount.make(40),
      status,
      receipt:
        status === "paid"
          ? new LSH.MeltReceipt({
              mint: MINT,
              quoteId: LSH.QuoteId.make(q),
              paidAmount: LSH.Amount.make(40),
              feeReserve: LSH.NonNegativeAmount.make(2),
              feePaid: LSH.NonNegativeAmount.make(1),
              changeAmount: LSH.NonNegativeAmount.make(1),
            })
          : null,
    });
  const meltOp = (
    id: string,
    status: LSH.StoredOperation["status"] = "pending",
  ) =>
    dec(LSH.StoredOperation)({
      ...nulls(
        "keysetId invoice sourceMint counter locked expiresAt tokenText error",
      ),
      id,
      kind: "melt",
      status,
      mint: MINT,
      unit: "sat",
      amount: 40,
      feeReserve: 2,
      inputsTotal: 43,
      quoteId: `quote-${id}`,
      createdAt: 1_700_000_000,
    });
  const row = (
    id: string,
    q: string | null,
    status: LS.TransactionRecord["status"] = "pending",
    mint = "https://mint.example",
  ): LS.TransactionRecord => ({
    ...nulls("amount fee note iconKind contactId unit error pendingLabel"),
    id: txId(id),
    ownerId: LS.OwnerId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdAtSec: 1,
    direction: "out",
    status,
    category: "lightning",
    method: "lightning_invoice",
    detailsJson: q === null ? null : JSON.stringify({ meltQuoteId: q }),
    mint,
  });
  let vis: DocumentVisibilityState = "visible";
  let dev = makeOnlineReg();
  const mount = async (
    init: {
      results?: ReadonlyArray<LSH.MeltResumeResult>;
      operations?: ReadonlyArray<LSH.StoredOperation>;
      records?: ReadonlyArray<LS.TransactionRecord>;
    } = {},
  ) => {
    const resume = vi.fn<NonNullable<Params["resumePendingCashuMelts"]>>(
      async () => init.results ?? [],
    );
    const toast = vi.fn();
    const Probe = ({ p }: { p: Params }) => {
      const { ready } = useNetworkReady();
      RW.useMeltRecovery({
        ...p,
        online: ready,
        subscribeReconnect: NO_REC,
        visible: ready,
      });
      return null;
    };
    dev = makeOnlineReg();
    const wrap = (
      operations: ReadonlyArray<LSH.StoredOperation>,
      records: ReadonlyArray<LS.TransactionRecord>,
    ) => (
      <RegistryContext.Provider value={dev.reg}>
        <Probe
          p={{
            operations,
            pushToast: toast,
            records,
            resumePendingCashuMelts: resume,
            t: (k) => k,
            transactions: { update: upd },
          }}
        />
      </RegistryContext.Provider>
    );
    const view = await renderIntoDocument(
      wrap(init.operations ?? [], init.records ?? []),
    );
    await act(async () => Promise.resolve());
    return {
      ...view,
      toast,
      resume,
      rerenderWith: (
        ops: ReadonlyArray<LSH.StoredOperation>,
        recs: ReadonlyArray<LS.TransactionRecord> = [],
      ) => view.rerender(wrap(ops, recs)),
    };
  };
  beforeEach(() => {
    vis = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => vis);
  });
  afterEach(
    () => (vi.useRealTimers(), vi.restoreAllMocks(), vi.clearAllMocks()),
  );
  it("settles matching rows, tolerates errors, ignores other mints/pending, settles pre-closed melts, and serializes passes", async () => {
    const v1 = await mount({
      results: [meltRes("paid")],
      records: [
        row("tx-other", "quote-9"),
        row("tx-settled", "quote-1", "ok"),
        row("tx-1", "quote-1"),
        row("tx-chat", null),
        row("tx-other-mint", "quote-1", "pending", "https://other.example"),
      ],
    });
    expect(upd).toHaveBeenCalledExactlyOnceWith(txId("tx-1"), {
      status: "ok",
      amount: 40,
      fee: 1,
    });
    got(v1.toast, "payPendingPaid");
    await v1.unmount();
    upd.mockClear();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    upd.mockImplementationOnce(() => Effect.die(new Error("quota")));
    const v2 = await mount({
      results: [meltRes("paid"), meltRes("unpaid", "quote-2")],
      records: [row("tx-1", "quote-1"), row("tx-2", "quote-2")],
    });
    nCalls(upd, 2);
    expect(upd).toHaveBeenLastCalledWith(txId("tx-2"), {
      status: "error",
      error: "Lightning payment failed",
    });
    got(v2.toast, "payPendingPaid");
    got(v2.toast, "payPendingFailed");
    await v2.unmount();
    upd.mockClear();
    const v3 = await mount({
      results: [meltRes("pending"), meltRes("unresolved")],
      records: [row("tx-1", "quote-1")],
    });
    no(upd);
    no(v3.toast);
    await v3.unmount();
    const [paid, unpaid] = [
      meltOp("op-paid", "paid"),
      meltOp("op-unpaid", "unpaid"),
    ];
    const v4 = await mount({ operations: [paid, unpaid] });
    nCalls(v4.resume, 1);
    await v4.rerenderWith(
      [paid, unpaid],
      [
        { ...row("ignored", null), id: LS.transactionIdForOperation(paid.id) },
        row("tx-unpaid", "quote-op-unpaid"),
      ],
    );
    await act(async () => Promise.resolve());
    nCalls(v4.resume, 2);
    expect(upd).toHaveBeenCalledWith(LS.transactionIdForOperation(paid.id), {
      status: "ok",
      amount: 40,
    });
    expect(upd).toHaveBeenCalledWith(txId("tx-unpaid"), {
      status: "error",
      error: "Lightning payment failed",
    });
    no(v4.toast);
    await v4.unmount();
    vi.useFakeTimers();
    const v5 = await mount({ operations: [meltOp("op-1")] });
    v5.resume.mockImplementation(() => new Promise(() => {}));
    const adv = (ms: number) =>
      act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await adv(3_000);
    const stuck = v5.resume.mock.calls.length;
    await adv(120_000);
    for (const s of ["hidden", "visible"] as const) {
      vis = s;
      await act(
        async () => void document.dispatchEvent(new Event("visibilitychange")),
      );
    }
    dev.setOnline(true);
    await adv(3_000);
    nCalls(v5.resume, stuck);
    await v5.unmount();
  });
});
describe("useTopupFlow", () => {
  const nav = vi.fn();
  const topupQ = (q = "quote-1") =>
    new LSH.TopupQuote({
      quoteId: LSH.QuoteId.make(q),
      mint: MINT,
      amount: LSH.Amount.make(21),
      invoice: LSH.Bolt11Invoice.make(INV),
      expiresAt: null,
      locked: false,
    });
  const deferred = (quote: LSH.TopupQuote) => {
    type R = Awaited<Cmd.CashuTopupHandle["completion"]>;
    let res!: (r: R) => void;
    const completion = new Promise<R>((r) => (res = r));
    return {
      handle: { quote, completion },
      settle: (r: R) => act(async () => (res(r), await completion)),
    };
  };
  const setup = async (o: {
    adoptingQuotes?: SW.NpubCashAdoptingQuotes;
    resumePendingCashuTopups?: Cmd.ResumePendingCashuTopups;
    routeKind?: string;
    startCashuTopup?: Cmd.StartCashuTopup;
    topupRecipientNprofile?: string | null;
  }) => {
    type Flow = ReturnType<typeof RW.useTopupFlow> &
      ReturnType<typeof RW.useTopupInvoice>;
    const fRef: { current: Flow | null } = { current: null };
    const rRef: { current: (id: PaymentRequestId, sat: number) => void } = {
      current: () => {},
    };
    const [log, overlay] = [vi.fn(), vi.fn()];
    const Harness = () => {
      const [rx, setRx] = React.useState<LW.ReceivedSatByRequestId>(new Map());
      const flow = RW.useTopupFlow({
        defaultMintUrl: MINT,
        formatDisplayedAmountParts: fmtParts,
        leaveInvoice: () => nav({ route: "wallet" }),
        logPaymentEvent: log,
        mainMintUrl: appConfig.mainMintUrl,
        receivedSatByRequestId: rx,
        requestMintUrls: [OTHER, MINT],
        resumePendingCashuTopups: o.resumePendingCashuTopups ?? null,
        routeKind: o.routeKind ?? "topupInvoice",
        showPaidOverlay: overlay,
        startCashuTopup: o.startCashuTopup ?? null,
        subscribeReconnect: NO_REC,
        t: (k) => k,
        topupRecipientNprofile: o.topupRecipientNprofile ?? null,
      });
      const inv = RW.useTopupInvoice();
      React.useEffect(() => {
        fRef.current = { ...flow, ...inv };
        rRef.current = (id, sat) =>
          setRx((m) => new Map([...m, [id, (m.get(id) ?? 0) + sat]]));
      }, [flow, inv]);
      return null;
    };
    const { unmount } = await renderIntoDocument(
      <RegistryContext.Provider
        value={AtomRegistry.make({
          initialValues: o.adoptingQuotes
            ? [
                [
                  SW.npubCashAdoptingQuotesAtom,
                  AsyncResult.success(o.adoptingQuotes),
                ],
              ]
            : [],
        })}
      >
        <Harness />
      </RegistryContext.Provider>,
    );
    return {
      flow: () => {
        if (!fRef.current) throw new Error("not mounted");
        return fRef.current;
      },
      log,
      rx: (id: PaymentRequestId, sat: number) =>
        act(async () => rRef.current(id, sat)),
      overlay,
      unmount,
    };
  };
  afterEach(
    () => (vi.clearAllMocks(), vi.useRealTimers(), localStorage.clear()),
  );
  it("excludes quote id from QR, closes only on matching request id receives, and defers npub.cash-adopted quotes", async () => {
    const q = topupQ();
    const h = await setup({
      startCashuTopup: vi.fn<Cmd.StartCashuTopup>(async () =>
        Result.succeed(deferred(q).handle),
      ),
      topupRecipientNprofile: NPROFILE,
    });
    await act(async () => h.flow().setTopupAmount("21"));
    await vi.waitFor(() =>
      expect(h.flow().topupInvoiceCashuRequest).not.toBeNull(),
    );
    const req = LW.parseCashuPaymentRequestMessage(
      h.flow().topupInvoiceCashuRequest ?? "",
    );
    if (req?.requestId == null) throw new Error("missing requestId");
    expect(req.requestId).not.toBe(q.quoteId);
    eq(req.mintUrls, [MINT, OTHER]);
    expect(h.flow().topupInvoiceCashuRequest).not.toContain(q.quoteId);
    expect(h.flow().topupInvoiceQrPayload).not.toContain(q.quoteId);
    vi.useFakeTimers();
    await h.rx(PaymentRequestId.make("someone-else"), 21);
    eq(h.flow().topupInvoice, INV);
    await h.rx(req.requestId, 20);
    eq(h.flow().topupInvoice, INV);
    await h.rx(req.requestId, 1);
    eq([h.flow().topupInvoice, h.flow().topupAmount], [null, ""]);
    no(h.log);
    no(h.overlay);
    await act(async () => void vi.advanceTimersByTime(1400));
    got(nav, { route: "wallet" });
    await h.unmount();
    vi.useRealTimers();
    const aq = topupQ("quote-adopting");
    const adopting = SW.makeNpubCashAdoptingQuotes(
      localStorageKv,
      (p) => `${p}.owner`,
    );
    adopting.start({
      quoteId: aq.quoteId,
      mint: aq.mint,
      amountSat: 21,
      invoice: aq.invoice,
      paidAt: 1_700_000_000,
      expiresAt: null,
      locked: false,
    });
    const d = deferred(aq);
    const h2 = await setup({
      adoptingQuotes: adopting,
      resumePendingCashuTopups: async () => [d.handle],
      routeKind: "wallet",
    });
    await d.settle(
      Result.succeed(
        new LSH.TopupReceipt({
          operationId: LSH.OperationId.make("op-1"),
          tokenText: LSH.TokenText.make("cashuBfaketoken"),
          mint: aq.mint,
          amount: aq.amount,
          quoteId: aq.quoteId,
        }),
      ),
    );
    no(h2.log);
    no(h2.overlay);
    await h2.unmount();
  });
});
describe("wallet hooks & confirmations", () => {
  it("useSaveCashuFromText handles spent, pending resume, and automatic discarded tokens", async () => {
    const setupSave = async (
      receiveCashuToken: Cmd.ReceiveCashuToken,
      cashuTransfers: readonly LSH.TokenTransfer[] = [],
    ) => {
      const ref: {
        current: ReturnType<typeof RW.useSaveCashuFromText> | null;
      } = { current: null };
      const [setStatus, logPaymentEvent] = [vi.fn(), vi.fn()];
      const Probe = () => {
        const save = RW.useSaveCashuFromText({
          ...RW.useCashuDomain({ cashuTransfers, walletLoaded: true }),
          allowTestMints: true,
          formatDisplayedAmountParts: fmtParts,
          isMintDeleted: () => false,
          logPaymentEvent,
          mintInfoByUrl: new Map(),
          navigate: () => {},
          receiveCashuToken,
          refreshMintInfo: async () => undefined,
          runQueued: SW.makeWalletOps(() => {}).runQueuedTask,
          setCashuDraft: vi.fn(),
          setStatus,
          showPaidOverlay: () => undefined,
          t: (k) => k,
          touchMintInfo: () => undefined,
        });
        React.useEffect(() => {
          ref.current = save;
        }, [save]);
        return null;
      };
      await renderIntoDocument(<Probe />);
      if (!ref.current) throw new Error("not mounted");
      return { save: ref.current, setStatus, logPaymentEvent };
    };
    const onR1 = vi.fn();
    await (
      await setupSave(async () =>
        Result.fail(
          new LSH.TokenAlreadySpent({ mint: LSH.MintUrl.make("https://x.cz") }),
        ),
      )
    ).save("cashuBspenttoken", { onResolved: onR1 });
    got(onR1, "terminal");
    const pending = dec(LSH.TokenTransfer)(
      T.createTransferFixture({ kind: "receive", status: "pending" }),
    );
    const rec = vi.fn<Cmd.ReceiveCashuToken>(async () =>
      Result.succeed(
        new LSH.ReceiveReceipt({
          operationId: pending.id,
          tokenText: pending.tokenText,
          mint: pending.mint,
          unit: pending.unit,
          amount: pending.amount,
        }),
      ),
    );
    const s2 = await setupSave(rec, [pending]);
    await s2.save(pending.tokenText);
    expect(rec).toHaveBeenCalledWith(pending.tokenText, { automatic: false });
    got(
      s2.logPaymentEvent,
      expect.objectContaining({
        status: "ok",
        transactionId: LS.transactionIdForOperation(pending.id),
      }),
    );
    const onR3 = vi.fn();
    const autoRec = vi.fn<Cmd.ReceiveCashuToken>(async () =>
      Result.fail(
        new LSH.TokenAlreadyKnown({
          operationId: LSH.OperationId.make("AQEBAQEBAQEBAQEBAQEBAQ"),
        }),
      ),
    );
    const s3 = await setupSave(autoRec);
    await s3.save("cashuBdiscarded", { automatic: true, onResolved: onR3 });
    expect(autoRec).toHaveBeenCalledWith("cashuBdiscarded", {
      automatic: true,
    });
    got(onR3, "terminal");
    no(s3.setStatus);
  });
  it("useTransferCleanup, useInterruptedReceiveRecovery, useLegacyAcceptedTokenDrain, and payment request confirmation", async () => {
    const p = proof();
    const tok = `cashuA${U.encodeBase64Url(new TextEncoder().encode(JSON.stringify({ token: [{ mint: MINT, proofs: [p] }], unit: "sat" })))}`;
    const pay = JSON.stringify({
      id: "pay-1",
      mint: MINT,
      unit: "sat",
      proofs: [p],
    });
    const pendingSend = dec(LSH.TokenTransfer)({
      id: "send-op",
      kind: "send",
      status: "pending",
      tokenText: tok,
      amount: 21,
      mint: MINT,
      unit: "sat",
      error: null,
      createdAt: 1,
    });
    for (const [content, status, shouldForget] of [
      [tok, "sent", true],
      [pay, "sent", true],
      [pay, "pending", false],
    ] as const) {
      const forget = vi.fn(async () => Result.succeed(undefined));
      const lc: Cmd.CashuTransferLifecycle = {
        reclaim: vi.fn(),
        checkIssuedClaims: vi.fn(),
        forget,
        importLegacyRows: vi.fn(),
        importOperation: vi.fn(),
        importProofs: vi.fn(),
        markExternalized: vi.fn(),
        markIssued: vi.fn(),
        returnToWallet: vi.fn(),
      };
      const H = () => (
        RW.useTransferCleanup({
          chatMessages: [],
          contacts: [],
          currentNpub: null,
          lifecycle: lc,
          nostrMessagesLocal: [msg("out", content, status)],
          nostrMessagesRecent: [],
          walletTransfers: [pendingSend],
        }),
        null
      );
      const { unmount } = await renderIntoDocument(<H />);
      if (shouldForget) got(forget, "send-op");
      else no(forget);
      await unmount();
    }
    const mkTr = (
      id: string,
      kind: "send" | "receive",
      status: LSH.TokenTransfer["status"],
      error: string | null = null,
    ) =>
      dec(LSH.TokenTransfer)(
        T.createTransferFixture({
          id,
          kind,
          status,
          error,
          tokenText: LSH.encodeToken(
            dec(LSH.DecodedToken)({
              mint: MINT,
              unit: "sat",
              memo: null,
              proofs: [proof(id)],
            }),
          ),
        }),
      );
    const interrupted = mkTr("AQEBAQEBAQEBAQEBAQEBAQ", "receive", "pending");
    const fromChat = mkTr("AgICAgICAgICAgICAgICAg", "receive", "pending");
    const unreachable = mkTr(
      "BgYGBgYGBgYGBgYGBgYGBg",
      "receive",
      "failed",
      JSON.stringify({ _tag: "MintUnreachable", mint: MINT }),
    );
    const transfers = [
      interrupted,
      fromChat,
      unreachable,
      mkTr("AwMDAwMDAwMDAwMDAwMDAw", "receive", "done"),
      mkTr(
        "BAQEBAQEBAQEBAQEBAQEBA",
        "receive",
        "failed",
        JSON.stringify({ _tag: "TokenAlreadySpent", mint: MINT }),
      ),
      mkTr("BQUFBQUFBQUFBQUFBQUFBQ", "send", "pending"),
    ];
    const saveFn = vi.fn(async () => undefined);
    const RecProbe = ({ ready }: { ready: boolean }) => (
      RW.useInterruptedReceiveRecovery({
        cashuTransfers: transfers,
        messages: [msg("in", `thanks ${fromChat.tokenText}`)],
        ready,
        saveCashuFromText: saveFn,
      }),
      null
    );
    const recView = await renderIntoDocument(<RecProbe ready={false} />);
    no(saveFn);
    await recView.rerender(<RecProbe ready />);
    await recView.rerender(<RecProbe ready />);
    eq(saveFn.mock.calls, [
      [interrupted.tokenText, { automatic: true }],
      [unreachable.tokenText, { automatic: true }],
    ]);
    const KEY = "linky.lastAcceptedCashuToken.v1";
    legacyReceive.mockReset().mockResolvedValue(
      Result.succeed(
        dec(LSH.ReceiveReceipt)({
          amount: 21,
          mint: MINT,
          operationId: "op-1",
          tokenText: "cashuBremembered",
          unit: "sat",
        }),
      ),
    );
    const Drain = () => (useLegacyAcceptedTokenDrain(), null);
    const dev = T.memoryKvPorts({ [KEY]: "cashuBremembered" });
    await render(<Drain />, T.makeTestAppRegistry({ ports: dev.ports }));
    await settle();
    expect(legacyReceive).toHaveBeenCalledExactlyOnceWith("cashuBremembered");
    eq(dev.items.has(KEY), false);
    await render(<Drain />, T.makeTestAppRegistry({ ports: dev.ports }));
    await settle();
    expect(legacyReceive).toHaveBeenCalledOnce();
    const direct = (amount: number, fee = 0): SW.PaymentRequestQuote => ({
      _tag: "Direct",
      amount,
      fee,
      mint: MINT,
      methodFee: 0,
    });
    const overLn = (addsMint: boolean): SW.PaymentRequestQuote => ({
      _tag: "Lightning",
      amount: 100,
      fee: 5,
      sourceMint: LSH.MintUrl.make("https://source.example"),
      targetMint: "https://target.example",
      addsMint,
      moveAmount: 101,
    });
    const needs = (
      o: Partial<Parameters<typeof RW.needsPaymentRequestConfirmation>[0]>,
    ) =>
      RW.needsPaymentRequestConfirmation({
        autoPayLimit: 100,
        approval: "scan",
        quote: direct(100),
        recipientDiffers: false,
        ...o,
      });
    eq(
      [
        needs({ quote: direct(100) }),
        needs({ quote: direct(99, 2) }),
        needs({ quote: null, approval: "tap" }),
        needs({ recipientDiffers: true, approval: "tap" }),
        needs({ quote: overLn(true), approval: "tap" }),
        needs({ quote: overLn(false), autoPayLimit: 1_000 }),
      ],
      [false, true, true, true, true, false],
    );
  });
});
