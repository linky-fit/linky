import { createIdFromString } from "@linky-fit/linksync";
import {
  Amount,
  AmountConsumedByFee,
  AutoswapEstimate,
  AutoswapReceipt,
  CurrencyUnit,
  InsufficientFunds,
  MeltCost,
  MeltQuote,
  MeltReceipt,
  MintInfo,
  MintRejected,
  MintUnreachable,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  parseP2pkPubkey,
  PaymentPending,
  Proof,
  QuoteId,
  ReceiveReceipt,
  SendReceipt,
  TokenText,
} from "@linky-fit/linkshu";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import {
  ClientId,
  EnqueueReceipt,
  OutboxJobId,
  PaymentNoticeReceipt,
  Pubkey,
  RelayUrl,
  encodeNprofile,
  RumorId,
  UnixSeconds,
  WrapDelivery,
  WrapId,
} from "@linky-fit/linkstr";
import { LinkstrNotConfigured } from "@linky-fit/linkstr-react";
import { Exit, Result, Schema } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import type {
  LnurlPayInvoiceResult,
  LnurlPayPreview,
} from "@linky-fit/linkshu";
import { buildCashuToken } from "../../testing/cashuToken";
import { makeLightningInvoice } from "../../testing/lightningInvoice";
import { createSecretKey } from "../../testing/nostrKeys";
import { walletBalancesOf } from "../../testing/walletFakes";
import type { CashuPaymentRequestMessageInfo } from "../../lib/paymentRequestMessage";
import { NO_WRITE } from "../../lib/storeWrite";
import type { CashuTransferLifecycle } from "../linkshu/commands";
import { makeMintReachability } from "./mintReachability";
import { makeWalletOps } from "./opQueue";
import {
  makePaymentsCommands,
  type ContactPayment,
  type PaymentRequestQuote,
  type PaymentsDeps,
} from "./payments";

const { fetchLnurlInvoiceForTarget } = vi.hoisted(() => ({
  fetchLnurlInvoiceForTarget:
    vi.fn<
      (
        target: string,
        amountSat: number,
        comment?: string,
        preview?: LnurlPayPreview | null,
      ) => Promise<LnurlPayInvoiceResult>
    >(),
}));
vi.mock("../../lib/lnurlPay", () => ({
  makeLnurlInvoiceFetcher: () => fetchLnurlInvoiceForTarget,
  inferLightningAddressFromLnurlTarget: (target: string) =>
    target.includes("@") ? target : null,
}));

const MINT_URL = "https://mint.example";
const FOREIGN = "https://foreign.example";
const TARGET = "https://target.example";
const CONTACT_ID = createIdFromString<"Contact">("contact");
const currentNpub = nip19.npubEncode(getPublicKey(createSecretKey(1)));
const contactPubkey = Pubkey.make(getPublicKey(createSecretKey(2)));
const contactNpub = nip19.npubEncode(contactPubkey);
const sentAt = UnixSeconds.make(1_730_000_000);
const fallbackClientId = ClientId.make("fallback-client");

const meltReceipt = (paidAmount: number) =>
  new MeltReceipt({
    mint: MintUrl.make(MINT_URL),
    quoteId: QuoteId.make("quote-1"),
    paidAmount: Amount.make(paidAmount),
    feeReserve: NonNegativeAmount.make(2),
    feePaid: NonNegativeAmount.make(1),
    changeAmount: NonNegativeAmount.make(1),
    swapFee: NonNegativeAmount.make(1),
  });

const meltCost = (amount: number, feeReserve: number, inputFee: number) =>
  new MeltCost({
    quote: new MeltQuote({
      quoteId: QuoteId.make("quote-1"),
      mint: MintUrl.make(MINT_URL),
      amount: Amount.make(amount),
      feeReserve: NonNegativeAmount.make(feeReserve),
      expiresAt: null,
    }),
    inputFee: NonNegativeAmount.make(inputFee),
    maxTotal: Amount.make(amount + feeReserve + inputFee),
    spendable: NonNegativeAmount.make(1_000),
  });

const pending = (amount: number) =>
  new PaymentPending({
    mint: MintUrl.make(MINT_URL),
    quoteId: QuoteId.make("quote-1"),
    operationId: OperationId.make("op-1"),
    amount: Amount.make(amount),
  });

const unreachable = (mint = MINT_URL) =>
  new MintUnreachable({ mint: MintUrl.make(mint), detail: "fetch failed" });

const insufficientFunds = (required: number, available: number) =>
  new InsufficientFunds({
    mint: MintUrl.make(MINT_URL),
    required: Amount.make(required),
    available: NonNegativeAmount.make(available),
  });

const proof = Schema.decodeUnknownSync(Proof)({
  id: "00ad268c4d1f5826",
  amount: 600,
  secret: "proof-secret",
  C: `02${"ab".repeat(32)}`,
});

const sendReceipt = new SendReceipt({
  operationId: OperationId.make("send-op"),
  tokenText: TokenText.make(
    buildCashuToken({ amounts: [600], mint: MINT_URL, unit: "sat" }),
  ),
  proofs: [proof],
  mint: MintUrl.make(MINT_URL),
  unit: CurrencyUnit.make("sat"),
  amount: Amount.make(600),
  lockTo: null,
  changeAmount: NonNegativeAmount.make(400),
  feePaid: NonNegativeAmount.make(0),
});

const mintInfo = (overrides: Partial<MintInfo> = {}) =>
  new MintInfo({
    url: MintUrl.make(TARGET),
    name: null,
    inputFeePpk: 100,
    supportsMpp: false,
    supportsP2pk: true,
    isFakeLightning: false,
    iconUrl: null,
    ...overrides,
  });

const autoswapEstimate = (
  move: { sourceMint: string; targetMint: string; amountSat?: number },
  fees: number,
) =>
  new AutoswapEstimate({
    sourceMint: MintUrl.make(move.sourceMint),
    targetMint: MintUrl.make(move.targetMint),
    amount: Amount.make(move.amountSat ?? 1),
    lightningFeeReserve: NonNegativeAmount.make(fees),
    inputFee: NonNegativeAmount.make(0),
    totalFromSource: Amount.make((move.amountSat ?? 1) + fees),
  });

const autoswapReceipt = (move: {
  sourceMint: string;
  targetMint: string;
  amountSat?: number;
}) =>
  new AutoswapReceipt({
    sourceMint: MintUrl.make(move.sourceMint),
    targetMint: MintUrl.make(move.targetMint),
    movedAmount: Amount.make(move.amountSat ?? 1),
    feePaid: NonNegativeAmount.make(4),
    operationId: OperationId.make("move-op"),
  });

