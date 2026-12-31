import { createIdFromString } from "@linky-fit/linksync";
import {
  Amount,
  AmountConsumedByFee,
  InsufficientFunds,
  KeysetId,
  CurrencyUnit,
  IssuedClaimReport,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  OperationNotFound,
  ProofId,
  ReclaimReport,
  RestoreReport,
  SkippedKeyset,
  SendReceipt,
  TokenText,
  ValidationReport,
  TokenTransfer,
} from "@linky-fit/linkshu";
import {
  ClientId,
  EnqueueReceipt,
  OutboxJobId,
  PaymentNoticeReceipt,
  RelayUrl,
  RumorId,
  UnixSeconds,
  WrapDelivery,
  WrapId,
} from "@linky-fit/linkstr";
import { Exit, Result, Schema } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import { describe, expect, it, vi } from "vitest";
import { buildCashuToken } from "../../testing/cashuToken";
import { createSecretKey } from "../../testing/nostrKeys";
import { walletBalancesOf } from "../../testing/walletFakes";
import { NO_WRITE } from "../../lib/storeWrite";
import type { CashuTransferLifecycle } from "../linkshu/commands";
import { makeWalletOps } from "./opQueue";
import { makeMintReachability } from "./mintReachability";
import {
  makeTokensCommands,
  restoreCandidates,
  type TokensDeps,
} from "./tokens";

const MAIN_MINT_URL = "https://cashu.cz";

const MINT_URL = "https://mint.example";
const sentAt = UnixSeconds.make(1_730_000_000);
const contactNpub = nip19.npubEncode(getPublicKey(createSecretKey(2)));
const CONTACT_ID = createIdFromString<"Contact">("contact");
const tokenText = buildCashuToken({ amounts: [21], mint: MINT_URL });

const reclaimReport = (
  fields: Partial<ConstructorParameters<typeof ReclaimReport>[0]> = {},
) =>
  new ReclaimReport({
    reclaimedAmount: NonNegativeAmount.make(12),
    reclaimedProofs: [ProofId.make("p1")],
    spentProofs: [],
    unresolvedProofs: [],
    ...fields,
  });

const restoreReport = (
  fields: Partial<ConstructorParameters<typeof RestoreReport>[0]> = {},
) =>
  new RestoreReport({
    restoredAmount: NonNegativeAmount.make(0),
    restoredProofs: 0,
    scannedMints: [],
    unavailableMints: [],
    skippedKeysets: [],
    ...fields,
  });

const sendReceipt = new SendReceipt({
  operationId: OperationId.make("issued-op"),
  tokenText: TokenText.make(tokenText),
  proofs: [],
  mint: MintUrl.make(MINT_URL),
  unit: CurrencyUnit.make("sat"),
  amount: Amount.make(21),
  lockTo: null,
  changeAmount: NonNegativeAmount.make(0),
  feePaid: NonNegativeAmount.make(1),
});

const issuedTransfer = Schema.decodeUnknownSync(TokenTransfer)({
  id: "issued-op",
  kind: "send",
  status: "issued",
  tokenText,
  amount: 21,
  mint: MINT_URL,
  unit: "sat",
  error: null,
  createdAt: 1,
});

const lifecycleFake = (
  overrides: Partial<CashuTransferLifecycle> = {},
): CashuTransferLifecycle => ({
  reclaim: vi.fn(async () => reclaimReport()),
  checkIssuedClaims: vi.fn(
    async () => new IssuedClaimReport({ claimed: [], takenBack: [] }),
  ),
  forget: vi.fn(async () => Result.succeed(undefined)),
  importLegacyRows: vi.fn(),
  importOperation: vi.fn(),
  importProofs: vi.fn(),
  markExternalized: vi.fn(async () => Result.succeed(undefined)),
  markPending: vi.fn(async () => Result.succeed(undefined)),
  markIssued: vi.fn(async () => Result.succeed(undefined)),
  returnToWallet: vi.fn(),
  ...overrides,
});

const chatWrites = (): TokensDeps["chat"] => ({
  appendLocalNostrMessage: vi.fn(() => ({ id: "row-1", written: NO_WRITE })),
  updateLocalNostrMessage: vi.fn(() => NO_WRITE),
});

