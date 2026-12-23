import { getLightningInvoicePreview, MintUrl } from "@linky-fit/linkshu";
import { LocalizedError } from "@linky-fit/linky-core/utils/localizedError";
import { createId } from "@linky-fit/linksync";
import type { ContactWithChatState } from "@linky-fit/linky-core/lib/contactChatState";
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import type * as PaymentUi from "@linky-fit/linky-core/react/wallet/paymentUi";
import { useCashuPaymentRequests } from "@linky-fit/linky-core/react/wallet/useCashuPaymentRequests";
import { useContactPayments } from "@linky-fit/linky-core/react/wallet/useContactPayments";
import { useLightningPayments } from "@linky-fit/linky-core/react/wallet/useLightningPayments";
import { useMoveMintFunds } from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import {
  paymentRequestInFlightAtom,
  pendingLightningInvoiceAtom,
} from "@linky-fit/linky-core/state/shell/confirmations";
import { statusAtom } from "@linky-fit/linky-core/state/shell/status";
import type * as MoveFunds from "@linky-fit/linky-core/state/wallet/moveFunds";
import { walletOpsAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import type {
  PayInvoiceOutcome,
  PaymentsCommands,
} from "@linky-fit/linky-core/state/wallet/payments";
import { lnInvoicePayTargetAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  invoiceTimestamp,
  makeLightningInvoice,
} from "@linky-fit/linky-core/testing/lightningInvoice";
import { walletBalancesOf } from "@linky-fit/linky-core/testing/walletFakes";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { Option } from "effect";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, byTestId, press, typeInto } from "../../test/dom";
import { render, settle } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";
import { LnInvoicePayScreen } from "./LnInvoicePayScreen";
import { WalletOverlays } from "./WalletOverlays";

const payments = vi.hoisted(() => ({
  fundsFor: vi.fn<PaymentsCommands["fundsFor"]>(),
  payContact: vi.fn<PaymentsCommands["payContact"]>(),
  payLightningAddress: vi.fn<PaymentsCommands["payLightningAddress"]>(),
  payLightningInvoice: vi.fn<PaymentsCommands["payLightningInvoice"]>(),
  payPaymentRequest: vi.fn<PaymentsCommands["payPaymentRequest"]>(),
  quoteLightningInvoice: vi.fn<PaymentsCommands["quoteLightningInvoice"]>(),
  quotePaymentRequest: vi.fn<PaymentsCommands["quotePaymentRequest"]>(),
}));
vi.mock(
  "@linky-fit/linky-core/react/wallet/paymentUi",
  async (importOriginal) => ({
    ...(await importOriginal<typeof PaymentUi>()),
    usePaymentsCommands: () => payments,
  }),
);
vi.mock(
  "@linky-fit/linky-core/state/wallet/moveFunds",
  async (importOriginal) => {
    const { Atom, AsyncResult } = await import("effect/reactivity");
    const busy = async () => ({ _tag: "Busy" });
    return {
      ...(await importOriginal<typeof MoveFunds>()),
      moveFundsCommandsAtom: Atom.make(
        AsyncResult.success({
          meltToDefaultMint: busy,
          moveConfirmedMintFunds: busy,
          moveMintFunds: busy,
        }),
      ),
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/react/wallet/useWalletInventory",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@linky-fit/linky-core/react/wallet/useWalletInventory")
      >();
    return {
      ...original,
      useWalletInventory: () => ({
        ...original.useWalletInventory(),
        balances: walletBalancesOf({ "https://mint.example": 5_000 }),
        loaded: true,
      }),
    };
  },
);

vi.mock("@linky-fit/linky-core/react/wallet/useRequestMintUrls", () => ({
  useRequestMintUrls: () => [],
}));
vi.mock("@linky-fit/linky-core/react/wallet/useMintInfo", () => ({
  useMintInfoByUrl: () => new Map(),
  useTouchMintInfo: () => vi.fn(),
}));

