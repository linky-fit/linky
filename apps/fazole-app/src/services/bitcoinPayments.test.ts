import {
  Amount,
  Bolt11Invoice,
  DecodedToken,
  encodeToken,
  Inspector,
  linkshuServices,
  MintUnreachable,
  MintUrl,
  OperationId,
  QuoteId,
  ReceiveReceipt,
  TokenAlreadyKnown,
  Topup,
  TopupQuote,
  TopupReceipt,
  type TopupHandle,
} from "@linky-fit/linkshu";
import {
  CashuTokenText,
  ChatMessageReceived,
  RumorId,
  TextBody,
  TokenBody,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { Effect, Layer, ManagedRuntime, Result, Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCashuRequest, CzkAmount, Sats, type Payment } from "../domain";
import type { Ledger } from "../storage/ledger";
import { updatePayment } from "../storage/transactions";
import { createBitcoinPayments } from "./bitcoinPayments";
import {
  fakeNostr,
  scriptedReceive,
  setup,
  testMint as mint,
} from "./testing/fakes";
import type { Wallet } from "./wallet";

const tokenOf = (
  amount: number,
  tokenMint = mint,
  memo: string | null = null,
) =>
  encodeToken(
    Schema.decodeUnknownSync(DecodedToken)({
      mint: tokenMint,
      unit: "sat",
      memo,
      proofs: [
        {
          id: "00ad268c4d1f5826",
          amount,
          secret: `secret-${amount}`,
          C: "02".padEnd(66, "a"),
        },
      ],
    }),
  );

const receipt = (amount: number, operationId = "receive-1") =>
  Schema.decodeUnknownSync(ReceiveReceipt)({
    operationId,
    tokenText: tokenOf(amount),
    mint,
    unit: "sat",
    amount,
  });

const payer = makeIdentity().pubkey;

const chatMessage = (body: ChatMessageReceived["body"]) =>
  new ChatMessageReceived({
    messageId: RumorId.make("ab".repeat(32)),
    from: payer,
    body,
    replyTo: null,
    root: null,
    editOf: null,
    clientId: null,
    sentAt: UnixSeconds.make(1_700_000_000),
  });

/**
 * What Linky sends when its user pays a contact from the chat: the bare
 * token as a NIP-17 chat token, the user's note in the token memo.
 */
const directPayment = (amount: number, note: string) =>
  chatMessage(
    new TokenBody({
      token: CashuTokenText.make(tokenOf(amount, mint, note)),
    }),
  );

/** The NUT-18 payload a wallet sends for the request `id`. */
const nut18Payload = (id: string, amount = 100, payloadMint = mint) =>
  chatMessage(
    new TextBody({
      text: JSON.stringify({
        id,
        mint: payloadMint,
        unit: "sat",
        proofs: [{ id: "00ad268c4d1f5826", amount, secret: "s", C: "02" }],
      }),
    }),
  );

/** A pending 25 Kč payment whose Bitcoin leg asks `sats` at the local mint. */
const pendingBitcoinPayment = async (ledger: Ledger, sats = 100) => {
  const payment = await ledger.createPayment(CzkAmount.make(2_500));
  await ledger.attachBitcoinLeg(payment, {
    sats: Sats.make(sats),
    czkPerBtc: 2_500_000,
    mintUrl: mint,
    quoteId: `quote-${payment.id}`,
    invoice: "lnbc1fake",
    paymentRequest: buildCashuRequest({
      sats: Sats.make(sats),
      mintUrl: mint,
      deviceNprofile: "nprofile1test",
      paymentId: payment.id,
    }),
  });
  return payment.id;
};

const paymentsOf = (
  ledger: Ledger,
  wallet: Wallet,
  czkPerBtc: () => Promise<number | null>,
  mintUrl = mint,
  whenHydrated = async () => {},
) => {
  const fake = fakeNostr();
  const payments = createBitcoinPayments({
    ledger,
    nostr: fake.nostr,
    wallet,
    czkPerBtc,
    mintUrl: async () => mintUrl,
    shopName: async () => "Kavárna",
    whenHydrated,
  });
  return { payments, fake };
};

const receiveId = OperationId.make("receive-1");

afterEach(() => {
  vi.restoreAllMocks();
});

/** The wallet, whose only topup is `quote-1`: its creation waits for `beforeQuote`, and `result` is how it ends. */
const walletWithTopup = (
  { account, wallet }: ReturnType<typeof setup>,
  {
    beforeQuote,
    result,
  }: {
    readonly beforeQuote?: () => Promise<void>;
    readonly result: TopupHandle["result"];
  },
): Wallet => ({
  ...wallet,
  runtime: ManagedRuntime.make(
    Layer.merge(
      linkshuServices({ bip39Seed: account.cashuSeed }).pipe(
        Layer.provideMerge(Inspector.disabled),
      ),
      Layer.succeed(Topup, {
        start: (draft) =>
          Effect.promise(async () => beforeQuote?.()).pipe(
            Effect.as({
              quote: new TopupQuote({
                quoteId: QuoteId.make("quote-1"),
                mint: draft.mint,
                amount: draft.amount,
                invoice: Bolt11Invoice.make("lnbc1fake"),
                expiresAt: null,
                locked: true,
              }),
              result,
            }),
          ),
        adopt: () => Effect.die("unused"),
        resumePending: () => Effect.succeed([]),
      }),
    ),
  ),
});

describe("BitcoinPayments.request", () => {
  it("leaves a payment a token paid while its quote was being created paid", async () => {
    const shop = setup();
    const { ledger } = shop;
    const { id } = await ledger.createPayment(CzkAmount.make(2_500));
    const wallet = walletWithTopup(shop, {
      beforeQuote: async () => {
        const pending = await ledger.payment(id);
        if (!pending) throw new Error("no payment");
        await ledger.completePayment(pending, {
          cashuReceive: { operationId: "receive-1", sats: 1_000 },
        });
      },
      result: Effect.never,
    });
    const { payments } = paymentsOf(ledger, wallet, async () => 2_500_000);
    expect(await payments.request(id)).toBeNull();
    expect(await ledger.payment(id)).toMatchObject({
      status: "paid",
      bitcoin: null,
      cashuReceive: { operationId: "receive-1" },
    });
    await wallet.runtime.dispose();
  });
});

describe("a Lightning payment minted before the account hydrates", () => {
  const minted = new TopupReceipt({
    operationId: OperationId.make("topup-1"),
    tokenText: Schema.decodeUnknownSync(TopupReceipt.fields.tokenText)(
      tokenOf(1_000),
    ),
    mint: MintUrl.make(mint),
    amount: Amount.make(1_000),
    quoteId: QuoteId.make("quote-1"),
  });

  /** Long enough for a write that must not happen to show. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

  /** Asks for a payment of `ageSec` on a device no Evolu relay has answered, and mints its quote. */
  const mintBeforeHydration = async (ageSec = 0) => {
    const shop = setup();
    const { ledger, repositories } = shop;
    const wallet = walletWithTopup(shop, { result: Effect.succeed(minted) });
    let hydrate = () => {};
    const hydrated = new Promise<void>((resolve) => {
      hydrate = resolve;
    });
    const { payments } = paymentsOf(
      ledger,
      wallet,
      async () => 2_500_000,
      mint,
      () => hydrated,
    );
    const created = await ledger.createPayment(CzkAmount.make(2_500));
    const sync = (payment: Payment) =>
      Effect.runPromise(updatePayment(repositories.transactions, payment));
    await sync({ ...created, createdAtSec: created.createdAtSec - ageSec });
    await payments.request(created.id);
    const payment = async () => {
      const current = await ledger.payment(created.id);
      if (!current) throw new Error("no payment");
      return current;
    };
    const receipts = async () => (await ledger.records()).receipts;
    return { id: created.id, payment, receipts, sync, hydrate };
  };

  it("pays its payment at once, and only once", async () => {
    const { payment, receipts, hydrate } = await mintBeforeHydration();
    await expect.poll(payment).toMatchObject({
      status: "paid",
      method: "lightning",
    });
    const paid = await payment();
    hydrate();
    await settled();
    expect(await payment()).toEqual(paid);
    expect(await receipts()).toEqual([]);
  });

  it("is kept as a receipt when a settlement from another device wins the sync", async () => {
    const { id, payment, receipts, sync, hydrate } =
      await mintBeforeHydration();
    await expect.poll(payment).toMatchObject({ status: "paid" });
    await sync({ ...(await payment()), method: "bank" });
    expect(await receipts()).toEqual([]);
    hydrate();
    await expect
      .poll(receipts)
      .toMatchObject([{ method: "lightning", sats: 1_000, paymentId: id }]);
    expect((await payment()).method).toBe("bank");
  });

  it("waits with a payment from before the app opened, which another device may have settled", async () => {
    const { id, payment, receipts, sync, hydrate } =
      await mintBeforeHydration(60);
    await settled();
    expect((await payment()).status).toBe("pending");
    await sync({ ...(await payment()), status: "paid", method: "bank" });
    hydrate();
    await expect
      .poll(receipts)
      .toMatchObject([{ method: "lightning", paymentId: id }]);
    expect((await payment()).method).toBe("bank");
  });
});

describe("tokens sent to the account", () => {
  const withHandler = async (
    answer: Parameters<typeof scriptedReceive>[1],
    overrides: Partial<Wallet> = {},
  ) => {
    const { ledger, wallet } = setup();
    const scripted = scriptedReceive(wallet, answer, overrides);
    const { fake } = paymentsOf(ledger, scripted.wallet, async () => 2_500_000);
    const [handler] = fake.inbox;
    if (!handler) throw new Error("no inbox handler");
    const id = await pendingBitcoinPayment(ledger);
    return { ledger, wallet, handler, calls: scripted.calls, id };
  };

  it("pays the payment a NUT-18 payload names once the sats it brought in cover the request, and remembers who sent it", async () => {
    const { ledger, handler, id } = await withHandler(() =>
      Result.succeed(receipt(100)),
    );
    await handler(nut18Payload(id, 101), "live");
    expect(await ledger.payment(id)).toMatchObject({
      status: "paid",
      method: "cashu",
      cashuReceive: { operationId: "receive-1", sats: 100 },
      payerPubkey: payer,
    });
    expect((await ledger.records()).receipts).toEqual([]);
  });

  it("keeps a payload whose sats, net of the mint's fee, fall short of its request as a direct transfer", async () => {
    const { ledger, handler, id } = await withHandler(() =>
      Result.succeed(receipt(99)),
    );
    await handler(nut18Payload(id), "live");
    expect((await ledger.payment(id))?.status).toBe("pending");
    expect((await ledger.records()).directTransfers).toMatchObject([
      { sats: 99, payerPubkey: payer },
    ]);
  });

  it("records a payment Linky sends from the chat as a direct transfer from its sender, with their note and its CZK rate", async () => {
    const { ledger, handler, calls, id } = await withHandler(() =>
      Result.succeed(receipt(299)),
    );
    await handler(directPayment(300, "Za kávu\na dort"), "live");
    expect(calls).toEqual([tokenOf(300, mint, "Za kávu\na dort")]);
    const { payments, receipts, directTransfers } = await ledger.records();
    expect(payments.find((payment) => payment.id === id)?.status).toBe(
      "pending",
    );
    expect(receipts).toEqual([]);
    expect(directTransfers).toEqual([
      {
        id: expect.any(String),
        sats: 299,
        czkPerBtc: 2_500_000,
        receivedAtSec: expect.any(Number),
        operationId: "receive-1",
        mintUrl: mint,
        payerPubkey: payer,
        note: "Za kávu a dort",
        hiddenAtSec: null,
      },
    ]);
  });

  it("records a direct transfer once when the inbox replays it", async () => {
    const { ledger, handler } = await withHandler(
      () => Result.fail(new TokenAlreadyKnown({ operationId: receiveId })),
      { isReceived: async (operationId) => operationId === "receive-1" },
    );
    await handler(directPayment(300, "Za kávu"), "backfill");
    await handler(directPayment(300, "Za kávu"), "backfill");
    expect((await ledger.records()).directTransfers).toMatchObject([
      { operationId: "receive-1", sats: 300, note: "Za kávu" },
    ]);
  });

  it("records a payload for a paid payment as paying it again", async () => {
    const { ledger, handler, id } = await withHandler(() =>
      Result.succeed(receipt(100, "receive-2")),
    );
    const paid = await ledger.payment(id);
    if (!paid) throw new Error("no payment");
    await ledger.completePayment(paid, "lightning");
    await handler(nut18Payload(id), "live");
    expect((await ledger.records()).receipts).toMatchObject([
      { method: "cashu", sats: 100, paymentId: id },
    ]);
  });

  it("pays the payment a replayed payload was received for before a reload", async () => {
    const { ledger, handler, id } = await withHandler(
      () => Result.fail(new TokenAlreadyKnown({ operationId: receiveId })),
      { isReceived: async (operationId) => operationId === "receive-1" },
    );
    await handler(nut18Payload(id), "backfill");
    expect(await ledger.payment(id)).toMatchObject({
      status: "paid",
      method: "cashu",
      cashuReceive: { operationId: "receive-1", sats: 100 },
    });
  });

  it("never pays a second payment with a replayed payload", async () => {
    const { ledger, handler, id } = await withHandler(
      () => Result.fail(new TokenAlreadyKnown({ operationId: receiveId })),
      { isReceived: async () => true },
    );
    const earlier = await ledger.payment(
      await pendingBitcoinPayment(ledger, 120),
    );
    if (!earlier) throw new Error("no payment");
    await ledger.completePayment(earlier, {
      cashuReceive: { operationId: "receive-1", sats: 120 },
    });
    await handler(nut18Payload(id), "backfill");
    expect((await ledger.payment(id))?.status).toBe("pending");
  });

  it("never pays a payment with a token the wallet did not receive", async () => {
    const { ledger, handler, id } = await withHandler(
      () => Result.fail(new TokenAlreadyKnown({ operationId: receiveId })),
      { isReceived: async () => false },
    );
    await handler(nut18Payload(id), "backfill");
    expect((await ledger.payment(id))?.status).toBe("pending");
  });

  it("leaves a token for the next session while its mint is unreachable", async () => {
    const { ledger, handler, id } = await withHandler(() =>
      Result.fail(
        new MintUnreachable({ mint: MintUrl.make(mint), detail: null }),
      ),
    );
    await expect(handler(nut18Payload(id), "live")).rejects.toMatchObject({
      _tag: "MintUnreachable",
    });
    expect((await ledger.payment(id))?.status).toBe("pending");
  });
});