const setup = ({
  balances = { [MINT_URL]: 100 },
  chat = chatWrites(),
  lifecycle = lifecycleFake(),
  linkshu = {},
}: {
  balances?: Record<string, number>;
  chat?: TokensDeps["chat"];
  lifecycle?: CashuTransferLifecycle;
  linkshu?: Partial<TokensDeps["linkshu"]>;
} = {}) => {
  const ops = makeWalletOps(() => {});
  const deps = {
    cashuTransferLifecycle: lifecycle,
    checkAllCashuTokens: vi.fn(
      async () =>
        new ValidationReport({
          checkedProofs: 1,
          markedSpent: [],
          unavailableMints: [],
        }),
    ),
    checkCashuTransfer: vi.fn<TokensDeps["linkshu"]["checkCashuTransfer"]>(),
    readWalletBalances: vi.fn(async () => walletBalancesOf(balances)),
    reclaimCashuTokens: vi.fn<TokensDeps["linkshu"]["reclaimCashuTokens"]>(
      async () => ({ restore: null, reclaim: reclaimReport() }),
    ),
    restoreCashuTokens: vi.fn<TokensDeps["linkshu"]["restoreCashuTokens"]>(
      async () => ({ restore: restoreReport(), reclaim: reclaimReport() }),
    ),
    sendCashuToken: vi.fn<TokensDeps["linkshu"]["sendCashuToken"]>(async () =>
      Result.succeed(sendReceipt),
    ),
    ...linkshu,
  };
  const linkstr = {
    fetchPeerPreferences: vi.fn<TokensDeps["linkstr"]["fetchPeerPreferences"]>(
      async () =>
        Exit.succeed({
          dmRelays: [RelayUrl.make("wss://inbox.example")],
          satMints: null,
        }),
    ),
    enqueueOutbox: vi.fn<TokensDeps["linkstr"]["enqueueOutbox"]>(
      async (input) =>
        Exit.succeed(
          new EnqueueReceipt({
            jobId: OutboxJobId.make("job-1"),
            ref: input.ref,
            rumorId: RumorId.make("12".repeat(32)),
            clientId: input.op.draft.clientId ?? ClientId.make("client"),
            sentAt,
          }),
        ),
    ),
    sendPaymentNotice: vi.fn<TokensDeps["linkstr"]["sendPaymentNotice"]>(
      async (draft) =>
        Exit.succeed(
          new PaymentNoticeReceipt({
            rumorId: RumorId.make("34".repeat(32)),
            clientId: draft.clientId ?? ClientId.make("notice"),
            sentAt,
            recipientCopy: new WrapDelivery({
              wrapId: WrapId.make("cc".repeat(32)),
              acceptedBy: [RelayUrl.make("wss://relay.example")],
              rejectedBy: [],
            }),
          }),
        ),
    ),
  };
  const logPaymentEvent = vi.fn<TokensDeps["logPaymentEvent"]>();
  const commands = makeTokensCommands({
    allowTestMints: true,
    chat,
    defaultMint: MINT_URL,
    currentNpub: nip19.npubEncode(getPublicKey(createSecretKey(1))),
    isOnline: () => true,
    linkshu: deps,
    linkstr,
    logPaymentEvent,
    mintReachability: makeMintReachability(),
    ops,
  });
  return { commands, linkshu: deps, linkstr, logPaymentEvent, ops };
};

describe("restoreCandidates", () => {
  it("skips deleted mints but never the production or default mint", () => {
    expect(
      restoreCandidates({
        allowTestMints: true,
        defaultMint: "https://kashu.me",
        isMintDeleted: () => true,
        knownMints: ["https://mint-a.example", "https://kashu.me"],
        mainMintUrl: MAIN_MINT_URL,
      }),
    ).toEqual(["https://kashu.me", MintUrl.make(MAIN_MINT_URL)]);
  });
});

describe("recoverTokens", () => {
  const mints = [MintUrl.make("https://mint-a.example")];

  it("reports a restore incomplete when a mint could not be scanned", async () => {
    const { commands } = setup({
      linkshu: {
        restoreCashuTokens: async () => ({
          restore: restoreReport({
            unavailableMints: [MintUrl.make(MAIN_MINT_URL)],
          }),
          reclaim: reclaimReport({
            reclaimedAmount: NonNegativeAmount.make(0),
          }),
        }),
      },
    });

    expect(
      await commands.recoverTokens({
        mode: "missing",
        mints,
        onProgress: () => {},
        recoverEnvelopes: async () => {},
      }),
    ).toMatchObject({
      _tag: "Restored",
      incomplete: true,
      keysetsSkipped: false,
    });
  });

  it("tells skipped keysets apart from an incomplete scan", async () => {
    const { commands } = setup({
      linkshu: {
        restoreCashuTokens: async () => ({
          restore: restoreReport({
            scannedMints: mints,
            skippedKeysets: [
              new SkippedKeyset({
                mint: MintUrl.make("https://mint-a.example"),
                keysetId: KeysetId.make("009a1f293253e41f"),
                detail: "Keyset verification failed",
              }),
            ],
          }),
          reclaim: reclaimReport(),
        }),
      },
    });

    expect(
      await commands.recoverTokens({
        mode: "missing",
        mints,
        onProgress: () => {},
        recoverEnvelopes: async () => {},
      }),
    ).toMatchObject({
      _tag: "Restored",
      incomplete: false,
      keysetsSkipped: true,
    });
  });
});