const transferLifecycle = (
  overrides: Partial<CashuTransferLifecycle> = {},
): CashuTransferLifecycle => ({
  reclaim: vi.fn(),
  checkIssuedClaims: vi.fn(),
  forget: vi.fn(async () => Result.succeed(undefined)),
  importLegacyRows: vi.fn(),
  importOperation: vi.fn(),
  importProofs: vi.fn(),
  markExternalized: vi.fn(),
  markPending: vi.fn(async () => Result.succeed(undefined)),
  markIssued: vi.fn(),
  returnToWallet: vi.fn(async () =>
    Result.succeed(
      new ReceiveReceipt({
        operationId: sendReceipt.operationId,
        tokenText: sendReceipt.tokenText,
        mint: sendReceipt.mint,
        unit: sendReceipt.unit,
        amount: sendReceipt.amount,
      }),
    ),
  ),
  ...overrides,
});

const delivered = (wrapIdHex: string) =>
  new WrapDelivery({
    wrapId: WrapId.make(wrapIdHex),
    acceptedBy: [RelayUrl.make("wss://relay.example")],
    rejectedBy: [],
  });

const chatWrites = (
  overrides: Partial<PaymentsDeps["chat"]> = {},
): PaymentsDeps["chat"] => ({
  appendLocalNostrMessage: vi.fn(() => ({
    id: "local-message",
    written: NO_WRITE,
  })),
  updateLocalNostrMessage: vi.fn(() => NO_WRITE),
  latestMessages: () => [],
  ...overrides,
});

const setup = ({
  balances = { [MINT_URL]: 1_000 },
  chat = chatWrites(),
  online = true,
  isOnline = () => online,
  lifecycle = transferLifecycle(),
  mintReachability = makeMintReachability(),
  ...overrides
}: {
  balances?: Record<string, number>;
  chat?: PaymentsDeps["chat"];
  online?: boolean;
  isOnline?: () => boolean;
  lifecycle?: CashuTransferLifecycle;
  mintReachability?: PaymentsDeps["mintReachability"];
} & Partial<
  Pick<
    PaymentsDeps["linkshu"],
    | "autoswapCashu"
    | "estimateAutoswapCashu"
    | "fetchMintInfo"
    | "meltCashuInvoice"
    | "quoteCashuMelt"
    | "sendCashuToken"
  >
> = {}) => {
  const ops = makeWalletOps(() => {});
  const linkshu = {
    autoswapCashu: vi.fn<PaymentsDeps["linkshu"]["autoswapCashu"]>(
      overrides.autoswapCashu ??
        (async (move) => Result.succeed(autoswapReceipt(move))),
    ),
    cashuTransferLifecycle: lifecycle,
    estimateAutoswapCashu: vi.fn<
      PaymentsDeps["linkshu"]["estimateAutoswapCashu"]
    >(
      overrides.estimateAutoswapCashu ??
        (async (move) => Result.succeed(autoswapEstimate(move, 10))),
    ),
    fetchMintInfo: vi.fn<PaymentsDeps["linkshu"]["fetchMintInfo"]>(
      overrides.fetchMintInfo ?? (async () => Result.succeed(mintInfo())),
    ),
    meltCashuInvoice: vi.fn<PaymentsDeps["linkshu"]["meltCashuInvoice"]>(
      overrides.meltCashuInvoice ??
        (async () => Result.succeed(meltReceipt(40))),
    ),
    quoteCashuMelt: vi.fn<PaymentsDeps["linkshu"]["quoteCashuMelt"]>(
      overrides.quoteCashuMelt ??
        (async () => Result.succeed(meltCost(40, 2, 1))),
    ),
    readWalletBalances: vi.fn(async () => walletBalancesOf(balances)),
    sendCashuToken: vi.fn<PaymentsDeps["linkshu"]["sendCashuToken"]>(
      overrides.sendCashuToken ?? (async () => Result.succeed(sendReceipt)),
    ),
  };
  const linkstr = {
    resolvePaymentRequestRelays: vi.fn<
      PaymentsDeps["linkstr"]["resolvePaymentRequestRelays"]
    >(async () => Exit.succeed([RelayUrl.make("wss://payee.example")])),
    fetchPeerPreferences: vi.fn<
      PaymentsDeps["linkstr"]["fetchPeerPreferences"]
    >(async () =>
      Exit.succeed({
        dmRelays: [RelayUrl.make("wss://inbox.example")],
        satMints: null,
      }),
    ),
    enqueueOutbox: vi.fn<PaymentsDeps["linkstr"]["enqueueOutbox"]>(
      async (input) =>
        Exit.succeed(
          new EnqueueReceipt({
            jobId: OutboxJobId.make("job-1"),
            ref: input.ref,
            rumorId: RumorId.make("12".repeat(32)),
            clientId: input.op.draft.clientId ?? fallbackClientId,
            sentAt,
          }),
        ),
    ),
    sendPaymentNotice: vi.fn<PaymentsDeps["linkstr"]["sendPaymentNotice"]>(
      async (draft) =>
        Exit.succeed(
          new PaymentNoticeReceipt({
            rumorId: RumorId.make("34".repeat(32)),
            clientId: draft.clientId ?? fallbackClientId,
            sentAt,
            recipientCopy: delivered("cc".repeat(32)),
          }),
        ),
    ),
  };
  const logPaymentEvent = vi.fn<PaymentsDeps["logPaymentEvent"]>();
  const commands = makePaymentsCommands({
    allowHttpPost: false,
    allowTestMints: true,
    chat,
    defaultMint: MINT_URL,
    lnurlProxyOrigin: null,
    currentNpub,
    currentNsec: "nsec-test",
    isOnline,
    linkshu,
    linkstr,
    logPaymentEvent,
    mintFeePpk: () => 100,
    mintReachability,
    ops,
    userMints: () => [MINT_URL, FOREIGN],
  });
  return { commands, linkshu, linkstr, logPaymentEvent, ops };
};

