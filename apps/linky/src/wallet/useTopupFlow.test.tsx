import {
  Amount,
  Bolt11Invoice,
  MintRejected,
  MintUnreachable,
  MintUrl,
  CurrencyUnit,
  QuoteAlreadyIssued,
  QuoteId,
  OperationId,
  StoredOperation,
  UnixSeconds,
  TokenText,
  TopupQuote,
  TopupReceipt,
} from "@linky-fit/linkshu";
import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { Result } from "effect";
import { AsyncResult } from "effect/reactivity";
import { nip19 } from "nostr-tools";
import React, { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type {
  CashuTopupHandle,
  ResumePendingCashuTopups,
  StartCashuTopup,
} from "@linky-fit/linky-core/state/linkshu/commands";

const { navigateToMock } = vi.hoisted(() => ({ navigateToMock: vi.fn() }));

import { parseCashuPaymentRequestMessage } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import {
  makeNpubCashAdoptingQuotes,
  npubCashAdoptingQuotesAtom,
  type NpubCashAdoptingQuotes,
} from "@linky-fit/linky-core/state/wallet/npubCash";
import { localStorageKv } from "../platform/browserStorage.web";
import type { ReceivedSatByRequestId } from "@linky-fit/linky-core/lib/paymentRequestStatus";
import {
  useTopupFlow as useCoreTopupFlow,
  useTopupInvoice,
  type UseTopupFlowParams,
} from "@linky-fit/linky-core/react/wallet/useTopupFlow";
import { NO_RECONNECT } from "../../test/networkReady";

/** The flow leaving the invoice through `navigateTo`, on the configured main mint, resuming at launch only, as WalletSync wires it. */
const useTopupFlow = (
  params: Omit<UseTopupFlowParams, "leaveInvoice" | "subscribeReconnect">,
) =>
  useCoreTopupFlow({
    ...params,
    leaveInvoice: () => navigateToMock({ route: "wallet" }),
    subscribeReconnect: NO_RECONNECT,
  });

const MINT_URL = "https://mint.example";
const OTHER_MINT_URL = "https://other-mint.example";
const INVOICE = "lnbc2100n1pfakeinvoice";
// parseCashuPaymentRequestMessage checks the pubkey is on-curve, so this is
// getPublicKey of the all-ones secret key.
const RECIPIENT_NPROFILE = nip19.nprofileEncode({
  pubkey: "1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f",
  relays: ["wss://relay.example"],
});

const topupQuote = (quoteId = "quote-1"): TopupQuote =>
  new TopupQuote({
    quoteId: QuoteId.make(quoteId),
    mint: MintUrl.make(MINT_URL),
    amount: Amount.make(21),
    invoice: Bolt11Invoice.make(INVOICE),
    expiresAt: null,
    locked: false,
  });

const topupReceipt = (quote: TopupQuote): TopupReceipt =>
  new TopupReceipt({
    operationId: OperationId.make("op-1"),
    tokenText: TokenText.make("cashuBfaketoken"),
    mint: quote.mint,
    amount: quote.amount,
    quoteId: quote.quoteId,
  });

interface Deferred {
  handle: CashuTopupHandle;
  settle: (result: Awaited<CashuTopupHandle["completion"]>) => Promise<void>;
}

const deferredHandle = (quote: TopupQuote): Deferred => {
  let resolve: (result: Awaited<CashuTopupHandle["completion"]>) => void;
  const completion = new Promise<Awaited<CashuTopupHandle["completion"]>>(
    (res) => {
      resolve = res;
    },
  );
  return {
    handle: { quote, completion },
    settle: async (result) => {
      await act(async () => {
        resolve(result);
        await completion;
      });
    },
  };
};

type Flow = ReturnType<typeof useTopupFlow> &
  ReturnType<typeof useTopupInvoice>;

interface SetupOptions {
  adoptingQuotes?: NpubCashAdoptingQuotes;
  resumePendingCashuTopups?: ResumePendingCashuTopups;
  routeKind?: string;
  startCashuTopup?: StartCashuTopup;
  topupRecipientNprofile?: string | null;
}

const pendingTopup = (
  quoteId: string,
  counter: number | null = null,
): StoredOperation =>
  new StoredOperation({
    id: OperationId.make(`op-${quoteId}`),
    kind: "topup",
    status: "pending",
    mint: MintUrl.make(MINT_URL),
    unit: CurrencyUnit.make("sat"),
    keysetId: null,
    amount: Amount.make(21),
    feeReserve: null,
    inputsTotal: null,
    quoteId: QuoteId.make(quoteId),
    invoice: Bolt11Invoice.make(INVOICE),
    sourceMint: null,
    counter,
    locked: false,
    expiresAt: null,
    createdAt: UnixSeconds.make(1),
    tokenText: null,
    error: null,
  });

const setup = async ({
  adoptingQuotes,
  resumePendingCashuTopups,
  routeKind = "topupInvoice",
  startCashuTopup,
  topupRecipientNprofile = null,
}: SetupOptions) => {
  const flowRef: { current: Flow | null } = { current: null };
  const receivePaymentRef: {
    current: (requestId: PaymentRequestId, sat: number) => void;
  } = { current: () => {} };
  const syncOperationsRef: {
    current: (operations: ReadonlyArray<StoredOperation>) => void;
  } = { current: () => {} };
  const logPaymentEvent = vi.fn();
  const showPaidOverlay = vi.fn();

  const Harness = ({ ready }: { ready: boolean }) => {
    const [receivedSatByRequestId, setReceivedSatByRequestId] =
      React.useState<ReceivedSatByRequestId>(new Map());
    const [operations, setOperations] = React.useState<
      ReadonlyArray<StoredOperation>
    >([]);
    const flow = useTopupFlow({
      defaultMintUrl: MINT_URL,
      formatDisplayedAmountParts: (amountSat) => ({
        approxPrefix: "",
        amountText: String(amountSat),
        unitLabel: "sat",
      }),
      logPaymentEvent,
      operations,
      receivedSatByRequestId,
      requestMintUrls: [OTHER_MINT_URL, MINT_URL],
      resumePendingCashuTopups:
        (ready ? resumePendingCashuTopups : null) ?? null,
      routeKind,
      showPaidOverlay,
      startCashuTopup: startCashuTopup ?? null,
      t: (key) => key,
      topupRecipientNprofile,
    });
    const invoice = useTopupInvoice();
    React.useEffect(() => {
      flowRef.current = { ...flow, ...invoice };
      syncOperationsRef.current = setOperations;
      receivePaymentRef.current = (requestId, sat) =>
        setReceivedSatByRequestId(
          (received) =>
            new Map([
              ...received,
              [
                requestId,
                new Map([
                  [
                    MINT_URL,
                    (received.get(requestId)?.get(MINT_URL) ?? 0) + sat,
                  ],
                ]),
              ],
            ]),
        );
    }, [flow, invoice]);
    return null;
  };

  const registry = AtomRegistry.make({
    initialValues:
      adoptingQuotes === undefined
        ? []
        : [[npubCashAdoptingQuotesAtom, AsyncResult.success(adoptingQuotes)]],
  });
  const tree = (ready: boolean) => (
    <RegistryContext.Provider value={registry}>
      <Harness ready={ready} />
    </RegistryContext.Provider>
  );
  const { rerender, unmount } = await renderIntoDocument(tree(true));
  const flow = () => {
    if (flowRef.current === null) throw new Error("flow hook did not mount");
    return flowRef.current;
  };
  return {
    flow,
    logPaymentEvent,
    receivePayment: async (requestId: PaymentRequestId, sat: number) => {
      await act(async () => {
        receivePaymentRef.current(requestId, sat);
      });
    },
    /** As WalletSync hands the resume command out: only online and in the foreground. */
    setReady: (ready: boolean) => rerender(tree(ready)),
    showPaidOverlay,
    syncOperations: (operations: ReadonlyArray<StoredOperation>) =>
      act(async () => syncOperationsRef.current(operations)),
    unmount,
  };
};

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

// State settles over chained promises (start -> render -> QR render), so
// poll the assertion instead of racing it with a fixed number of flushes.
const waitFor = async (assertion: () => void): Promise<void> => {
  const deadline = Date.now() + 2000;
  for (;;) {
    try {
      assertion();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await act(async () => {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 10);
        });
      });
    }
  }
};

