import {
  Amount,
  InsufficientFunds,
  MintUrl,
  NonNegativeAmount,
  PaymentFailed,
  OperationId,
  ProofId,
  QuoteId,
} from "@linky-fit/linkshu";
import { Result } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  autoswapEstimateOf,
  autoswapReceiptOf,
  walletBalancesOf,
} from "../../testing/walletFakes";
import type { LinkshuCommands } from "../linkshu/commands";
import {
  makeMoveFundsCommands,
  type ConfirmedMintMove,
  type MintMove,
} from "./moveFunds";
import { makeWalletOps } from "./opQueue";

const TARGET = "https://cashu.cz";
const FOREIGN_STORED = "https://Foreign.Example";

type FakeLinkshu = Pick<
  LinkshuCommands,
  | "autoswapCashu"
  | "estimateAutoswapCashu"
  | "readWalletBalances"
  | "resolveAutoswapSource"
>;

const setup = ({
  balances = { [TARGET]: 10, [FOREIGN_STORED]: 80 },
  defaultMint = TARGET,
  trustsMint = () => true,
  autoswapCashu = vi.fn<FakeLinkshu["autoswapCashu"]>(async (move) =>
    Result.succeed(autoswapReceiptOf(move)),
  ),
  resolveAutoswapSource = vi.fn<FakeLinkshu["resolveAutoswapSource"]>(
    async (mint) =>
      mint === "https://foreign.example" ? FOREIGN_STORED : mint,
  ),
}: {
  balances?: Record<string, number>;
  defaultMint?: string | null;
  trustsMint?: (mint: string) => boolean;
  autoswapCashu?: FakeLinkshu["autoswapCashu"];
  resolveAutoswapSource?: FakeLinkshu["resolveAutoswapSource"];
} = {}) => {
  const linkshu = {
    autoswapCashu: vi.fn(autoswapCashu),
    estimateAutoswapCashu: vi.fn<FakeLinkshu["estimateAutoswapCashu"]>(
      async (move) => Result.succeed(autoswapEstimateOf(move)),
    ),
    readWalletBalances: vi.fn<FakeLinkshu["readWalletBalances"]>(async () =>
      walletBalancesOf(balances),
    ),
    resolveAutoswapSource: vi.fn(resolveAutoswapSource),
  };
  const ops = makeWalletOps(() => {});
  const rememberSeenMint = vi.fn();
  const commands = makeMoveFundsCommands({
    allowTestMints: true,
    defaultMint,
    trustsMint,
    linkshu,
    ops,
    rememberSeenMint,
  });
  return { commands, linkshu, ops, rememberSeenMint };
};

const paymentFailedAt = (mint: string) =>
  new PaymentFailed({
    mint: MintUrl.make(mint),
    quoteId: QuoteId.make("quote"),
    detail: null,
  });

describe("swapReceipt", () => {
  const receipt = {
    id: OperationId.make("receive-1"),
    contactId: null,
    amount: 53,
    unit: "sat",
    mint: "https://issuer.example",
    proofIds: [ProofId.make("payment-proof")],
  };
  it("queues behind the receive and spends only its proofs within the received amount", async () => {
    const { commands, ops, linkshu } = setup({
      trustsMint: (mint) => mint === TARGET,
    });
    let queued: ReturnType<typeof commands.swapReceipt> | undefined;
    await ops.runQueuedTask(async () => {
      queued = commands.swapReceipt(receipt, TARGET, async () => true);
      expect(linkshu.autoswapCashu).not.toHaveBeenCalled();
    });
    expect(await queued).toMatchObject({ _tag: "Moved" });
    expect(linkshu.autoswapCashu).toHaveBeenCalledWith({
      sourceMint: receipt.mint,
      targetMint: TARGET,
      sourceProofIds: receipt.proofIds,
      sourceOperationId: receipt.id,
      maxFromSourceSat: receipt.amount,
    });
  });
  it("skips a cancelled rule, a newly trusted source and an unavailable target", async () => {
    const trusted = new Set([TARGET]);
    const { commands, linkshu } = setup({
      trustsMint: (mint) => trusted.has(mint),
    });
    await commands.swapReceipt(receipt, TARGET, async () => false);
    trusted.add(receipt.mint);
    await commands.swapReceipt(receipt, TARGET, async () => true);
    trusted.clear();
    await commands.swapReceipt(receipt, TARGET, async () => true);
    expect(linkshu.autoswapCashu).not.toHaveBeenCalled();
  });
});

describe("estimateMintMove", () => {
  it("claims from the spelling the estimate priced, even after balances shift", async () => {
    const resolveAutoswapSource = vi
      .fn<FakeLinkshu["resolveAutoswapSource"]>()
      .mockResolvedValueOnce("https://Mint.Example.com")
      .mockResolvedValueOnce("https://MINT.example.com");
    const { commands, linkshu } = setup({ resolveAutoswapSource });
    const move: MintMove = {
      sourceMint: "https://mint.example.com",
      targetMint: TARGET,
    };

    const estimate = await commands.estimateMintMove(move);
    if (estimate._tag !== "Estimated") throw new Error("estimate failed");
    await commands.moveMintFunds({
      ...move,
      sourceMint: estimate.estimate.sourceMint,
    });

    expect(linkshu.resolveAutoswapSource).toHaveBeenCalledTimes(1);
    expect(linkshu.estimateAutoswapCashu).toHaveBeenCalledWith({
      ...move,
      sourceMint: "https://Mint.Example.com",
    });
    expect(linkshu.autoswapCashu).toHaveBeenCalledWith({
      ...move,
      sourceMint: "https://Mint.Example.com",
    });
  });
});