const BUSY = "Your wallet is finishing something else. Try again in a moment.";
const MINT = MintUrl.make("https://mint.example");
const invoice = makeLightningInvoice();
const contact: ContactWithChatState = {
  id: createId<"Contact">(),
  ownerId: createId(),
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  archivedAtSec: null,
  chatLastSeenAtSec: null,
  chatPeerSeenAtSec: null,
  chatPeerSeenSinceSec: null,
  groupName: null,
  groupNamesJson: null,
  hiddenListingIdsJson: null,
  lnAddress: null,
  lnAddressSetByUser: null,
  name: "Alice",
  nameSetByUser: null,
  npub: null,
};
const offerMessage: LocalNostrMessage = {
  id: "offer",
  contactId: contact.id,
  content: "",
  createdAtSec: invoiceTimestamp,
  direction: "in",
  pubkey: "",
  rumorId: null,
  wrapId: "wrap",
};
const request: CashuPaymentRequestMessageInfo = {
  amount: 10,
  description: null,
  encodedRequest: "creqA",
  mintUrls: [],
  mintsAdvisory: false,
  outsideMintFee: 0,
  preferredTransport: "post",
  lockTo: null,
  requestId: null,
  transportNprofile: null,
  transportPostUrl: "https://shop.example/pay",
  transportPubkeyHex: null,
  transportRelays: [],
  unit: "sat",
};
const move = {
  sourceMint: MINT,
  targetMint: "https://other.example",
  amountSat: 5,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(invoiceTimestamp * 1000);
  for (const command of Object.values(payments)) command.mockReset();
  payments.quoteLightningInvoice.mockResolvedValue({
    _tag: "Failed",
    error: new LocalizedError("payPricingFailed"),
  });
  payments.quotePaymentRequest.mockResolvedValue({
    _tag: "Direct",
    amount: 10,
    fee: 0,
    mint: MINT,
    methodFee: 0,
  });
});
afterEach(() => vi.useRealTimers());

const setup = async () => {
  const registry = makeTestAppRegistry();
  const statuses: string[] = [];
  const setStatus = (next: React.SetStateAction<string | null>) => {
    if (typeof next === "string") statuses.push(next);
  };
  registry.subscribe(statusAtom, setStatus);
  const showPaymentSending = vi.fn(() => 7);
  const dismissPaymentSending = vi.fn();
  const reportShortfall = vi.fn();
  const shared = {
    dismissPaymentSending,
    formatDisplayedAmountParts: (amountSat: number) => ({
      approxPrefix: "",
      amountText: String(amountSat),
      unitLabel: "sat",
    }),
    rememberFirstPayment: vi.fn(),
    reportShortfall,
    setStatus,
    showPaidOverlay: vi.fn(),
    showPaymentSending,
    t: (key: string) => key,
  };
  const useAll = () => ({
    lightning: useLightningPayments({
      ...shared,
      leaveToWallet: vi.fn(),
      routeKind: "wallet",
    }),
    contacts: useContactPayments({
      ...shared,
      cashuBalance: 5_000,
      contactPayMethod: "cashu",
      contacts: [],
      getBankPaymentOfferForSettlement: () => null,
      isBankPaymentOfferCanceled: () => false,
      offerPeerMove: vi.fn(),
      openChat: vi.fn(),
      openLnAddressPay: vi.fn(),
      payAmount: "10",
      pushToast: vi.fn(),
      respondToBankPaymentOfferWithGroupState: async () => true,
      routeKind: "contactPay",
      selectedContact: contact,
      setLnAddressPay: vi.fn(),
    }),
    requests: useCashuPaymentRequests({
      ...shared,
      autoPayLimit: 100,
      chatMessages: [],
      contacts: [],
      currentNpub: null,
      latestMessages: () => [],
      nostrMessagesLocal: [],
      nostrMessagesRecent: [],
      openChat: vi.fn(),
      saveNpubContact: () => null,
      selectedChatContact: null,
      selectedContact: null,
      walletOpRunning: false,
    }),
    moves: useMoveMintFunds(),
  });
  const hooksRef: { current: ReturnType<typeof useAll> | null } = {
    current: null,
  };
  const latest = () => {
    if (hooksRef.current === null) throw new Error("the hooks did not mount");
    return hooksRef.current;
  };
  registry.set(walletCommandsAtom, {
    read: () => ({
      ...fakeWalletCommands().commands,
      confirmLightningInvoicePayment:
        latest().lightning.confirmLightningInvoicePayment,
      closeCashuPaymentRequestConfirmation:
        latest().requests.closeCashuPaymentRequestConfirmation,
      confirmCashuPaymentRequest: latest().requests.confirmCashuPaymentRequest,
      enterCashuPaymentRequestAmount:
        latest().requests.enterCashuPaymentRequestAmount,
    }),
  });
  function Probe() {
    const all = useAll();
    useEffect(() => {
      hooksRef.current = all;
    });
    return <WalletOverlays />;
  }
  await render(<Probe />, registry);
  return {
    dismissPaymentSending,
    latest,
    registry,
    reportShortfall,
    showPaymentSending,
    statuses,
  };
};