const alicePayment = (
  overrides: Partial<ContactPayment> = {},
): ContactPayment => ({
  amountSat: 600,
  contact: { id: CONTACT_ID, name: "Alice", npub: contactNpub },
  ...overrides,
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("quoteLightningInvoice", () => {
  it("prices an amountless invoice at the entered amount, and an invoice's own amount over it", async () => {
    const { commands, linkshu } = setup();
    const amountless = makeLightningInvoice("");

    expect(await commands.quoteLightningInvoice(amountless, 40)).toEqual({
      _tag: "Quoted",
      amount: 40,
      fee: 3,
      mint: MINT_URL,
      quoteId: "quote-1",
      maxTotal: 43,
    });
    expect(linkshu.quoteCashuMelt).toHaveBeenCalledWith({
      invoice: amountless,
      mint: MINT_URL,
      amountSat: 40,
    });

    const priced = makeLightningInvoice("400n");
    await commands.quoteLightningInvoice(priced, 7);
    expect(linkshu.quoteCashuMelt).toHaveBeenLastCalledWith({
      invoice: priced,
      mint: MINT_URL,
    });
  });
});

describe("payLightningInvoice", () => {
  it("pays the confirmed quote from its mint, never above its maximum total", async () => {
    const { commands, linkshu } = setup({
      balances: { [MINT_URL]: 1_000, [FOREIGN]: 1_000 },
    });

    await commands.payLightningInvoice("lnbc-mock-invoice", {
      quote: {
        _tag: "Quoted",
        amount: 40,
        fee: 3,
        mint: MintUrl.make(FOREIGN),
        quoteId: QuoteId.make("quote-1"),
        maxTotal: Amount.make(43),
      },
    });

    expect(linkshu.meltCashuInvoice).toHaveBeenCalledWith({
      invoice: "lnbc-mock-invoice",
      mint: FOREIGN,
      confirmed: { quoteId: "quote-1", maxTotal: 43 },
    });
  });

  it("records an unsettled melt as a pending payment keyed by its quote", async () => {
    const { commands, logPaymentEvent } = setup({
      meltCashuInvoice: async () => Result.fail(pending(40)),
    });

    expect(await commands.payLightningInvoice("lnbc-mock-invoice")).toEqual({
      _tag: "Pending",
      pending: pending(40),
    });
    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 40,
        details: {
          lightningInvoice: "lnbc-mock-invoice",
          meltQuoteId: "quote-1",
        },
        phase: "melt",
        status: "ok",
      }),
    );
  });

  it("asks for a mint move when the invoice needs more than one mint holds", async () => {
    const { commands, linkshu } = setup({
      balances: { [MINT_URL]: 1_500, [FOREIGN]: 1_000 },
    });

    expect(await commands.payLightningInvoice(makeLightningInvoice())).toEqual({
      _tag: "NeedsMintMove",
      fromMint: FOREIGN,
      toMint: MINT_URL,
      amountSat: 2_000,
    });
    expect(linkshu.meltCashuInvoice).not.toHaveBeenCalled();
  });
});

describe("payLightningAddress", () => {
  const invoiceFor = (amountSat: number): LnurlPayInvoiceResult => ({
    lightningAddress: "alice@example.com",
    pr: `lnbc-mock-${amountSat}`,
    successAction: null,
  });

  it.each([
    { min: 1, max: 1_000, invoiced: "1010n", melts: 0 },
    { min: 1, max: 1_000, invoiced: "995n", melts: 0 },
    { min: 1, max: 1_000, invoiced: "1u", melts: 1 },
    { min: 100, max: 100, invoiced: "1010n", melts: 1 },
  ])(
    "melts $melts times for an invoice over $invoiced after 100 sat were confirmed of $min to $max",
    async ({ min, max, invoiced, melts }) => {
      fetchLnurlInvoiceForTarget.mockResolvedValue({
        ...invoiceFor(100),
        pr: makeLightningInvoice(invoiced),
      });
      const { commands, linkshu } = setup();
      await commands.payLightningAddress({
        lnAddress: "alice@example.com",
        amountSat: 100,
        contact: null,
        preview: {
          callback: "https://example.com/callback",
          commentAllowed: 0,
          description: null,
          lightningAddress: null,
          maxSendableMsat: max * 1000,
          maxSendableSat: max,
          metadataRaw: null,
          minSendableMsat: min * 1000,
          minSendableSat: min,
          target: "alice@example.com",
        },
      });
      expect(linkshu.meltCashuInvoice).toHaveBeenCalledTimes(melts);
    },
  );

  it("stops the amount ladder on an unsettled melt and records it pending", async () => {
    fetchLnurlInvoiceForTarget.mockImplementation(async (_target, amount) =>
      invoiceFor(amount),
    );
    const { commands, linkshu, logPaymentEvent } = setup({
      meltCashuInvoice: async () => Result.fail(pending(40)),
    });

    const outcome = await commands.payLightningAddress({
      lnAddress: "alice@example.com",
      amountSat: 40,
      contact: null,
    });

    expect(outcome).toEqual({ _tag: "Pending", pending: pending(40) });
    expect(linkshu.meltCashuInvoice).toHaveBeenCalledTimes(1);
    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        details: {
          lightningAddress: "alice@example.com",
          lightningInvoice: "lnbc-mock-40",
          meltQuoteId: "quote-1",
        },
        method: "lightning_address",
        phase: "melt",
      }),
    );
  });

  it("degrades a full-balance amount until the melt fits", async () => {
    fetchLnurlInvoiceForTarget.mockImplementation(async (_target, amount) =>
      invoiceFor(amount),
    );
    // The mint needs amount + 3 sat of fees; only 97 sat or less fits into
    // the 100 sat balance.
    const { commands } = setup({
      balances: { [MINT_URL]: 100 },
      meltCashuInvoice: async ({ invoice }) => {
        const amount = Number(invoice.replace("lnbc-mock-", ""));
        return amount + 3 > 100
          ? Result.fail(insufficientFunds(amount + 3, 100))
          : Result.succeed(meltReceipt(amount));
      },
    });

    const outcome = await commands.payLightningAddress({
      lnAddress: "alice@example.com",
      amountSat: 100,
      contact: null,
      sendsAll: true,
    });

    expect(outcome).toMatchObject({ _tag: "Paid", receipt: meltReceipt(97) });
    expect(
      fetchLnurlInvoiceForTarget.mock.calls.map(([, amount]) => amount),
    ).toEqual([100, 99, 98, 97]);
  });

  it("stops on a non-retryable melt failure and records no payment", async () => {
    fetchLnurlInvoiceForTarget.mockImplementation(async (_target, amount) =>
      invoiceFor(amount),
    );
    const { commands, linkshu, logPaymentEvent } = setup({
      meltCashuInvoice: async () =>
        Result.fail(
          new MintRejected({
            mint: MintUrl.make(MINT_URL),
            code: null,
            detail: "melt disabled",
          }),
        ),
    });

    expect(
      await commands.payLightningAddress({
        lnAddress: "alice@example.com",
        amountSat: 40,
        contact: null,
      }),
    ).toMatchObject({ _tag: "Failed", error: { key: "payNotCompleted" } });
    expect(linkshu.meltCashuInvoice).toHaveBeenCalledTimes(1);
    expect(logPaymentEvent).not.toHaveBeenCalled();
  });
});

it("says the recipient gave no invoice when their service refuses the amount", async () => {
  fetchLnurlInvoiceForTarget.mockRejectedValue(
    new Error("Amount out of LNURL range"),
  );
  const { commands, linkshu } = setup();

  expect(
    await commands.payLightningAddress({
      lnAddress: "alice@example.com",
      amountSat: 40,
      contact: null,
    }),
  ).toMatchObject({ _tag: "Failed", error: { key: "payRecipientNoInvoice" } });
  expect(linkshu.meltCashuInvoice).not.toHaveBeenCalled();
});