describe("issueToken", () => {
  it("never funds a replacement if the original token could not be returned", async () => {
    const { commands, linkshu } = setup({
      lifecycle: lifecycleFake({
        returnToWallet: async () =>
          Result.fail(
            new OperationNotFound({ operationId: issuedTransfer.id }),
          ),
      }),
    });
    const outcome = await commands.issueToken({
      amountSat: 16,
      replace: issuedTransfer,
    });
    expect(outcome._tag).toBe("Failed");
    expect(linkshu.sendCashuToken).not.toHaveBeenCalled();
  });

  it("records the fee the mint took for the token", async () => {
    const { commands, logPaymentEvent } = setup();

    await commands.issueToken({ amountSat: 21, memo: null });

    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 21, fee: 1 }),
    );
  });
});

describe("sendIssuedToken", () => {
  const transfer = issuedTransfer;
  const contact = { id: CONTACT_ID, npub: contactNpub };

  it("reserves an issued token and keeps it pending until recipient acknowledgment", async () => {
    const order: string[] = [];
    const lifecycle = lifecycleFake({
      markPending: vi.fn(async () => {
        order.push("pending");
        return Result.succeed(undefined);
      }),
    });
    const writes = chatWrites();
    const { commands, linkstr, logPaymentEvent } = setup({
      chat: writes,
      lifecycle,
    });
    linkstr.enqueueOutbox.mockImplementationOnce(async (input) => {
      order.push("enqueue");
      return Exit.succeed(
        new EnqueueReceipt({
          jobId: OutboxJobId.make("job-1"),
          ref: input.ref,
          rumorId: RumorId.make("12".repeat(32)),
          clientId: input.op.draft.clientId ?? ClientId.make("client"),
          sentAt,
        }),
      );
    });
    const outcome = await commands.sendIssuedToken({
      transfer,
      contact,
    });

    expect(outcome).toEqual({ _tag: "Queued" });
    expect(order).toEqual(["pending", "enqueue"]);
    expect(lifecycle.forget).not.toHaveBeenCalled();
    expect(writes.updateLocalNostrMessage).toHaveBeenCalledWith(
      "row-1",
      expect.objectContaining({ createdAtSec: sentAt }),
    );
    expect(linkstr.sendPaymentNotice).toHaveBeenCalledOnce();
    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "publish",
        details: {
          issuedToken: transfer.tokenText,
          deliveryClientId: expect.any(String),
        },
      }),
    );
  });

  it("restores the issued token when the pending message cannot be saved", async () => {
    const lifecycle = lifecycleFake();
    const chat = chatWrites();
    vi.mocked(chat.appendLocalNostrMessage).mockReturnValue({
      id: "row-1",
      written: Promise.resolve({ ok: false, error: "write failed" }),
    });
    const { commands, linkstr } = setup({ chat, lifecycle });
    expect(await commands.sendIssuedToken({ transfer, contact })).toMatchObject(
      { _tag: "Failed" },
    );
    expect(linkstr.enqueueOutbox).not.toHaveBeenCalled();
    expect(lifecycle.markIssued).toHaveBeenCalledWith(transfer.id);
  });

  it("sends nothing if the token could not be reserved", async () => {
    const { commands, linkstr } = setup({
      lifecycle: lifecycleFake({
        markPending: vi.fn(async () =>
          Result.fail(
            new OperationNotFound({ operationId: OperationId.make("x") }),
          ),
        ),
      }),
    });

    expect(await commands.sendIssuedToken({ transfer, contact })).toMatchObject(
      { _tag: "Failed" },
    );
    expect(linkstr.enqueueOutbox).not.toHaveBeenCalled();
  });
});

describe("issueToken", () => {
  const other = MintUrl.make("https://other.example");

  it.each([
    new InsufficientFunds({
      mint: other,
      required: Amount.make(21),
      available: NonNegativeAmount.make(21),
    }),
    new AmountConsumedByFee({
      mint: other,
      amount: Amount.make(21),
      fee: Amount.make(21),
    }),
  ])("issues from the next mint after $_tag at the first", async (failure) => {
    const { commands, linkshu } = setup({
      balances: { [MINT_URL]: 100, [other]: 21 },
      linkshu: {
        sendCashuToken: vi.fn<TokensDeps["linkshu"]["sendCashuToken"]>(
          async ({ mint }) =>
            mint === other ? Result.fail(failure) : Result.succeed(sendReceipt),
        ),
      },
    });

    // The default mint is spent from last, so the other one is tried first.
    expect(
      await commands.issueToken({ amountSat: 21, memo: null }),
    ).toMatchObject({ _tag: "Issued" });
    expect(
      vi.mocked(linkshu.sendCashuToken).mock.calls.map(([{ mint }]) => mint),
    ).toEqual([other, MINT_URL]);
  });
});