type Hooks = ReturnType<Awaited<ReturnType<typeof setup>>["latest"]>;

const payingCommands = [
  payments.payContact,
  payments.payLightningAddress,
  payments.payLightningInvoice,
  payments.payPaymentRequest,
];

describe("a payment started while a token is being received", () => {
  it.each<[string, (hooks: Hooks) => Promise<void>]>([
    [
      "an invoice",
      async ({ lightning }) => {
        await lightning.payLightningInvoiceWithCashu(invoice);
      },
    ],
    [
      "a lightning address",
      ({ lightning }) => lightning.payLightningAddressWithCashu("a@b.cz", 10),
    ],
    [
      "a payment request",
      ({ requests }) => requests.payCashuPaymentRequest(request),
    ],
    ["a contact", ({ contacts }) => contacts.paySelectedContact()],
    [
      "an offer's settlement",
      ({ contacts }) => contacts.settleBankPaymentOffer(offerMessage),
    ],
  ])("tells the user and never sends %s later", async (_name, pay) => {
    const { latest, registry, showPaymentSending, statuses } = await setup();
    let received = () => {};
    let receive = Promise.resolve();
    await act(async () => {
      receive = registry
        .get(walletOpsAtom)
        .runQueuedTask(
          () => new Promise<void>((resolve) => (received = resolve)),
        );
    });

    await act(() => pay(latest()));
    expect(statuses).toEqual(["walletBusy"]);
    expect(showPaymentSending).not.toHaveBeenCalled();

    await act(async () => {
      received();
      await receive;
    });
    await settle();
    for (const command of payingCommands)
      expect(command).not.toHaveBeenCalled();
    expect(statuses).toEqual(["walletBusy"]);
  });
});

/** Holds the wallet queue as a receive does until `release`. */
const holdWallet = async (
  registry: Awaited<ReturnType<typeof setup>>["registry"],
) => {
  let release = () => {};
  await act(async () => {
    void registry
      .get(walletOpsAtom)
      .runQueuedTask(() => new Promise<void>((resolve) => (release = resolve)));
  });
  return () => act(async () => release());
};

it("refuses another payment request while one is paid, and ignores a second tap on that one", async () => {
  const { latest, registry, statuses } = await setup();
  let fail = () => {};
  payments.payPaymentRequest.mockReturnValue(
    new Promise((resolve) => {
      fail = () => resolve({ _tag: "NetworkError" });
    }),
  );
  const pay = (encodedRequest: string) =>
    latest().requests.payCashuPaymentRequest({ ...request, encodedRequest });
  let first = Promise.resolve();
  await act(async () => {
    first = pay("creqA");
  });
  await act(() => pay("creqA"));
  expect(statuses).toEqual([]);
  expect(registry.get(paymentRequestInFlightAtom)?.encodedRequest).toBe(
    "creqA",
  );
  await act(() => pay("creqB"));
  expect(statuses).toEqual(["walletBusy"]);
  await act(async () => {
    fail();
    await first;
  });
  expect(registry.get(paymentRequestInFlightAtom)).toBeNull();
  expect(payments.payPaymentRequest).toHaveBeenCalledOnce();
});

it("leaves the banner of a payment that started while a request was priced", async () => {
  const {
    dismissPaymentSending,
    latest,
    registry,
    showPaymentSending,
    statuses,
  } = await setup();
  let price = () => {};
  payments.quotePaymentRequest.mockReturnValue(
    new Promise((resolve) => {
      price = () =>
        resolve({
          _tag: "Direct",
          amount: 10,
          fee: 0,
          mint: MINT,
          methodFee: 0,
        });
    }),
  );
  let paying = Promise.resolve();
  await act(async () => {
    paying = latest().requests.payCashuPaymentRequest(request);
  });
  const release = await holdWallet(registry);
  await act(async () => {
    price();
    await paying;
  });
  expect(statuses).toEqual(["walletBusy"]);
  expect(showPaymentSending).not.toHaveBeenCalled();
  expect(dismissPaymentSending).not.toHaveBeenCalled();
  expect(payments.payPaymentRequest).not.toHaveBeenCalled();
  await release();
});