describe("payContact", () => {
  it("uses a funded shared mint even when the foreign balance is larger", async () => {
    const { commands, linkshu, linkstr } = setup({
      balances: { [MINT_URL]: 1000, [FOREIGN]: 2000 },
    });
    linkstr.fetchPeerPreferences.mockResolvedValue(
      Exit.succeed({
        dmRelays: [RelayUrl.make("wss://inbox.example")],
        satMints: [MINT_URL + "/"],
      }),
    );
    await commands.payContact(alicePayment());
    expect(linkshu.sendCashuToken).toHaveBeenCalledWith(
      expect.objectContaining({ mint: MINT_URL }),
    );
  });

  it("offers a priced move without moving or issuing when no shared mint is funded", async () => {
    const { commands, linkshu, linkstr } = setup();
    linkstr.fetchPeerPreferences.mockResolvedValue(
      Exit.succeed({
        dmRelays: [RelayUrl.make("wss://inbox.example")],
        satMints: [TARGET],
      }),
    );
    expect(await commands.payContact(alicePayment())).toMatchObject({
      _tag: "PeerMintMove",
      move: {
        sourceMint: MINT_URL,
        targetMint: TARGET,
        amountSat: 604,
        maxFromSource: 614,
      },
    });
    expect(linkshu.estimateAutoswapCashu).toHaveBeenCalledWith(
      expect.objectContaining({ exact: true }),
    );
    expect(linkshu.autoswapCashu).not.toHaveBeenCalled();
    expect(linkshu.sendCashuToken).not.toHaveBeenCalled();
  });

  it("creates no token without a DM inbox", async () => {
    const { commands, linkshu, linkstr } = setup();
    linkstr.fetchPeerPreferences.mockResolvedValue(
      Exit.succeed({ dmRelays: [], satMints: null }),
    );
    expect(await commands.payContact(alicePayment())).toEqual({
      _tag: "MissingInbox",
    });
    expect(linkshu.sendCashuToken).not.toHaveBeenCalled();
  });

  it("keeps a send pending when the outbox takes its message", async () => {
    const operations: string[] = [];
    const lifecycle = transferLifecycle({
      forget: vi.fn(async (operationId: string) => {
        operations.push(`forget:${operationId}`);
        return Result.succeed(undefined);
      }),
    });
    const harness = setup({
      lifecycle,
      sendCashuToken: async (args) => {
        operations.push(
          `send:${args.mint}:${args.amountSat}:${args.produceAs}`,
        );
        return Result.succeed(sendReceipt);
      },
    });
    harness.linkstr.enqueueOutbox.mockImplementation(async (input) => {
      operations.push("enqueue");
      return Exit.succeed(
        new EnqueueReceipt({
          jobId: OutboxJobId.make("job-1"),
          ref: input.ref,
          rumorId: RumorId.make("12".repeat(32)),
          clientId: input.op.draft.clientId ?? fallbackClientId,
          sentAt,
        }),
      );
    });
    harness.logPaymentEvent.mockImplementation(() => {
      operations.push("transaction");
    });
    const onSending = vi.fn();

    const outcome = await harness.commands.payContact(
      alicePayment({ memo: " lunch " }),
      { onSending },
    );

    expect(outcome).toEqual({
      _tag: "Sent",
      receipt: sendReceipt,
      contactId: CONTACT_ID,
      queued: true,
      publishErrors: [],
    });
    expect(operations).toEqual([
      `send:${MINT_URL}:600:pending`,
      "enqueue",

      "transaction",
    ]);
    expect(harness.linkshu.sendCashuToken).toHaveBeenCalledWith(
      expect.objectContaining({ memo: "lunch" }),
    );
    expect(harness.logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        note: "lunch",
        phase: "publish",
      }),
    );
    expect(harness.linkstr.sendPaymentNotice).toHaveBeenCalledOnce();
    expect(onSending).toHaveBeenCalledOnce();
  });

  it("keeps the pending row and reports queued on an enqueue failure", async () => {
    const { commands, linkshu, linkstr } = setup();
    linkstr.enqueueOutbox.mockResolvedValue(
      Exit.fail(new LinkstrNotConfigured()),
    );

    const outcome = await commands.payContact(alicePayment());

    expect(outcome).toMatchObject({
      _tag: "Sent",
      queued: true,
      publishErrors: ["LinkstrNotConfigured"],
    });
    expect(linkshu.cashuTransferLifecycle.forget).not.toHaveBeenCalled();
    expect(linkstr.sendPaymentNotice).not.toHaveBeenCalled();
  });

  it("returns minted proofs without publishing when the approval changes during minting", async () => {
    let approved = true;
    const { commands, linkshu, linkstr, logPaymentEvent } = setup({
      sendCashuToken: async () => {
        approved = false;
        return Result.succeed(sendReceipt);
      },
    });

    expect(
      await commands.payContact(
        alicePayment({ isPaymentAuthorized: () => approved }),
      ),
    ).toEqual({ _tag: "AuthorizationChanged" });
    expect(linkshu.cashuTransferLifecycle.returnToWallet).toHaveBeenCalledWith(
      sendReceipt.operationId,
    );
    expect(linkshu.cashuTransferLifecycle.forget).not.toHaveBeenCalled();
    expect(linkstr.enqueueOutbox).not.toHaveBeenCalled();
    expect(logPaymentEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: "ok" }),
    );
  });

  it("keeps the pending transfer if returning it fails after the approval is lost", async () => {
    let approved = true;
    const { commands, linkshu, logPaymentEvent } = setup({
      lifecycle: transferLifecycle({
        returnToWallet: vi.fn(async () => {
          throw new Error("mint unavailable");
        }),
      }),
      sendCashuToken: async () => {
        approved = false;
        return Result.succeed(sendReceipt);
      },
    });

    await commands.payContact(
      alicePayment({ isPaymentAuthorized: () => approved }),
    );

    expect(linkshu.cashuTransferLifecycle.forget).not.toHaveBeenCalled();
    expect(logPaymentEvent).not.toHaveBeenCalled();
  });
});