describe("moveMintFunds", () => {
  const move = { sourceMint: FOREIGN_STORED, targetMint: TARGET };

  it("moves once the queue admits it and remembers the target mint", async () => {
    const { commands, rememberSeenMint } = setup();
    const onStarted = vi.fn();

    const outcome = await commands.moveMintFunds(move, { onStarted });

    expect(outcome).toEqual({
      _tag: "Moved",
      receipt: autoswapReceiptOf(move),
    });
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(rememberSeenMint).toHaveBeenCalledWith(TARGET);
  });

  it("counts a melt that paid the target as moved, its claim pending", async () => {
    const { commands } = setup({
      autoswapCashu: async () => Result.fail(paymentFailedAt(TARGET)),
    });
    expect(await commands.moveMintFunds(move)).toEqual({
      _tag: "ClaimPending",
    });
  });
});

describe("meltToDefaultMint", () => {
  it("sweeps the largest other mint under the spelling linkshu stored", async () => {
    const { commands, linkshu } = setup();

    expect(await commands.meltToDefaultMint()).toEqual({
      _tag: "Moved",
      movedAmount: 50,
      targetMint: TARGET,
    });
    expect(linkshu.resolveAutoswapSource).toHaveBeenCalledTimes(1);
    expect(linkshu.autoswapCashu).toHaveBeenCalledWith({
      sourceMint: FOREIGN_STORED,
      targetMint: TARGET,
    });
  });
});

describe("moveConfirmedMintFunds", () => {
  const sweep: ConfirmedMintMove = {
    sourceMint: "https://foreign.example",
    targetMint: TARGET,
    sourceBalance: 80,
    maxFromSource: 80,
  };
  const offer: ConfirmedMintMove = { ...sweep, targetBalance: 10 };

  it("leaves a credit landing between the check and the claim at the source", async () => {
    // linkshu selects the source's proofs after the check, by when 20 sat arrived.
    const sourceAtSelection = 100;
    const { commands } = setup({
      autoswapCashu: async (move) =>
        Result.succeed(
          autoswapReceiptOf({
            ...move,
            movedAmount: Math.min(
              sourceAtSelection,
              move.maxFromSourceSat ?? sourceAtSelection,
            ),
          }),
        ),
    });

    const outcome = await commands.moveConfirmedMintFunds(sweep);

    expect(outcome).toMatchObject({
      _tag: "Moved",
      receipt: { movedAmount: sweep.sourceBalance },
    });
  });

  it("asks again when fresh fees would take more than the confirmed total", async () => {
    // linkshu refuses an attempt priced above maxFromSource before its melt.
    const { commands, linkshu } = setup({
      autoswapCashu: async () =>
        Result.fail(
          new InsufficientFunds({
            mint: MintUrl.make(FOREIGN_STORED),
            required: Amount.make(29),
            available: NonNegativeAmount.make(28),
          }),
        ),
    });

    expect(
      await commands.moveConfirmedMintFunds({
        ...sweep,
        amountSat: 25,
        maxFromSource: 28,
      }),
    ).toMatchObject({ _tag: "Changed" });
    expect(linkshu.autoswapCashu).toHaveBeenCalledWith(
      expect.objectContaining({ amountSat: 25, maxFromSourceSat: 28 }),
    );
  });

  it("asks again over the balances now stored instead of moving for a sweep whose source balance changed", async () => {
    const balances = { [FOREIGN_STORED]: 79 };
    const { commands, linkshu } = setup({ balances });
    const onStarted = vi.fn();

    expect(await commands.moveConfirmedMintFunds(sweep, { onStarted })).toEqual(
      {
        _tag: "Changed",
        balances: walletBalancesOf(balances),
      },
    );
    expect(onStarted).not.toHaveBeenCalled();
    expect(linkshu.autoswapCashu).not.toHaveBeenCalled();
  });

  it("asks again when the default mint changed since the offer", async () => {
    const { commands, linkshu } = setup({
      defaultMint: "https://other-default.example",
    });

    expect(await commands.moveConfirmedMintFunds(offer)).toMatchObject({
      _tag: "Changed",
    });
    expect(linkshu.autoswapCashu).not.toHaveBeenCalled();
  });

  it("rechecks a default-mint offer against trusted balances only", async () => {
    const { commands, linkshu } = setup();
    linkshu.readWalletBalances.mockImplementation(async (options) =>
      walletBalancesOf({
        [TARGET]: 10,
        [FOREIGN_STORED]: 80,
        ...(options?.includeUntrusted ? { "https://new.example": 500 } : {}),
      }),
    );
    expect(await commands.moveConfirmedMintFunds(offer)).toMatchObject({
      _tag: "Moved",
    });
  });

  it("moves once for a double confirmation", async () => {
    const { commands, linkshu } = setup();

    const outcomes = await Promise.all([
      commands.moveConfirmedMintFunds(offer),
      commands.moveConfirmedMintFunds(offer),
    ]);

    expect(outcomes.map((outcome) => outcome._tag).sort()).toEqual([
      "Busy",
      "Moved",
    ]);
    expect(linkshu.autoswapCashu).toHaveBeenCalledTimes(1);
  });
});