it("explains on the pay screens why Send waits for the wallet", async () => {
  const { registry } = await setup();
  await act(async () =>
    registry.set(
      pendingLightningInvoiceAtom,
      getLightningInvoicePreview(invoice),
    ),
  );
  registry.set(lnInvoicePayTargetAtom, makeLightningInvoice(""));
  const screen = await render(<LnInvoicePayScreen />, registry);
  const dialog = () =>
    byTestId(document.body, "lightning-invoice-confirm")?.textContent;
  expect(dialog()).not.toContain(BUSY);
  expect(screen.textContent).not.toContain(BUSY);

  const release = await holdWallet(registry);
  expect(dialog()).toContain(BUSY);
  expect(screen.textContent).toContain(BUSY);

  await release();
  await settle();
  expect(dialog()).not.toContain(BUSY);
  expect(screen.textContent).not.toContain(BUSY);
});

it("takes the banner down when the wallet fails to answer", async () => {
  const { dismissPaymentSending, latest } = await setup();
  const failure = new Error("the page was frozen");
  payments.payLightningInvoice.mockRejectedValue(failure);
  payments.payLightningAddress.mockRejectedValue(failure);
  payments.payContact.mockRejectedValue(failure);
  payments.payPaymentRequest.mockRejectedValue(failure);
  const { contacts, lightning, requests } = latest();
  for (const pay of [
    () => lightning.payLightningInvoiceWithCashu(invoice),
    () => lightning.payLightningAddressWithCashu("a@b.cz", 10),
    () => contacts.paySelectedContact(),
    () => requests.payCashuPaymentRequest(request),
  ])
    await expect(pay()).rejects.toBe(failure);
  expect(dismissPaymentSending).toHaveBeenCalledTimes(4);
});

it("tells the user when another operation started first", async () => {
  const { dismissPaymentSending, latest, statuses } = await setup();
  payments.payLightningInvoice.mockResolvedValue({ _tag: "Busy" });
  await act(() => latest().lightning.payLightningInvoiceWithCashu(invoice));
  expect(dismissPaymentSending).toHaveBeenCalledExactlyOnceWith(7);
  expect(statuses).toEqual(["walletBusy"]);
});

it.each<[string, (hooks: Hooks) => Promise<void>]>([
  [
    "a move between mints",
    async ({ moves }) => {
      await moves.moveMintFunds(move);
    },
  ],
  ["a move to the default mint", ({ moves }) => moves.meltToDefaultMint()],
])("tells the user when %s has to wait", async (_name, start) => {
  const { latest, statuses } = await setup();
  await act(() => start(latest()));
  expect(statuses).toEqual([BUSY]);
});

it("pays once and stays quiet on a double tap", async () => {
  const { registry, statuses } = await setup();
  const ops = registry.get(walletOpsAtom);
  let failMelt = () => {};
  payments.payLightningInvoice.mockImplementation(async () =>
    Option.getOrElse(
      await ops.runExclusiveTask(
        () =>
          new Promise<PayInvoiceOutcome>((resolve) => {
            failMelt = () => resolve({ _tag: "NetworkError" });
          }),
      ),
      (): PayInvoiceOutcome => ({ _tag: "Busy" }),
    ),
  );
  await act(async () =>
    registry.set(
      pendingLightningInvoiceAtom,
      getLightningInvoicePreview(invoice),
    ),
  );
  const tap = () =>
    act(async () => byTestId(document.body, "payment-confirm")?.click());
  await act(async () => {
    const send = byTestId(document.body, "payment-confirm");
    send?.click();
    send?.click();
  });
  await tap();
  expect(payments.payLightningInvoice).toHaveBeenCalledOnce();
  expect(statuses).toEqual([]);
  expect(document.body.textContent).not.toContain(BUSY);
  await act(async () => failMelt());
  await settle();
  expect(statuses).toEqual(["payNetworkError"]);
});