describe("payment requests", () => {
  const requestId = PaymentRequestId.make("request-1");
  const payeeRelay = RelayUrl.make("wss://payee.example");
  const alice = { id: CONTACT_ID, name: "Alice", npub: contactNpub };
  const request = (
    overrides: Partial<CashuPaymentRequestMessageInfo> = {},
  ): CashuPaymentRequestMessageInfo => ({
    amount: 600,
    description: "coffee",
    encodedRequest: "creqA",
    lockTo: null,
    mintUrls: [MINT_URL],
    mintsAdvisory: false,
    outsideMintFee: 0,
    preferredTransport: "nostr",
    requestId,
    transportNprofile: encodeNprofile(contactPubkey, [payeeRelay]),
    transportPostUrl: null,
    transportPubkeyHex: contactPubkey,
    transportRelays: [payeeRelay],
    unit: "sat",
    ...overrides,
  });
  const direct = {
    _tag: "Direct",
    amount: 600,
    fee: 1,
    mint: MintUrl.make(MINT_URL),
    methodFee: 0,
  } satisfies PaymentRequestQuote;
  const overLightning = {
    _tag: "Lightning",
    amount: 600,
    fee: 10,
    sourceMint: MintUrl.make(FOREIGN),
    targetMint: TARGET,
    addsMint: true,
    moveAmount: 602,
  } satisfies PaymentRequestQuote;
  const postRequest = request({
    transportPubkeyHex: null,
    transportNprofile: null,
    transportPostUrl: "https://shop.example/pay",
    transportRelays: [],
  });

  describe("quotePaymentRequest", () => {
    it("adds the request's melt fee when paying from outside its mint list", async () => {
      const { commands, linkshu } = setup();
      const advisory = request({
        mintUrls: [TARGET],
        mintsAdvisory: true,
        outsideMintFee: 3,
      });
      const quote = await commands.quotePaymentRequest(advisory, 600);
      expect(quote).toEqual({
        _tag: "Direct",
        amount: 600,
        fee: 7,
        mint: MINT_URL,
        methodFee: 3,
      });
      assert(quote._tag === "Direct");
      await commands.payPaymentRequest({
        request: advisory,
        quote,
        recipient: alice,
      });
      expect(linkshu.sendCashuToken).toHaveBeenCalledWith(
        expect.objectContaining({ amountSat: 603, includeRecipientFee: true }),
      );
    });

    it("moves over Lightning from the smallest balance that covers the move", async () => {
      const { commands, linkshu } = setup({
        balances: { [MINT_URL]: 1_000, [FOREIGN]: 650 },
        estimateAutoswapCashu: async (move) =>
          Result.succeed(
            autoswapEstimate(move, move.sourceMint === FOREIGN ? 60 : 10),
          ),
      });

      expect(
        await commands.quotePaymentRequest(
          request({ mintUrls: [TARGET] }),
          600,
        ),
      ).toEqual({
        _tag: "Lightning",
        amount: 600,
        fee: 14,
        sourceMint: MINT_URL,
        targetMint: TARGET,
        addsMint: true,
        moveAmount: 604,
      });
      expect(
        linkshu.estimateAutoswapCashu.mock.calls.map(([move]) => move),
      ).toEqual([
        {
          sourceMint: FOREIGN,
          targetMint: TARGET,
          amountSat: 604,
          exact: true,
        },
        {
          sourceMint: MINT_URL,
          targetMint: TARGET,
          amountSat: 604,
          exact: true,
        },
      ]);
    });

    it("prices a locked request at the next mint when the first lacks NUT-11", async () => {
      const locking = new Set<string>([FOREIGN]);
      const { commands, linkshu } = setup({
        balances: { [MINT_URL]: 1_000, [FOREIGN]: 1_000 },
        fetchMintInfo: async (mint) =>
          Result.succeed(mintInfo({ supportsP2pk: locking.has(mint) })),
      });
      const quoteFor = (lockTo: string | null) =>
        commands.quotePaymentRequest(
          request({
            mintUrls: [MINT_URL, FOREIGN],
            lockTo: lockTo === null ? null : parseP2pkPubkey(lockTo),
          }),
          600,
        );

      const first = await quoteFor(null);
      assert(first._tag === "Direct");
      expect(linkshu.fetchMintInfo).not.toHaveBeenCalled();

      locking.clear();
      locking.add(first.mint === FOREIGN ? MINT_URL : FOREIGN);
      expect(await quoteFor(contactNpub)).toMatchObject({
        _tag: "Direct",
        mint: [...locking][0],
      });

      locking.clear();
      expect(await quoteFor(contactNpub)).toEqual({
        _tag: "LockingUnsupported",
      });
    });

    it("refuses a locked request when the Lightning target lacks NUT-11", async () => {
      const { commands, linkshu } = setup({
        fetchMintInfo: async () =>
          Result.succeed(mintInfo({ supportsP2pk: false })),
      });

      expect(
        await commands.quotePaymentRequest(
          request({ mintUrls: [TARGET], lockTo: parseP2pkPubkey(contactNpub) }),
          600,
        ),
      ).toEqual({ _tag: "LockingUnsupported" });
      expect(linkshu.estimateAutoswapCashu).not.toHaveBeenCalled();
    });
  });

  describe("payPaymentRequest", () => {
    it("never moves funds without a route to the request's payee", async () => {
      const { commands, linkshu, linkstr } = setup();
      linkstr.resolvePaymentRequestRelays.mockResolvedValue(Exit.succeed([]));
      const payment = {
        request: request({ mintUrls: [TARGET] }),
        quote: overLightning,
        recipient: alice,
      };
      expect(await commands.payPaymentRequest(payment)).toEqual({
        _tag: "MissingInbox",
      });
      expect(
        await commands.payPaymentRequest({
          ...payment,
          request: request({ transportPubkeyHex: null }),
        }),
      ).toEqual({ _tag: "InvalidContact" });
      expect(linkstr.resolvePaymentRequestRelays).toHaveBeenCalledOnce();
      expect(linkshu.autoswapCashu).not.toHaveBeenCalled();
      expect(linkshu.sendCashuToken).not.toHaveBeenCalled();
      expect(linkstr.enqueueOutbox).not.toHaveBeenCalled();
    });

    it("releases the request and returns proofs if the outbox refused the payment", async () => {
      const chat = chatWrites();
      const { commands, linkshu, linkstr } = setup({ chat });
      linkstr.enqueueOutbox.mockResolvedValue(
        Exit.fail(new LinkstrNotConfigured()),
      );
      expect(
        await commands.payPaymentRequest({
          request: request(),
          quote: direct,
          recipient: alice,
          replyContext: null,
        }),
      ).toMatchObject({ _tag: "Failed" });
      expect(chat.updateLocalNostrMessage).toHaveBeenCalledWith(
        "local-message",
        { localOnly: true },
      );
      expect(
        linkshu.cashuTransferLifecycle.returnToWallet,
      ).toHaveBeenCalledWith(sendReceipt.operationId);
    });
    it("sends the NUT-18 payload to the request's key and relays as a reply", async () => {
      const { commands, linkshu, linkstr, logPaymentEvent } = setup();
      const replyToId = "ab".repeat(32);

      const outcome = await commands.payPaymentRequest({
        request: request(),
        quote: direct,
        recipient: alice,
        replyContext: {
          replyToId,
          rootMessageId: replyToId,
          replyToContent: "creqA",
        },
      });

      expect(outcome).toEqual({
        _tag: "Paid",
        receipt: sendReceipt,
        contactId: CONTACT_ID,
        queued: true,
      });
      expect(linkshu.sendCashuToken).toHaveBeenCalledWith({
        amountSat: 600,
        memo: "coffee",
        mint: MINT_URL,
        produceAs: "pending",
        lockTo: null,
        includeRecipientFee: true,
      });
      const [input] = linkstr.enqueueOutbox.mock.calls[0];
      assert(input.op._tag === "chat.token");
      const { draft } = input.op;
      expect(draft.to).toBe(contactPubkey);
      expect(linkstr.resolvePaymentRequestRelays).toHaveBeenCalledWith(
        contactPubkey,
        request().transportNprofile,
      );
      expect(draft.paymentRequestNprofile).toBe(request().transportNprofile);
      expect(draft.replyTo).toBe(replyToId);
      expect(JSON.parse(draft.token)).toEqual({
        id: "request-1",
        memo: "coffee",
        mint: MINT_URL,
        unit: "sat",
        proofs: [
          {
            id: proof.id,
            amount: 600,
            secret: proof.secret,
            C: proof.C,
          },
        ],
      });
      expect(linkshu.cashuTransferLifecycle.forget).not.toHaveBeenCalled();
      expect(linkstr.sendPaymentNotice).toHaveBeenCalledOnce();
      expect(logPaymentEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          contactId: CONTACT_ID,
          details: {
            issuedToken: sendReceipt.tokenText,
            requestId,
            deliveryClientId: draft.clientId,
          },
          phase: "publish",
          status: "ok",
        }),
      );
    });

    it("moves over Lightning, then sends at the target mint", async () => {
      const operations: string[] = [];
      const { commands, logPaymentEvent } = setup({
        autoswapCashu: async (move) => {
          operations.push(
            `move:${move.sourceMint}>${move.targetMint}:${move.amountSat}, at most ${move.maxFromSourceSat}`,
          );
          return Result.succeed(autoswapReceipt(move));
        },
        sendCashuToken: async (args) => {
          operations.push(`send:${args.mint}:${args.amountSat}`);
          return Result.succeed(sendReceipt);
        },
      });

      expect(
        await commands.payPaymentRequest({
          request: request({ mintUrls: [TARGET] }),
          quote: overLightning,
          recipient: alice,
        }),
      ).toMatchObject({ _tag: "Paid" });
      expect(operations).toEqual([
        `move:${FOREIGN}>${TARGET}:602, at most 610`,
        `send:${TARGET}:600`,
      ]);
      expect(logPaymentEvent).toHaveBeenCalledWith(
        expect.objectContaining({ fee: 4, status: "ok" }),
      );
    });

    it("sends the user to their balances when the target goes silent during the move", async () => {
      const { commands, linkshu } = setup({
        autoswapCashu: async () => Result.fail(unreachable(TARGET)),
      });

      expect(
        await commands.payPaymentRequest({
          request: request({ mintUrls: [TARGET] }),
          quote: overLightning,
          recipient: alice,
        }),
      ).toEqual({
        _tag: "Failed",
        error: expect.objectContaining({ key: "mintMoveFailed" }),
        movedTo: null,
      });
      expect(linkshu.sendCashuToken).not.toHaveBeenCalled();
    });

    it.each([
      { short: "the confirmed total", available: 610, key: "payCostIncreased" },
      { short: "the balance", available: 605, key: "mintBalanceTooLow" },
    ])("names $short when the move costs more", async ({ available, key }) => {
      const { commands, linkshu } = setup({
        autoswapCashu: async () =>
          Result.fail(insufficientFunds(611, available)),
      });

      expect(
        await commands.payPaymentRequest({
          request: request({ mintUrls: [TARGET] }),
          quote: overLightning,
          recipient: alice,
        }),
      ).toMatchObject({ _tag: "Failed", error: { key }, movedTo: null });
      expect(linkshu.sendCashuToken).not.toHaveBeenCalled();
    });

    it("leaves the moved sats at the target when the send after the move fails", async () => {
      const { commands, linkstr } = setup({
        sendCashuToken: async () => Result.fail(insufficientFunds(600, 10)),
      });

      expect(
        await commands.payPaymentRequest({
          request: request({ mintUrls: [TARGET] }),
          quote: overLightning,
          recipient: alice,
        }),
      ).toEqual({
        _tag: "Failed",
        error: expect.objectContaining({ key: "mintBalanceTooLow" }),
        movedTo: TARGET,
      });
      expect(linkstr.enqueueOutbox).not.toHaveBeenCalled();
    });

    it("posts the payload to a request without a nostr transport", async () => {
      const post = vi.fn<typeof fetch>(
        async () => new Response(null, { status: 200 }),
      );
      vi.stubGlobal("fetch", post);
      const { commands, linkshu, logPaymentEvent } = setup();

      expect(
        await commands.payPaymentRequest({
          request: postRequest,
          quote: direct,
          recipient: null,
        }),
      ).toEqual({
        _tag: "Paid",
        receipt: sendReceipt,
        contactId: null,
        queued: false,
      });
      const [url, init] = post.mock.calls[0];
      expect(url).toBe("https://shop.example/pay");
      expect(JSON.parse(String(init?.body))).toMatchObject({
        id: "request-1",
        mint: MINT_URL,
      });
      expect(linkshu.cashuTransferLifecycle.forget).toHaveBeenCalledWith(
        sendReceipt.operationId,
      );
      expect(logPaymentEvent).toHaveBeenCalledWith(
        expect.objectContaining({ phase: "complete" }),
      );
      vi.unstubAllGlobals();
    });

    it("takes the token back when the POST fails", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(null, { status: 500 })),
      );
      const { commands, linkshu } = setup();

      expect(
        await commands.payPaymentRequest({
          request: postRequest,
          quote: direct,
          recipient: null,
        }),
      ).toEqual({
        _tag: "Failed",
        error: expect.objectContaining({ key: "payNotDelivered" }),
        movedTo: null,
      });
      expect(
        linkshu.cashuTransferLifecycle.returnToWallet,
      ).toHaveBeenCalledWith(sendReceipt.operationId);
      vi.unstubAllGlobals();
    });

    it("refuses a request without a usable transport before any send", async () => {
      const { commands, linkshu } = setup();
      const pay = (transportPostUrl: string | null) =>
        commands.payPaymentRequest({
          request: { ...postRequest, transportPostUrl },
          quote: direct,
          recipient: null,
        });

      expect(await pay(null)).toEqual({ _tag: "NoTransport" });
      expect(await pay("http://shop.example/pay")).toEqual({
        _tag: "InsecureTransport",
      });
      expect(linkshu.sendCashuToken).not.toHaveBeenCalled();
    });

    it("says where the moved sats are when the chat request changed after a Lightning move", async () => {
      let approved = true;
      const { commands, linkshu } = setup({
        autoswapCashu: async (move) => {
          approved = false;
          return Result.succeed(autoswapReceipt(move));
        },
      });

      expect(
        await commands.payPaymentRequest({
          request: request({ mintUrls: [TARGET] }),
          quote: overLightning,
          recipient: alice,
          isPaymentAuthorized: () => approved,
        }),
      ).toMatchObject({ _tag: "Failed", movedTo: TARGET });
      expect(
        linkshu.cashuTransferLifecycle.returnToWallet,
      ).toHaveBeenCalledWith(sendReceipt.operationId);
    });
  });
});

