import * as LSH from "@linky-fit/linkshu";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import * as LS from "@linky-fit/linksync";
import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import { parseCashuPaymentRequestMessage } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import type { ReceivedSatByRequestId } from "@linky-fit/linky-core/lib/paymentRequestStatus";
import { useCashuDomain } from "@linky-fit/linky-core/react/wallet/useCashuDomain";
import { needsPaymentRequestConfirmation } from "@linky-fit/linky-core/react/wallet/useCashuPaymentRequestConfirmation";
import { useInterruptedReceiveRecovery } from "@linky-fit/linky-core/react/wallet/useInterruptedReceiveRecovery";
import {
  useMeltRecovery,
  type UseMeltRecoveryParams,
} from "@linky-fit/linky-core/react/wallet/useMeltRecovery";
import { useSaveCashuFromText } from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";
import {
  useTopupFlow,
  useTopupInvoice,
} from "@linky-fit/linky-core/react/wallet/useTopupFlow";
import { useTransferCleanup } from "@linky-fit/linky-core/react/wallet/useTransferCleanup";
import type * as Cmd from "@linky-fit/linky-core/state/linkshu/commands";
import * as NC from "@linky-fit/linky-core/state/wallet/npubCash";
import { makeWalletOps } from "@linky-fit/linky-core/state/wallet/opQueue";
import type { PaymentRequestQuote } from "@linky-fit/linky-core/state/wallet/payments";
import {
  makeTestAppRegistry,
  memoryKvPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createTransferFixture } from "@linky-fit/linky-core/testing/cashuInventory";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { encodeBase64Url } from "@linky-fit/linky-core/utils/base64";
import { Effect, Result, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { nip19 } from "nostr-tools";
import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry as makeWebRegistry,
  testPlatformPorts,
} from "../../test/webAppRegistry";
import { render, settle } from "../../test/render";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { localStorageKv } from "../platform/browserStorage.web";
import { appConfig } from "../platform/config";
import { useNetworkReady } from "../shell/useNetworkReady";
import { useLegacyAcceptedTokenDrain } from "./useLegacyAcceptedTokenDrain";