describe("useTopupFlow", () => {
  const startWithCashuRequest = async (quote: TopupQuote) => {
    const harness = await setup({
      startCashuTopup: vi.fn<StartCashuTopup>(async () =>
        Result.succeed(deferredHandle(quote).handle),
      ),
      topupRecipientNprofile: RECIPIENT_NPROFILE,
    });
    await act(async () => {
      harness.flow().setTopupAmount("21");
    });
    await waitFor(() => {
      expect(harness.flow().topupInvoiceCashuRequest).not.toBeNull();
    });
    const request = parseCashuPaymentRequestMessage(
      harness.flow().topupInvoiceCashuRequest ?? "",
    );
    if (request?.requestId == null) throw new Error("no request id in the QR");
    return { harness, request, requestId: request.requestId };
  };

  it("puts a request id, never the quote id, and the user's mints into the QR", async () => {
    // An unlocked quote is mintable by its id alone (NUT-04), so the QR and
    // copied payload must not carry it.
    const quote = topupQuote();
    const { harness, request, requestId } = await startWithCashuRequest(quote);

    expect(requestId).not.toBe(quote.quoteId);
    expect(request.mintUrls).toEqual([MINT_URL, OTHER_MINT_URL]);
    expect(harness.flow().topupInvoiceCashuRequest).not.toContain(
      quote.quoteId,
    );
    expect(harness.flow().topupInvoiceQrPayload).not.toContain(quote.quoteId);
    await harness.unmount();
  });

  it("closes the topup once payments naming its request id brought in its amount", async () => {
    const quote = topupQuote();
    const { harness, requestId } = await startWithCashuRequest(quote);
    vi.useFakeTimers();

    await harness.receivePayment(PaymentRequestId.make("someone-else"), 21);
    expect(harness.flow().topupInvoice).toBe(INVOICE);

    await harness.receivePayment(requestId, 20);
    expect(harness.flow().topupInvoice).toBe(INVOICE);

    await harness.receivePayment(requestId, 1);
    expect(harness.flow().topupInvoice).toBeNull();
    expect(harness.flow().topupAmount).toBe("");
    // The receive already logged and celebrated the payment.
    expect(harness.logPaymentEvent).not.toHaveBeenCalled();
    expect(harness.showPaidOverlay).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(1400);
    });
    expect(navigateToMock).toHaveBeenCalledWith({ route: "wallet" });
    await harness.unmount();
  });

  it("shows the cashu request before the quote and keeps its id once the invoice arrives", async () => {
    let answer: (
      result: Awaited<ReturnType<StartCashuTopup>>,
    ) => void = () => {};
    const harness = await setup({
      startCashuTopup: vi.fn<StartCashuTopup>(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      ),
      topupRecipientNprofile: RECIPIENT_NPROFILE,
    });
    await act(async () => {
      harness.flow().setTopupAmount("21");
    });
    await waitFor(() => {
      expect(harness.flow().topupInvoiceCashuRequest).not.toBeNull();
    });
    const early = harness.flow().topupInvoiceCashuRequest;
    expect(harness.flow().topupInvoice).toBeNull();
    expect(harness.flow().cashuOnly).toBe(false);

    await act(async () => {
      answer(Result.succeed(deferredHandle(topupQuote()).handle));
    });
    await waitFor(() => {
      expect(harness.flow().topupInvoice).toBe(INVOICE);
    });
    expect(harness.flow().topupInvoiceCashuRequest).toBe(early);
    expect(harness.flow().topupInvoiceQrPayload).toContain(early);
    await harness.unmount();
  });

  it("leaves a resumed quote the npub.cash sweep began adopting to the sweep's receipt", async () => {
    const quote = topupQuote("quote-adopting");
    const adoptingQuotes = makeNpubCashAdoptingQuotes(
      localStorageKv,
      (prefix) => `${prefix}.owner`,
    );
    adoptingQuotes.start({
      quoteId: quote.quoteId,
      mint: quote.mint,
      amountSat: 21,
      invoice: quote.invoice,
      paidAt: 1_700_000_000,
      expiresAt: null,
      locked: false,
    });
    const deferred = deferredHandle(quote);
    const harness = await setup({
      adoptingQuotes,
      resumePendingCashuTopups: async () => [deferred.handle],
      routeKind: "wallet",
    });

    await deferred.settle(Result.succeed(topupReceipt(quote)));

    expect(harness.logPaymentEvent).not.toHaveBeenCalled();
    expect(harness.showPaidOverlay).not.toHaveBeenCalled();
    await harness.unmount();
    localStorage.clear();
  });

  describe("when a pending topup syncs in from another device", () => {
    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });

    const openDevice = async (
      resumePendingCashuTopups: ResumePendingCashuTopups,
    ) => {
      vi.useFakeTimers();
      return setup({ resumePendingCashuTopups, routeKind: "wallet" });
    };

    it("resumes it once and celebrates its payment", async () => {
      const quote = topupQuote("quote-synced");
      const synced = deferredHandle(quote);
      const resume = vi
        .fn<ResumePendingCashuTopups>(async () => [])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([synced.handle]);
      const harness = await openDevice(resume);
      expect(resume).toHaveBeenCalledTimes(1);

      await harness.syncOperations([pendingTopup("quote-synced")]);
      await advance(5_000);
      expect(resume).toHaveBeenCalledTimes(2);

      // Later writes to the same operation, and its end, ask for nothing.
      await harness.syncOperations([pendingTopup("quote-synced")]);
      await advance(60_000);
      await synced.settle(Result.succeed(topupReceipt(quote)));
      await harness.syncOperations([]);
      await advance(60_000);
      expect(resume).toHaveBeenCalledTimes(2);
      expect(harness.showPaidOverlay).toHaveBeenCalledTimes(1);
      await harness.unmount();
    });

    it("resumes it again when its output slot syncs in later", async () => {
      const resume = vi.fn<ResumePendingCashuTopups>(async () => []);
      const harness = await openDevice(resume);
      await harness.syncOperations([pendingTopup("quote-synced")]);
      await advance(5_000);
      expect(resume).toHaveBeenCalledTimes(2);

      await harness.syncOperations([pendingTopup("quote-synced", 101)]);
      await advance(5_000);
      expect(resume).toHaveBeenCalledTimes(3);
      await harness.unmount();
    });

    it("resumes it on time while other topups keep coming and going", async () => {
      const resume = vi.fn<ResumePendingCashuTopups>(async () => []);
      const harness = await openDevice(resume);

      await harness.syncOperations([pendingTopup("quote-synced")]);
      await advance(3_000);
      await harness.syncOperations([
        pendingTopup("quote-synced"),
        pendingTopup("quote-other"),
      ]);
      await advance(2_000);

      expect(resume).toHaveBeenCalledTimes(2);
      await harness.unmount();
    });

    it("leaves a topup its own device finishes at once alone", async () => {
      const resume = vi.fn<ResumePendingCashuTopups>(async () => []);
      const harness = await openDevice(resume);

      await harness.syncOperations([pendingTopup("quote-adopted")]);
      await advance(4_999);
      await harness.syncOperations([]);
      await advance(60_000);

      expect(resume).toHaveBeenCalledTimes(1);
      await harness.unmount();
    });
  });

  describe("after a watcher ends without minting", () => {
    const mint = MintUrl.make(MINT_URL);

    const showInvoice = async (
      quote: TopupQuote,
      resumePendingCashuTopups: ResumePendingCashuTopups = async () => [],
    ) => {
      const started = deferredHandle(quote);
      const startCashuTopup = vi.fn<StartCashuTopup>(async () =>
        Result.succeed(started.handle),
      );
      const harness = await setup({
        resumePendingCashuTopups,
        startCashuTopup,
      });
      await act(async () => {
        harness.flow().setTopupAmount("21");
      });
      await waitFor(() => {
        expect(harness.flow().topupInvoice).toBe(INVOICE);
      });
      return { harness, startCashuTopup, started };
    };

    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });

    it("resumes watching after growing pauses and completes the invoice once paid", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const quote = topupQuote();
      const down = Result.fail(new MintUnreachable({ mint, detail: null }));
      const resumed = [deferredHandle(quote), deferredHandle(quote)] as const;
      const resume = vi
        .fn<ResumePendingCashuTopups>()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([resumed[0].handle])
        .mockResolvedValueOnce([resumed[1].handle]);
      const { harness, startCashuTopup, started } = await showInvoice(
        quote,
        resume,
      );
      vi.useFakeTimers();

      await started.settle(down);
      await advance(29_999);
      expect(resume).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(resume).toHaveBeenCalledTimes(2);

      await resumed[0].settle(down);
      await advance(59_999);
      expect(resume).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(resume).toHaveBeenCalledTimes(3);
      expect(harness.flow().topupInvoice).toBe(INVOICE);

      await resumed[1].settle(Result.succeed(topupReceipt(quote)));
      expect(harness.showPaidOverlay).toHaveBeenCalledTimes(1);
      expect(harness.flow().topupInvoice).toBeNull();
      expect(startCashuTopup).toHaveBeenCalledTimes(1);
      await harness.unmount();
    });

    it("resumes at once on return to the foreground after giving up", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const resume = vi.fn<ResumePendingCashuTopups>(async () => []);
      const { harness, started } = await showInvoice(topupQuote(), resume);
      vi.useFakeTimers();
      await started.settle(
        Result.fail(new MintUnreachable({ mint, detail: null })),
      );

      await harness.setReady(false);
      await advance(60_000);
      expect(resume).toHaveBeenCalledTimes(1);
      await harness.setReady(true);
      expect(resume).toHaveBeenCalledTimes(2);
      await harness.unmount();
    });

    it("shortens a long pause once a mint creates a new invoice", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const quote = topupQuote();
      const down = Result.fail(new MintUnreachable({ mint, detail: null }));
      const resumed = deferredHandle(quote);
      const resume = vi
        .fn<ResumePendingCashuTopups>(async () => [])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([resumed.handle]);
      const { harness, startCashuTopup, started } = await showInvoice(
        quote,
        resume,
      );
      vi.useFakeTimers();
      await started.settle(down);
      await advance(30_000);
      // The next pause is a minute.
      await resumed.settle(down);

      startCashuTopup.mockResolvedValueOnce(
        Result.succeed(deferredHandle(topupQuote("quote-2")).handle),
      );
      await act(async () => {
        harness.flow().setTopupAmount("22");
      });
      await advance(30_000);
      expect(resume).toHaveBeenCalledTimes(3);
      await harness.unmount();
    });

    it("keeps the invoice when the mint rejects a status check", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const { harness, startCashuTopup, started } =
        await showInvoice(topupQuote());

      await started.settle(
        Result.fail(
          new MintRejected({ mint, code: null, detail: "429 Too Many" }),
        ),
      );

      expect(harness.flow().topupInvoice).toBe(INVOICE);
      expect(startCashuTopup).toHaveBeenCalledTimes(1);
      await harness.unmount();
    });

    it("closes an invoice another device already minted instead of replacing it", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const quote = topupQuote();
      const { harness, startCashuTopup, started } = await showInvoice(quote);

      await started.settle(
        Result.fail(new QuoteAlreadyIssued({ mint, quoteId: quote.quoteId })),
      );

      expect(harness.flow().topupInvoice).toBeNull();
      expect(harness.flow().topupAmount).toBe("");
      expect(startCashuTopup).toHaveBeenCalledTimes(1);
      expect(harness.logPaymentEvent).not.toHaveBeenCalled();
      await harness.unmount();
    });
  });

  it("asks for a failed invoice again on Retry, under the same cashu request", async () => {
    const startCashuTopup = vi
      .fn<StartCashuTopup>()
      .mockResolvedValueOnce(
        Result.fail(
          new MintUnreachable({ mint: MintUrl.make(MINT_URL), detail: null }),
        ),
      )
      .mockResolvedValueOnce(
        Result.succeed(deferredHandle(topupQuote()).handle),
      );
    const harness = await setup({
      startCashuTopup,
      topupRecipientNprofile: RECIPIENT_NPROFILE,
    });
    await act(async () => {
      harness.flow().setTopupAmount("21");
    });
    await waitFor(() => {
      expect(harness.flow().topupInvoiceError).not.toBeNull();
    });
    const request = harness.flow().topupInvoiceCashuRequest;
    expect(startCashuTopup).toHaveBeenCalledTimes(1);

    await act(async () => {
      harness.flow().retryInvoice();
    });
    await waitFor(() => {
      expect(harness.flow().topupInvoice).toBe(INVOICE);
    });
    expect(harness.flow().topupInvoiceError).toBeNull();
    expect(harness.flow().topupInvoiceCashuRequest).toBe(request);
    expect(startCashuTopup).toHaveBeenCalledTimes(2);
    await harness.unmount();
  });
});