describe("a mint that does not answer", () => {
  // FOREIGN is not the default mint, so every payment tries it first.
  const balances = { [MINT_URL]: 1_000, [FOREIGN]: 1_000 };
  const unreachableAt =
    <A>(answer: A) =>
    async ({ mint }: { readonly mint: string }) =>
      mint === FOREIGN ? Result.fail(unreachable(FOREIGN)) : answer;
  const mintsOf = (mock: {
    readonly mock: {
      readonly calls: ReadonlyArray<ReadonlyArray<{ readonly mint: string }>>;
    };
  }) => mock.mock.calls.map(([args]) => args?.mint);

  it("never melts at another mint after a melt left pending while offline", async () => {
    // The melt's answer is read offline, the fallback decision back online.
    let offlineOnce = false;
    const { commands, linkshu } = setup({
      balances,
      isOnline: () => {
        const online = !offlineOnce;
        offlineOnce = false;
        return online;
      },
      meltCashuInvoice: async () => {
        offlineOnce = true;
        return Result.fail(pending(40));
      },
    });
    expect(await commands.payLightningInvoice("lnbc-mock")).toMatchObject({
      _tag: "Pending",
    });
    expect(linkshu.meltCashuInvoice).toHaveBeenCalledOnce();
  });

  it("does not fall back when a manually selected mint cannot be reached", async () => {
    const { commands, linkshu } = setup({
      balances,
      meltCashuInvoice: unreachableAt(Result.succeed(meltReceipt(40))),
    });
    expect(
      await commands.payLightningInvoice("lnbc-mock", {
        sourceMint: MintUrl.make(FOREIGN),
      }),
    ).toEqual({ _tag: "NetworkError" });
    expect(mintsOf(linkshu.meltCashuInvoice)).toEqual([FOREIGN]);
  });

  it("pays a confirmed quote only at its mint", async () => {
    const { commands, linkshu } = setup({
      balances,
      meltCashuInvoice: unreachableAt(Result.succeed(meltReceipt(40))),
    });
    expect(
      await commands.payLightningInvoice("lnbc-mock", {
        quote: {
          _tag: "Quoted",
          amount: 40,
          fee: 3,
          mint: MintUrl.make(FOREIGN),
          quoteId: QuoteId.make("quote-1"),
          maxTotal: Amount.make(43),
        },
      }),
    ).toEqual({ _tag: "NetworkError" });
    expect(mintsOf(linkshu.meltCashuInvoice)).toEqual([FOREIGN]);
  });
});