const NO_RECONNECT = () => () => {};
const makeOnlineRegistry = () => {
  const dev = { online: true };
  const ports = testPlatformPorts();
  return {
    registry: makeWebRegistry({
      ports: {
        ...ports,
        lifecycle: { ...ports.lifecycle, isOnline: () => dev.online },
      },
    }),
    setOnline: (online: boolean) => {
      dev.online = online;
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

const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const MINT = LSH.MintUrl.make("https://mint.example");
const OTHER_MINT = "https://other-mint.example";
const INVOICE = "lnbc2100n1pfakeinvoice";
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
  direction: "in" | "out",
  content: string,
  status?: "sent" | "pending",
): LocalNostrMessage => ({
  contactId: "contact-1",
  content,
  createdAtSec: 2,
  direction,
  id: "message-1",
  pubkey: "me",
  rumorId: "rumor-1",
  wrapId: "wrap-1",
  ...(status ? { status } : {}),
});

describe("useMeltRecovery", () => {
  type Params = Omit<
    UseMeltRecoveryParams,
    "online" | "subscribeReconnect" | "visible"
  >;
  const updateMock = vi.fn<Params["transactions"]["update"]>(() => Effect.void);
  const txId = (name: string) => LS.TransactionId.orThrow(name.padEnd(22, "A"));
  const meltRes = (
    status: LSH.MeltResumeResult["status"],
    quoteId = "quote-1",
  ) =>
    new LSH.MeltResumeResult({
      quoteId: LSH.QuoteId.make(quoteId),
      mint: MINT,
      operationId: LSH.OperationId.make("op-1"),
      amount: LSH.Amount.make(40),
      status,
      receipt:
        status === "paid"
          ? new LSH.MeltReceipt({
              mint: MINT,
              quoteId: LSH.QuoteId.make(quoteId),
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
    Schema.decodeUnknownSync(LSH.StoredOperation)({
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
  const pendingRow = (
    id: string,
    quoteId: string | null,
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
    detailsJson:
      quoteId === null ? null : JSON.stringify({ meltQuoteId: quoteId }),
    mint,
  });

  let visibility: DocumentVisibilityState = "visible";
  let device = makeOnlineRegistry();

  const mount = async (
    init: {
      results?: ReadonlyArray<LSH.MeltResumeResult>;
      operations?: ReadonlyArray<LSH.StoredOperation>;
      records?: ReadonlyArray<LS.TransactionRecord>;
    } = {},
  ) => {
    const resumePendingCashuMelts = vi.fn<
      NonNullable<Params["resumePendingCashuMelts"]>
    >(async () => init.results ?? []);
    const pushToast = vi.fn();
    const mk = (
      operations: ReadonlyArray<LSH.StoredOperation>,
      records: ReadonlyArray<LS.TransactionRecord>,
    ): Params => ({
      operations,
      pushToast,
      records,
      resumePendingCashuMelts,
      t: (k) => k,
      transactions: { update: updateMock },
    });
    const Probe = ({ params }: { params: Params }) => {
      const { ready } = useNetworkReady();
      useMeltRecovery({
        ...params,
        online: ready,
        subscribeReconnect: NO_RECONNECT,
        visible: ready,
      });
      return null;
    };
    device = makeOnlineRegistry();
    const wrap = (
      ops: ReadonlyArray<LSH.StoredOperation>,
      recs: ReadonlyArray<LS.TransactionRecord>,
    ) => (
      <RegistryContext.Provider value={device.registry}>
        <Probe params={mk(ops, recs)} />
      </RegistryContext.Provider>
    );
    const view = await renderIntoDocument(
      wrap(init.operations ?? [], init.records ?? []),
    );
    await act(async () => Promise.resolve());
    return {
      ...view,
      pushToast,
      resumePendingCashuMelts,
      rerenderWith: (
        ops: ReadonlyArray<LSH.StoredOperation>,
        recs: ReadonlyArray<LS.TransactionRecord> = [],
      ) => view.rerender(wrap(ops, recs)),
    };
  };

  beforeEach(() => {
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibility,
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("settles matching rows, tolerates errors, ignores other mints/pending, settles pre-closed melts, and serializes passes", async () => {
    const v1 = await mount({
      results: [meltRes("paid")],
      records: [
        pendingRow("tx-other", "quote-9"),
        pendingRow("tx-settled", "quote-1", "ok"),
        pendingRow("tx-1", "quote-1"),
        pendingRow("tx-chat", null),
        pendingRow(
          "tx-other-mint",
          "quote-1",
          "pending",
          "https://other.example",
        ),
      ],
    });
    expect(updateMock).toHaveBeenCalledExactlyOnceWith(txId("tx-1"), {
      status: "ok",
      amount: 40,
      fee: 1,
    });
    expect(v1.pushToast).toHaveBeenCalledWith("payPendingPaid");
    await v1.unmount();

    updateMock.mockClear();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    updateMock.mockImplementationOnce(() => Effect.die(new Error("quota")));
    const v2 = await mount({
      results: [meltRes("paid"), meltRes("unpaid", "quote-2")],
      records: [pendingRow("tx-1", "quote-1"), pendingRow("tx-2", "quote-2")],
    });
    expect(updateMock).toHaveBeenCalledTimes(2);
    expect(updateMock).toHaveBeenLastCalledWith(txId("tx-2"), {
      status: "error",
      error: "Lightning payment failed",
    });
    expect(v2.pushToast).toHaveBeenCalledWith("payPendingPaid");
    expect(v2.pushToast).toHaveBeenCalledWith("payPendingFailed");
    await v2.unmount();

    updateMock.mockClear();
    const v3 = await mount({
      results: [meltRes("pending"), meltRes("unresolved")],
      records: [pendingRow("tx-1", "quote-1")],
    });
    expect(updateMock).not.toHaveBeenCalled();
    expect(v3.pushToast).not.toHaveBeenCalled();
    await v3.unmount();

    const paid = meltOp("op-paid", "paid");
    const unpaid = meltOp("op-unpaid", "unpaid");
    const v4 = await mount({ operations: [paid, unpaid] });
    expect(v4.resumePendingCashuMelts).toHaveBeenCalledTimes(1);
    await v4.rerenderWith(
      [paid, unpaid],
      [
        {
          ...pendingRow("ignored", null),
          id: LS.transactionIdForOperation(paid.id),
        },
        pendingRow("tx-unpaid", "quote-op-unpaid"),
      ],
    );
    await act(async () => Promise.resolve());
    expect(v4.resumePendingCashuMelts).toHaveBeenCalledTimes(2);
    expect(updateMock).toHaveBeenCalledWith(
      LS.transactionIdForOperation(paid.id),
      { status: "ok", amount: 40 },
    );
    expect(updateMock).toHaveBeenCalledWith(txId("tx-unpaid"), {
      status: "error",
      error: "Lightning payment failed",
    });
    expect(v4.pushToast).not.toHaveBeenCalled();
    await v4.unmount();

    vi.useFakeTimers();
    const v5 = await mount({ operations: [meltOp("op-1")] });
    v5.resumePendingCashuMelts.mockImplementation(() => new Promise(() => {}));
    await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
    const stuckAt = v5.resumePendingCashuMelts.mock.calls.length;
    await act(async () => void (await vi.advanceTimersByTimeAsync(120_000)));
    for (const v of ["hidden", "visible"] as const) {
      visibility = v;
      await act(
        async () => void document.dispatchEvent(new Event("visibilitychange")),
      );
    }
    device.setOnline(true);
    await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
    expect(v5.resumePendingCashuMelts).toHaveBeenCalledTimes(stuckAt);
    await v5.unmount();
  });
});

describe("useTopupFlow", () => {
  const navigateToMock = vi.fn();
  const topupQuote = (quoteId = "quote-1") =>
    new LSH.TopupQuote({
      quoteId: LSH.QuoteId.make(quoteId),
      mint: MINT,
      amount: LSH.Amount.make(21),
      invoice: LSH.Bolt11Invoice.make(INVOICE),
      expiresAt: null,
      locked: false,
    });
  const deferredHandle = (quote: LSH.TopupQuote) => {
    let resolve: (r: Awaited<Cmd.CashuTopupHandle["completion"]>) => void;
    const completion = new Promise<Awaited<Cmd.CashuTopupHandle["completion"]>>(
      (res) => {
        resolve = res;
      },
    );
    return {
      handle: { quote, completion },
      settle: async (r: Awaited<Cmd.CashuTopupHandle["completion"]>) => {
        await act(async () => {
          resolve(r);
          await completion;
        });
      },
    };
  };
  const setup = async (opts: {
    adoptingQuotes?: NC.NpubCashAdoptingQuotes;
    resumePendingCashuTopups?: Cmd.ResumePendingCashuTopups;
    routeKind?: string;
    startCashuTopup?: Cmd.StartCashuTopup;
    topupRecipientNprofile?: string | null;
  }) => {
    type Flow = ReturnType<typeof useTopupFlow> &
      ReturnType<typeof useTopupInvoice>;
    const flowRef: { current: Flow | null } = { current: null };
    const receiveRef: { current: (id: PaymentRequestId, sat: number) => void } =
      { current: () => {} };
    const logPaymentEvent = vi.fn();
    const showPaidOverlay = vi.fn();
    const Harness = () => {
      const [received, setReceived] = React.useState<ReceivedSatByRequestId>(
        new Map(),
      );
      const flow = useTopupFlow({
        defaultMintUrl: MINT,
        formatDisplayedAmountParts: fmtParts,
        leaveInvoice: () => navigateToMock({ route: "wallet" }),
        logPaymentEvent,
        mainMintUrl: appConfig.mainMintUrl,
        receivedSatByRequestId: received,
        requestMintUrls: [OTHER_MINT, MINT],
        resumePendingCashuTopups: opts.resumePendingCashuTopups ?? null,
        routeKind: opts.routeKind ?? "topupInvoice",
        showPaidOverlay,
        startCashuTopup: opts.startCashuTopup ?? null,
        subscribeReconnect: NO_RECONNECT,
        t: (k) => k,
        topupRecipientNprofile: opts.topupRecipientNprofile ?? null,
      });
      const inv = useTopupInvoice();
      React.useEffect(() => {
        flowRef.current = { ...flow, ...inv };
        receiveRef.current = (id, sat) =>
          setReceived((m) => new Map([...m, [id, (m.get(id) ?? 0) + sat]]));
      }, [flow, inv]);
      return null;
    };
    const { unmount } = await renderIntoDocument(
      <RegistryContext.Provider
        value={AtomRegistry.make({
          initialValues: opts.adoptingQuotes
            ? [
                [
                  NC.npubCashAdoptingQuotesAtom,
                  AsyncResult.success(opts.adoptingQuotes),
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
        if (!flowRef.current) throw new Error("not mounted");
        return flowRef.current;
      },
      logPaymentEvent,
      receivePayment: async (id: PaymentRequestId, sat: number) =>
        act(async () => receiveRef.current(id, sat)),
      showPaidOverlay,
      unmount,
    };
  };

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    localStorage.clear();
  });

  it("excludes quote id from QR, closes only on matching request id receives, and defers npub.cash-adopted quotes", async () => {
    const quote = topupQuote();
    const h = await setup({
      startCashuTopup: vi.fn<Cmd.StartCashuTopup>(async () =>
        Result.succeed(deferredHandle(quote).handle),
      ),
      topupRecipientNprofile: NPROFILE,
    });
    await act(async () => h.flow().setTopupAmount("21"));
    await vi.waitFor(() =>
      expect(h.flow().topupInvoiceCashuRequest).not.toBeNull(),
    );
    const req = parseCashuPaymentRequestMessage(
      h.flow().topupInvoiceCashuRequest ?? "",
    );
    if (req?.requestId == null) throw new Error("missing requestId");
    expect(req.requestId).not.toBe(quote.quoteId);
    eq(req.mintUrls, [MINT, OTHER_MINT]);
    expect(h.flow().topupInvoiceCashuRequest).not.toContain(quote.quoteId);
    expect(h.flow().topupInvoiceQrPayload).not.toContain(quote.quoteId);

    vi.useFakeTimers();
    await h.receivePayment(PaymentRequestId.make("someone-else"), 21);
    eq(h.flow().topupInvoice, INVOICE);
    await h.receivePayment(req.requestId, 20);
    eq(h.flow().topupInvoice, INVOICE);
    await h.receivePayment(req.requestId, 1);
    eq(h.flow().topupInvoice, null);
    eq(h.flow().topupAmount, "");
    expect(h.logPaymentEvent).not.toHaveBeenCalled();
    expect(h.showPaidOverlay).not.toHaveBeenCalled();
    await act(async () => void vi.advanceTimersByTime(1400));
    expect(navigateToMock).toHaveBeenCalledWith({ route: "wallet" });
    await h.unmount();

    vi.useRealTimers();
    const aq = topupQuote("quote-adopting");
    const adopting = NC.makeNpubCashAdoptingQuotes(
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
    const d = deferredHandle(aq);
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
    expect(h2.logPaymentEvent).not.toHaveBeenCalled();
    expect(h2.showPaidOverlay).not.toHaveBeenCalled();
    await h2.unmount();
  });
});

describe("wallet hooks & confirmations", () => {
  it("useSaveCashuFromText handles spent, pending resume, and automatic discarded tokens", async () => {
    const setupSave = async (
      receiveCashuToken: Cmd.ReceiveCashuToken,
      cashuTransfers: readonly LSH.TokenTransfer[] = [],
    ) => {
      const ref: { current: ReturnType<typeof useSaveCashuFromText> | null } = {
        current: null,
      };
      const setStatus = vi.fn();
      const logPaymentEvent = vi.fn();
      const Probe = () => {
        const cashu = useCashuDomain({ cashuTransfers, walletLoaded: true });
        const save = useSaveCashuFromText({
          ...cashu,
          allowTestMints: true,
          formatDisplayedAmountParts: fmtParts,
          isMintDeleted: () => false,
          logPaymentEvent,
          mintInfoByUrl: new Map(),
          navigate: () => {},
          receiveCashuToken,
          refreshMintInfo: async () => undefined,
          runQueued: makeWalletOps(() => {}).runQueuedTask,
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
    expect(onR1).toHaveBeenCalledWith("terminal");

    const pending = Schema.decodeUnknownSync(LSH.TokenTransfer)(
      createTransferFixture({ kind: "receive", status: "pending" }),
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
    expect(s2.logPaymentEvent).toHaveBeenCalledWith(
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
    expect(onR3).toHaveBeenCalledWith("terminal");
    expect(s3.setStatus).not.toHaveBeenCalled();
  });

  it("useTransferCleanup, useInterruptedReceiveRecovery, useLegacyAcceptedTokenDrain, and payment request confirmation", async () => {
    const p = proof();
    const tokenText = `cashuA${encodeBase64Url(new TextEncoder().encode(JSON.stringify({ token: [{ mint: MINT, proofs: [p] }], unit: "sat" })))}`;
    const payloadText = JSON.stringify({
      id: "pay-1",
      mint: MINT,
      unit: "sat",
      proofs: [p],
    });
    const pendingSend = Schema.decodeUnknownSync(LSH.TokenTransfer)({
      id: "send-op",
      kind: "send",
      status: "pending",
      tokenText,
      amount: 21,
      mint: MINT,
      unit: "sat",
      error: null,
      createdAt: 1,
    });
    for (const [content, status, shouldForget] of [
      [tokenText, "sent", true],
      [payloadText, "sent", true],
      [payloadText, "pending", false],
    ] as const) {
      const forget = vi.fn(async () => Result.succeed(undefined));
      const lifecycle: Cmd.CashuTransferLifecycle = {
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
      const H = () => {
        useTransferCleanup({
          chatMessages: [],
          contacts: [],
          currentNpub: null,
          lifecycle,
          nostrMessagesLocal: [msg("out", content, status)],
          nostrMessagesRecent: [],
          walletTransfers: [pendingSend],
        });
        return null;
      };
      const { unmount } = await renderIntoDocument(<H />);
      if (shouldForget) expect(forget).toHaveBeenCalledWith("send-op");
      else expect(forget).not.toHaveBeenCalled();
      await unmount();
    }

    const mkTr = (
      id: string,
      kind: "send" | "receive",
      status: LSH.TokenTransfer["status"],
      error: string | null = null,
    ) =>
      Schema.decodeUnknownSync(LSH.TokenTransfer)(
        createTransferFixture({
          id,
          kind,
          status,
          error,
          tokenText: LSH.encodeToken(
            Schema.decodeUnknownSync(LSH.DecodedToken)({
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
    const RecProbe = ({ ready }: { ready: boolean }) => {
      useInterruptedReceiveRecovery({
        cashuTransfers: transfers,
        messages: [msg("in", `thanks ${fromChat.tokenText}`)],
        ready,
        saveCashuFromText: saveFn,
      });
      return null;
    };
    const recView = await renderIntoDocument(<RecProbe ready={false} />);
    expect(saveFn).not.toHaveBeenCalled();
    await recView.rerender(<RecProbe ready />);
    await recView.rerender(<RecProbe ready />);
    eq(saveFn.mock.calls, [
      [interrupted.tokenText, { automatic: true }],
      [unreachable.tokenText, { automatic: true }],
    ]);

    const LEGACY_KEY = "linky.lastAcceptedCashuToken.v1";
    legacyReceive.mockReset().mockResolvedValue(
      Result.succeed(
        Schema.decodeUnknownSync(LSH.ReceiveReceipt)({
          amount: 21,
          mint: MINT,
          operationId: "op-1",
          tokenText: "cashuBremembered",
          unit: "sat",
        }),
      ),
    );
    const Drain = () => {
      useLegacyAcceptedTokenDrain();
      return null;
    };
    const dev = memoryKvPorts({ [LEGACY_KEY]: "cashuBremembered" });
    await render(<Drain />, makeTestAppRegistry({ ports: dev.ports }));
    await settle();
    expect(legacyReceive).toHaveBeenCalledExactlyOnceWith("cashuBremembered");
    eq(dev.items.has(LEGACY_KEY), false);
    await render(<Drain />, makeTestAppRegistry({ ports: dev.ports }));
    await settle();
    expect(legacyReceive).toHaveBeenCalledOnce();

    const direct = (amount: number, fee = 0): PaymentRequestQuote => ({
      _tag: "Direct",
      amount,
      fee,
      mint: MINT,
      methodFee: 0,
    });
    const overLn = (addsMint: boolean): PaymentRequestQuote => ({
      _tag: "Lightning",
      amount: 100,
      fee: 5,
      sourceMint: LSH.MintUrl.make("https://source.example"),
      targetMint: "https://target.example",
      addsMint,
      moveAmount: 101,
    });
    const needs = (
      o: Partial<Parameters<typeof needsPaymentRequestConfirmation>[0]>,
    ) =>
      needsPaymentRequestConfirmation({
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
