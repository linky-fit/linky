import {
  Amount,
  getLightningInvoicePreview,
  MintUrl,
  QuoteId,
} from "@linky-fit/linkshu";
import { LocalizedError } from "@linky-fit/linky-core/utils/localizedError";
import { createId } from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { ContactWithChatState } from "@linky-fit/linky-core/lib/contactChatState";
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import type * as PaymentUi from "@linky-fit/linky-core/react/wallet/paymentUi";
import { useCashuPaymentRequests } from "@linky-fit/linky-core/react/wallet/useCashuPaymentRequests";
import { useContactPayments } from "@linky-fit/linky-core/react/wallet/useContactPayments";
import { useLightningPayments } from "@linky-fit/linky-core/react/wallet/useLightningPayments";
import {
  paymentRequestInFlightAtom,
  pendingLightningInvoiceAtom,
} from "@linky-fit/linky-core/state/shell/confirmations";
import { statusAtom } from "@linky-fit/linky-core/state/shell/status";
import { walletOpsAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import type {
  PayInvoiceOutcome,
  PaymentsCommands,
  QuoteLightningInvoiceOutcome,
} from "@linky-fit/linky-core/state/wallet/payments";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  invoiceTimestamp,
  makeLightningInvoice,
} from "@linky-fit/linky-core/testing/lightningInvoice";
import { walletBalancesOf } from "@linky-fit/linky-core/testing/walletFakes";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { Option } from "effect";
import { Atom } from "effect/reactivity";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, byTestId, press } from "../../test/dom";
import { render, settle } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";
import { WalletOverlays } from "./WalletOverlays";

const wholeAtom = Atom.make(true);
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
  "@linky-fit/linky-core/react/wallet/useWalletInventory",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@linky-fit/linky-core/react/wallet/useWalletInventory")
      >();
    return {
      ...original,
      useWalletWhole: () => useAtomValue(wholeAtom),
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
  singleUse: false,
  transportNprofile: null,
  transportPostUrl: "https://shop.example/pay",
  transportPubkeyHex: null,
  transportRelays: [],
  unit: "sat",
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
  ])("never sends %s later", async (_name, pay) => {
    const { latest, registry } = await setup();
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

    await act(async () => {
      received();
      await receive;
    });
    await settle();
    for (const command of payingCommands)
      expect(command).not.toHaveBeenCalled();
  });
});

it("refuses another payment request while one is paid, and ignores a second tap on that one", async () => {
  const { latest, registry } = await setup();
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
  expect(registry.get(paymentRequestInFlightAtom)?.encodedRequest).toBe(
    "creqA",
  );
  await act(() => pay("creqB"));
  await act(async () => {
    fail();
    await first;
  });
  expect(registry.get(paymentRequestInFlightAtom)).toBeNull();
  expect(payments.payPaymentRequest).toHaveBeenCalledOnce();
});

const openRestoringInvoice = async (outcome: QuoteLightningInvoiceOutcome) => {
  const { registry } = await setup();
  payments.quoteLightningInvoice.mockResolvedValueOnce(outcome);
  payments.payLightningInvoice.mockResolvedValue({ _tag: "NetworkError" });
  await act(async () => {
    registry.set(wholeAtom, false);
    registry.set(
      pendingLightningInvoiceAtom,
      getLightningInvoicePreview(invoice),
    );
  });
  return () => act(async () => registry.set(wholeAtom, true));
};

it("rechecks an invoice that looked unaffordable during a restore", async () => {
  const finishRestore = await openRestoringInvoice({ _tag: "Insufficient" });
  expect(document.body.textContent).not.toContain("Not enough funds.");
  await press(byTestId(document.body, "payment-confirm"));
  expect(payments.payLightningInvoice).not.toHaveBeenCalled();

  await finishRestore();
  expect(payments.quoteLightningInvoice).toHaveBeenCalledTimes(2);
  await press(byTestId(document.body, "payment-confirm"));
  expect(payments.payLightningInvoice).toHaveBeenCalledOnce();
});

it("keeps the quoted mint and fee cap when a restore finishes", async () => {
  const quote = {
    _tag: "Quoted",
    amount: 2_000,
    fee: 2,
    mint: MINT,
    quoteId: QuoteId.make("quote-1"),
    maxTotal: Amount.make(2_002),
  } as const;
  const finishRestore = await openRestoringInvoice(quote);
  await finishRestore();
  await press(byTestId(document.body, "payment-confirm"));
  expect(payments.payLightningInvoice).toHaveBeenCalledWith(
    invoice,
    expect.objectContaining({ quote }),
  );
});

it("pays once on a double tap", async () => {
  const { registry } = await setup();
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
  await act(async () => failMelt());
});

describe("a payment request the network keeps from being priced", () => {
  const offline = { _tag: "NetworkError" } as const;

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