describe("a mint that covers the amount but not its fee", () => {
  const FEE = 3;
  const DEFAULT = MintUrl.make(MINT_URL);
  const OTHER = MintUrl.make(FOREIGN);
  const TIED = MintUrl.make(TARGET);

  /** A wallet whose mints charge `FEE` on top of every payment. */
  const chargingFees = (
    balances: Record<string, number>,
    overrides: Parameters<typeof setup>[0] = {},
    fee = FEE,
  ) => {
    fetchLnurlInvoiceForTarget.mockImplementation(async (_target, amount) => ({
      lightningAddress: "alice@example.com",
      pr: `lnbc-mock-${amount}`,
      successAction: null,
    }));
    const shortfallAt = (mint: string, amount: number) => {
      const held = balances[mint] ?? 0;
      return held < amount + fee ? insufficientFunds(amount + fee, held) : null;
    };
    return setup({
      balances,
      meltCashuInvoice: async ({ invoice, mint }) => {
        const amount = Number(invoice.replace("lnbc-mock-", ""));
        const short = shortfallAt(mint, amount);
        return short ? Result.fail(short) : Result.succeed(meltReceipt(amount));
      },
      sendCashuToken: async ({ mint, amountSat }) => {
        const short = shortfallAt(mint, amountSat);
        return short ? Result.fail(short) : Result.succeed(sendReceipt);
      },
      ...overrides,
    });
  };
  const payAddress = (
    { commands }: ReturnType<typeof setup>,
    amountSat: number,
    sendsAll = false,
  ) =>
    commands.payLightningAddress({
      lnAddress: "alice@example.com",
      amountSat,
      contact: null,
      sendsAll,
    });
  const meltsOf = ({ linkshu }: ReturnType<typeof setup>) =>
    linkshu.meltCashuInvoice.mock.calls.map(([{ invoice, mint }]) => [
      mint,
      invoice,
    ]);

  it("pays a Lightning address in full from the next mint, with the same invoice", async () => {
    const wallet = chargingFees({ [DEFAULT]: 200, [OTHER]: 100 });

    expect(await payAddress(wallet, 100)).toMatchObject({
      _tag: "Paid",
      receipt: { paidAmount: 100 },
    });
    expect(meltsOf(wallet)).toEqual([
      [OTHER, "lnbc-mock-100"],
      [DEFAULT, "lnbc-mock-100"],
    ]);
    expect(fetchLnurlInvoiceForTarget).toHaveBeenCalledOnce();
  });

  it("sizes the next attempt by the shortage when the fee outgrows the fixed steps down", async () => {
    const wallet = chargingFees({ [DEFAULT]: 100 }, {}, 30);

    expect(await payAddress(wallet, 100, true)).toMatchObject({
      _tag: "Paid",
      receipt: { paidAmount: 70 },
    });
  });

  it("asks no second mint when the first covers the fee", async () => {
    const wallet = chargingFees({ [DEFAULT]: 200, [OTHER]: 103 });

    await payAddress(wallet, 100);
    expect(meltsOf(wallet)).toEqual([[OTHER, "lnbc-mock-100"]]);
  });

  it("fails instead of sending less than asked when no mint covers the fee", async () => {
    const wallet = chargingFees({ [DEFAULT]: 102, [OTHER]: 100 });

    expect(await payAddress(wallet, 100)).toMatchObject({
      _tag: "Failed",
      error: { key: "mintBalanceTooLow" },
    });
    expect(meltsOf(wallet)).toEqual([
      [OTHER, "lnbc-mock-100"],
      [DEFAULT, "lnbc-mock-100"],
    ]);
  });

  it.each([
    { asked: "an amount that is the whole balance", balance: 100, all: false },
    { asked: "a balance that has grown since", balance: 102, all: true },
  ])("does not lower $asked", async ({ balance, all }) => {
    const wallet = chargingFees({ [DEFAULT]: balance });

    expect(await payAddress(wallet, 100, all)).toMatchObject({
      _tag: "Failed",
    });
    expect(meltsOf(wallet)).toEqual([[DEFAULT, "lnbc-mock-100"]]);
  });

  it("sends the whole balance lowered by the fee even while an equal mint is down", async () => {
    const wallet = chargingFees(
      { [DEFAULT]: 100, [OTHER]: 100 },
      {
        meltCashuInvoice: async ({ invoice, mint }) => {
          if (mint === MINT_URL) return Result.fail(unreachable());
          const amount = Number(invoice.replace("lnbc-mock-", ""));
          return amount + FEE > 100
            ? Result.fail(insufficientFunds(amount + FEE, 100))
            : Result.succeed(meltReceipt(amount));
        },
      },
    );

    expect(await payAddress(wallet, 100, true)).toMatchObject({
      _tag: "Paid",
      receipt: { paidAmount: 97 },
    });
    expect(meltsOf(wallet)).toEqual([
      [OTHER, "lnbc-mock-100"],
      [DEFAULT, "lnbc-mock-100"],
      [OTHER, "lnbc-mock-99"],
      [OTHER, "lnbc-mock-98"],
      [OTHER, "lnbc-mock-97"],
    ]);
  });

  it("sends the most of the whole balance that any equally funded mint can", async () => {
    const wallet = chargingFees(
      { [DEFAULT]: 100, [OTHER]: 100 },
      {
        meltCashuInvoice: async ({ invoice, mint }) => {
          const amount = Number(invoice.replace("lnbc-mock-", ""));
          const needed = amount + (mint === MINT_URL ? 1 : FEE);
          return needed > 100
            ? Result.fail(insufficientFunds(needed, 100))
            : Result.succeed(meltReceipt(amount));
        },
      },
    );

    expect(await payAddress(wallet, 100, true)).toMatchObject({
      _tag: "Paid",
      receipt: { paidAmount: 99 },
    });
    expect(meltsOf(wallet).at(-1)).toEqual([DEFAULT, "lnbc-mock-99"]);
  });

  it("reports the unreachable mint, which may cover the payment, over the short one", async () => {
    const wallet = chargingFees(
      { [DEFAULT]: 200, [OTHER]: 100 },
      {
        meltCashuInvoice: async ({ mint }) =>
          Result.fail(
            mint === MINT_URL ? unreachable() : insufficientFunds(103, 100),
          ),
      },
    );

    expect(await payAddress(wallet, 100)).toEqual({ _tag: "NetworkError" });
  });

  it.each([
    { settled: "pending", answer: async () => Result.fail(pending(100)) },
    {
      settled: "unknown",
      answer: async () => {
        throw new Error("Insufficient funds");
      },
    },
  ])(
    "sends nothing more once the next mint's payment is $settled",
    async ({ answer }) => {
      const wallet = chargingFees(
        { [DEFAULT]: 100, [OTHER]: 100, [TIED]: 100 },
        {
          meltCashuInvoice: async ({ mint }) =>
            mint === FOREIGN
              ? Result.fail(insufficientFunds(103, 100))
              : answer(),
        },
      );

      await payAddress(wallet, 100, true);
      expect(wallet.linkshu.meltCashuInvoice).toHaveBeenCalledTimes(2);
      expect(fetchLnurlInvoiceForTarget).toHaveBeenCalledOnce();
    },
  );

  it("pays an invoice from the next mint, and keeps a chosen mint's failure", async () => {
    const wallet = chargingFees({ [DEFAULT]: 200, [OTHER]: 100 });

    expect(
      await wallet.commands.payLightningInvoice("lnbc-mock-100"),
    ).toMatchObject({ _tag: "Paid" });
    expect(meltsOf(wallet).map(([mint]) => mint)).toEqual([OTHER, DEFAULT]);

    wallet.linkshu.meltCashuInvoice.mockClear();
    expect(
      await wallet.commands.payLightningInvoice("lnbc-mock-100", {
        sourceMint: OTHER,
      }),
    ).toMatchObject({ _tag: "Failed", error: { key: "mintBalanceTooLow" } });
    expect(meltsOf(wallet).map(([mint]) => mint)).toEqual([OTHER]);
  });

  describe("quoting an invoice", () => {
    const invoice = makeLightningInvoice("1u");
    const costAt = (mint: MintUrl, spendable: number, fee: number) => {
      const { quote } = meltCost(100, fee, 0);
      return new MeltCost({
        quote: new MeltQuote({ ...quote, mint }),
        inputFee: NonNegativeAmount.make(0),
        maxTotal: Amount.make(100 + fee),
        spendable: NonNegativeAmount.make(spendable),
      });
    };
    /** `dust` is the part of a mint's balance not worth its own input fee. */
    const quoted = (
      balances: Record<string, number>,
      dust: Record<string, number> = {},
      fees: Record<string, number> = {},
    ) =>
      setup({
        balances,
        quoteCashuMelt: async ({ mint }) =>
          Result.succeed(
            costAt(
              MintUrl.make(mint),
              (balances[mint] ?? 0) - (dust[mint] ?? 0),
              fees[mint] ?? FEE,
            ),
          ),
      });

    it.each([
      {
        name: "the first mint that covers the fee",
        balances: { [DEFAULT]: 200, [OTHER]: 103 },
        mint: OTHER,
        asked: 1,
      },
      {
        name: "the next mint when the first is short",
        balances: { [DEFAULT]: 200, [OTHER]: 100 },
        mint: DEFAULT,
        asked: 2,
      },
      {
        name: "the next mint when the first covers the fee only with dust",
        balances: { [DEFAULT]: 200, [OTHER]: 103 },
        dust: { [OTHER]: 3 },
        mint: DEFAULT,
        asked: 2,
      },
      {
        name: "the mint missing the least when all are short",
        balances: { [DEFAULT]: 102, [OTHER]: 100 },
        mint: DEFAULT,
        asked: 2,
      },
      {
        name: "the mint missing the least, not the one holding the most",
        balances: { [DEFAULT]: 102, [OTHER]: 100 },
        fees: { [DEFAULT]: 10 },
        mint: OTHER,
        asked: 2,
      },
      {
        name: "the first of equally short mints",
        balances: { [DEFAULT]: 100, [OTHER]: 100 },
        mint: OTHER,
        asked: 2,
      },
    ])("prices it at $name", async ({ balances, dust, fees, mint, asked }) => {
      const { commands, linkshu } = quoted(balances, dust, fees);
      expect(await commands.quoteLightningInvoice(invoice)).toMatchObject({
        _tag: "Quoted",
        mint,
        fee: FEE,
      });
      expect(linkshu.quoteCashuMelt).toHaveBeenCalledTimes(asked);
    });
  });

  it("sends a contact's token from the next mint when the first one's fee would consume it", async () => {
    const wallet = chargingFees(
      { [DEFAULT]: 100, [OTHER]: 200 },
      {
        sendCashuToken: async ({ mint }) =>
          mint === FOREIGN
            ? Result.fail(
                new AmountConsumedByFee({
                  mint: OTHER,
                  amount: Amount.make(1),
                  fee: Amount.make(1),
                }),
              )
            : Result.succeed(sendReceipt),
      },
    );
    expect(
      await wallet.commands.payContact(alicePayment({ amountSat: 1 })),
    ).toMatchObject({ _tag: "Sent" });
  });

  it("sends a contact's token from the next mint, and reports the shortage when none is left", async () => {
    const wallet = chargingFees({ [DEFAULT]: 1_000, [OTHER]: 600 });
    expect(await wallet.commands.payContact(alicePayment())).toMatchObject({
      _tag: "Sent",
    });
    expect(
      wallet.linkshu.sendCashuToken.mock.calls.map(([{ mint }]) => mint),
    ).toEqual([OTHER, DEFAULT]);

    const short = chargingFees({ [DEFAULT]: 600, [OTHER]: 600 });
    expect(await short.commands.payContact(alicePayment())).toMatchObject({
      _tag: "Failed",
    });
    expect(short.linkstr.enqueueOutbox).not.toHaveBeenCalled();
  });
});