describe("a payment request the network keeps from being priced", () => {
  const PRICING_FAILED = "Nothing was paid: the network failed";
  const dialog = () => byTestId(document.body, "payment-request-confirm");
  const offline = { _tag: "NetworkError" } as const;

  it("stays open to be priced again, and waits for Pay once it is", async () => {
    const { latest, statuses } = await setup();
    payments.quotePaymentRequest.mockResolvedValueOnce(offline);
    payments.quotePaymentRequest.mockResolvedValueOnce(offline);
    await act(() => latest().requests.payCashuPaymentRequest(request));
    expect(dialog()?.textContent).toContain(PRICING_FAILED);

    await press(buttonNamed(document.body, "Try again"));
    expect(dialog()?.textContent).toContain(PRICING_FAILED);

    await press(buttonNamed(document.body, "Try again"));
    expect(dialog()?.textContent).not.toContain(PRICING_FAILED);
    expect(buttonNamed(document.body, "Pay")).not.toBeNull();
    expect(payments.quotePaymentRequest).toHaveBeenCalledTimes(3);
    expect(payments.payPaymentRequest).not.toHaveBeenCalled();
    expect(statuses).toEqual([]);
  });

  it("keeps the amount the user entered", async () => {
    const { latest } = await setup();
    payments.quotePaymentRequest.mockResolvedValueOnce(offline);
    await act(() =>
      latest().requests.payCashuPaymentRequest({ ...request, amount: null }),
    );
    await typeInto(
      byTestId<HTMLInputElement>(document.body, "payment-request-amount"),
      "25",
    );
    await press(buttonNamed(document.body, "Continue"));
    expect(dialog()?.textContent).toContain(PRICING_FAILED);

    await press(buttonNamed(document.body, "Try again"));
    expect(
      payments.quotePaymentRequest.mock.calls.map(([, amount]) => amount),
    ).toEqual([25, 25]);
  });

  it("keeps what an on-chain send came with, and pays only on Pay", async () => {
    const { latest } = await setup();
    const isPaymentAuthorized = () => true;
    payments.quotePaymentRequest.mockResolvedValueOnce(offline);
    payments.payPaymentRequest.mockResolvedValue({
      _tag: "AuthorizationChanged",
    });
    await act(() =>
      latest().requests.payOnchainTransferPaymentRequest(request, {
        sourceMint: MINT,
        isPaymentAuthorized,
        onPaid: vi.fn(),
        recipientName: "bc1p...",
        summary: "Pays out 9 sat",
      }),
    );
    await press(buttonNamed(document.body, "Try again"));
    expect(
      payments.quotePaymentRequest.mock.calls.map(([, , mint]) => mint),
    ).toEqual([MINT, MINT]);
    expect(payments.payPaymentRequest).not.toHaveBeenCalled();

    await press(buttonNamed(document.body, "Pay"));
    expect(payments.payPaymentRequest).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ isPaymentAuthorized }),
    );
  });

  it("closes when the wallet turns out to be short of the request's amount", async () => {
    const { latest, reportShortfall } = await setup();
    const short = { _tag: "Insufficient" } as const;
    payments.quotePaymentRequest.mockResolvedValueOnce(offline);
    payments.quotePaymentRequest.mockResolvedValueOnce(short);
    await act(() => latest().requests.payCashuPaymentRequest(request));
    await press(buttonNamed(document.body, "Try again"));
    expect(dialog()).toBeNull();
    expect(reportShortfall).toHaveBeenCalledExactlyOnceWith(short);
  });
});

it("offers no second try after a payment request's payment failed", async () => {
  const { latest, statuses } = await setup();
  payments.quotePaymentRequest.mockResolvedValue({
    _tag: "Direct",
    amount: 500,
    fee: 0,
    mint: MINT,
    methodFee: 0,
  });
  payments.payPaymentRequest.mockResolvedValue({ _tag: "NetworkError" });
  await act(() =>
    latest().requests.payCashuPaymentRequest({ ...request, amount: 500 }),
  );
  await press(byTestId(document.body, "payment-confirm"));
  await settle();
  expect(payments.payPaymentRequest).toHaveBeenCalledOnce();
  expect(byTestId(document.body, "payment-request-confirm")).toBeNull();
  expect(statuses).toEqual(["payNetworkError"]);
});
