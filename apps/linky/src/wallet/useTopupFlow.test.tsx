import {
  Amount,
  Bolt11Invoice,
  MintUnreachable,
  MintUrl,
  QuoteId,
  OperationId,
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
import { mainMintUrlFromEnv } from "@linky-fit/linky-core/platform/appConfig";

/** The flow leaving the invoice through `navigateTo`, on the default mint and the browser's `online` event. */
const useTopupFlow = (
  params: Omit<
    UseTopupFlowParams,
    "leaveInvoice" | "mainMintUrl" | "subscribeReconnect"
  >,
) =>
  useCoreTopupFlow({
    ...params,
    leaveInvoice: () => navigateToMock({ route: "wallet" }),
    mainMintUrl: mainMintUrlFromEnv(undefined),
    subscribeReconnect: (listener) => {
      window.addEventListener("online", listener);
      return () => window.removeEventListener("online", listener);
    },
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

const setup = async ({
  adoptingQuotes,
  resumePendingCashuTopups,
  routeKind = "topupInvoice",
  startCashuTopup,
  topupRecipientNprofile = null,
}: SetupOptions) => {
  const flowRef: { current: Flow | null } = { current: null };
  const setRouteKindRef: {
    current: (kind: string) => void;
  } = { current: () => {} };
  const receivePaymentRef: {
    current: (requestId: PaymentRequestId, sat: number) => void;
  } = { current: () => {} };
  const logPaymentEvent = vi.fn();
  const showPaidOverlay = vi.fn();

  const Harness = () => {
    const [currentRouteKind, setCurrentRouteKind] = React.useState(routeKind);
    const [receivedSatByRequestId, setReceivedSatByRequestId] =
      React.useState<ReceivedSatByRequestId>(new Map());
    const flow = useTopupFlow({
      defaultMintUrl: MINT_URL,
      formatDisplayedAmountParts: (amountSat) => ({
        approxPrefix: "",
        amountText: String(amountSat),
        unitLabel: "sat",
      }),
      logPaymentEvent,
      receivedSatByRequestId,
      requestMintUrls: [OTHER_MINT_URL, MINT_URL],
      resumePendingCashuTopups: resumePendingCashuTopups ?? null,
      routeKind: currentRouteKind,
      showPaidOverlay,
      startCashuTopup: startCashuTopup ?? null,
      t: (key) => key,
      topupRecipientNprofile,
    });
    const invoice = useTopupInvoice();
    React.useEffect(() => {
      flowRef.current = { ...flow, ...invoice };
      setRouteKindRef.current = setCurrentRouteKind;
      receivePaymentRef.current = (requestId, sat) =>
        setReceivedSatByRequestId(
          (received) =>
            new Map([
              ...received,
              [requestId, (received.get(requestId) ?? 0) + sat],
            ]),
        );
    }, [flow, invoice]);
    return null;
  };

  const { unmount } = await renderIntoDocument(
    <RegistryContext.Provider
      value={AtomRegistry.make({
        initialValues:
          adoptingQuotes === undefined
            ? []
            : [
                [
                  npubCashAdoptingQuotesAtom,
                  AsyncResult.success(adoptingQuotes),
                ],
              ],
      })}
    >
      <Harness />
    </RegistryContext.Provider>,
  );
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
    setRouteKind: async (kind: string) => {
      await act(async () => {
        setRouteKindRef.current(kind);
      });
    },
    showPaidOverlay,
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
  it("starts a topup on the invoice route and finalizes on completion", async () => {
    const quote = topupQuote();
    const deferred = deferredHandle(quote);
    const start = vi.fn<StartCashuTopup>(async () =>
      Result.succeed(deferred.handle),
    );
    const harness = await setup({ startCashuTopup: start });

    await act(async () => {
      harness.flow().setTopupAmount("21");
    });

    expect(start).toHaveBeenCalledWith({ amountSat: 21, mint: MINT_URL });
    await waitFor(() => {
      expect(harness.flow().topupInvoice).toBe(INVOICE);
      expect(harness.flow().topupMintUrl).toBe(MINT_URL);
      expect(harness.flow().topupInvoiceQrPayload).toBe(INVOICE);
    });

    await deferred.settle(Result.succeed(topupReceipt(quote)));

    expect(harness.logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 21,
        direction: "in",
        method: "lightning_invoice",
        paymentType: "topup",
        mint: MINT_URL,
        status: "ok",
      }),
    );
    expect(harness.showPaidOverlay).toHaveBeenCalledWith(
      "topupOverlay",
      expect.objectContaining({ direction: "in" }),
    );
    expect(harness.flow().topupInvoice).toBeNull();
    expect(harness.flow().topupAmount).toBe("");
    // The finalized quote never restarts even though the route is unchanged.
    expect(start).toHaveBeenCalledTimes(1);
    await harness.unmount();
  });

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

  it("asks the mint for the note as invoice description and records it", async () => {
    const quote = topupQuote();
    const deferred = deferredHandle(quote);
    const start = vi.fn<StartCashuTopup>(async () =>
      Result.succeed(deferred.handle),
    );
    const harness = await setup({ startCashuTopup: start });

    await act(async () => {
      harness.flow().setTopupNote(" rent ");
      harness.flow().setTopupAmount("21");
    });

    await waitFor(() => {
      expect(start).toHaveBeenCalledWith({
        amountSat: 21,
        description: "rent",
        mint: MINT_URL,
      });
    });

    await deferred.settle(Result.succeed(topupReceipt(quote)));

    expect(harness.logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ note: "rent", status: "ok" }),
    );
    expect(harness.flow().topupNote).toBe("");
    await harness.unmount();
  });

  it("does not start twice for one amount and mint", async () => {
    const deferred = deferredHandle(topupQuote());
    const start = vi.fn<StartCashuTopup>(async () =>
      Result.succeed(deferred.handle),
    );
    const harness = await setup({ startCashuTopup: start });

    await act(async () => {
      harness.flow().setTopupAmount("21");
    });
    await waitFor(() => {
      expect(harness.flow().topupInvoice).toBe(INVOICE);
    });
    await harness.setRouteKind("topup");
    await harness.setRouteKind("topupInvoice");

    expect(start).toHaveBeenCalledTimes(1);
    expect(harness.flow().topupInvoice).toBe(INVOICE);
    await harness.unmount();
  });

  it("shows the typed error when the quote cannot be created", async () => {
    const start = vi.fn<StartCashuTopup>(async () =>
      Result.fail(
        new MintUnreachable({ mint: MintUrl.make(MINT_URL), detail: "down" }),
      ),
    );
    const harness = await setup({ startCashuTopup: start });

    await act(async () => {
      harness.flow().setTopupAmount("21");
    });

    await waitFor(() => {
      expect(harness.flow().topupInvoice).toBeNull();
      expect(harness.flow().topupInvoiceError).toBe(
        "topupInvoiceFailed: Mint unreachable: down",
      );
    });
    await harness.unmount();
  });

  it("resumes pending topups at launch and finalizes them in the background", async () => {
    const quote = topupQuote("quote-resumed");
    const deferred = deferredHandle(quote);
    const resume = vi.fn<ResumePendingCashuTopups>(async () => [
      deferred.handle,
    ]);
    const harness = await setup({
      resumePendingCashuTopups: resume,
      routeKind: "wallet",
    });

    expect(resume).toHaveBeenCalledTimes(1);

    await deferred.settle(Result.succeed(topupReceipt(quote)));

    expect(harness.showPaidOverlay).toHaveBeenCalledWith(
      "topupOverlay",
      expect.objectContaining({ direction: "in" }),
    );
    expect(harness.logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 21, direction: "in", status: "ok" }),
    );
    expect(harness.flow().topupInvoice).toBeNull();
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
});

describe("useTopupFlow paid navigation timer", () => {
  const settleTopupOnInvoiceRoute = async () => {
    vi.useFakeTimers();
    const quote = topupQuote();
    const deferred = deferredHandle(quote);
    const harness = await setup({
      startCashuTopup: vi.fn<StartCashuTopup>(async () =>
        Result.succeed(deferred.handle),
      ),
    });
    await act(async () => {
      harness.flow().setTopupAmount("21");
    });
    await deferred.settle(Result.succeed(topupReceipt(quote)));
    return harness;
  };

  it("navigates to the wallet when the user stays on the invoice page", async () => {
    const harness = await settleTopupOnInvoiceRoute();

    await act(async () => {
      vi.advanceTimersByTime(1400);
    });

    expect(navigateToMock).toHaveBeenCalledWith({ route: "wallet" });
    await harness.unmount();
  });

  it("does not stomp a navigation made during the celebration delay", async () => {
    const harness = await settleTopupOnInvoiceRoute();

    await harness.setRouteKind("contacts");
    await act(async () => {
      vi.advanceTimersByTime(1400);
    });

    expect(navigateToMock).not.toHaveBeenCalled();
    await harness.unmount();
  });
});
