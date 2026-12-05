import {
  Amount,
  InsufficientFunds,
  MaxTotalExceeded,
  MintUnreachable,
  MintUrl,
  NonNegativeAmount,
  PaymentFailed,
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
  autoswapCashu?: FakeLinkshu["autoswapCashu"];
  resolveAutoswapSource?: FakeLinkshu["resolveAutoswapSource"];
} = {}) => {
  const linkshu = {
    autoswapCashu: vi.fn(autoswapCashu),
    estimateAutoswapCashu: vi.fn<FakeLinkshu["estimateAutoswapCashu"]>(
      async (move) => Result.succeed(autoswapEstimateOf(move)),
    ),
    readWalletBalances: vi.fn(async () => walletBalancesOf(balances)),
    resolveAutoswapSource: vi.fn(resolveAutoswapSource),
  };
  const ops = makeWalletOps(() => {});
  const rememberSeenMint = vi.fn();
  const commands = makeMoveFundsCommands({
    allowTestMints: true,
    defaultMint,
    linkshu,
    mainMintUrl: "https://cashu.cz",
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

  it("asks linkshu for the exact estimate only when told to", async () => {
    const { commands, linkshu } = setup();
    const move = { sourceMint: FOREIGN_STORED, targetMint: TARGET };

    await commands.estimateMintMove(move);
    await commands.estimateMintMove(move, { exact: true });

    expect(linkshu.estimateAutoswapCashu.mock.calls).toEqual([
      [move],
      [{ ...move, exact: true }],
    ]);
  });

  it("reports a failed estimate with its detail", async () => {
    const { commands, linkshu } = setup();
    linkshu.estimateAutoswapCashu.mockRejectedValueOnce(new Error("offline"));

    expect(
      await commands.estimateMintMove({
        sourceMint: FOREIGN_STORED,
        targetMint: TARGET,
      }),
    ).toEqual({ _tag: "Failed", detail: "offline" });
  });

  it("tells a source that cannot pay the move and its fees apart", async () => {
    const { commands, linkshu } = setup();
    linkshu.estimateAutoswapCashu.mockResolvedValueOnce(
      Result.fail(
        new InsufficientFunds({
          mint: MintUrl.make(FOREIGN_STORED),
          required: Amount.make(2),
          available: NonNegativeAmount.make(1),
        }),
      ),
    );

    expect(
      await commands.estimateMintMove({
        sourceMint: FOREIGN_STORED,
        targetMint: TARGET,
      }),
    ).toMatchObject({ _tag: "Insufficient" });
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

  it("fails on any other error", async () => {
    const { commands } = setup({
      autoswapCashu: async () =>
        Result.fail(paymentFailedAt("https://other.example")),
    });
    expect(await commands.moveMintFunds(move)).toEqual({
      _tag: "Failed",
      detail: expect.any(String),
    });
  });

  it("reports a melt that refused its maximum total in fixed words", async () => {
    const { commands } = setup({
      autoswapCashu: async () =>
        Result.fail(
          new MaxTotalExceeded({
            mint: MintUrl.make(FOREIGN_STORED),
            total: Amount.make(29),
            maxTotal: Amount.make(28),
          }),
        ),
    });
    expect(await commands.moveMintFunds(move)).toEqual({
      _tag: "Failed",
      detail: "The payment now costs more than confirmed; nothing was sent",
    });
  });

  it("drops a move started while another wallet operation runs", async () => {
    const { commands, linkshu, ops } = setup();
    let finish = () => {};
    const running = ops.runQueuedTask(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );

    expect(await commands.moveMintFunds(move)).toEqual({ _tag: "Busy" });
    expect(linkshu.autoswapCashu).not.toHaveBeenCalled();
    finish();
    await running;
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

  it("reports the swept balance while the claim is pending", async () => {
    const { commands } = setup({
      autoswapCashu: async () => Result.fail(paymentFailedAt(TARGET)),
    });
    expect(await commands.meltToDefaultMint()).toEqual({
      _tag: "ClaimPending",
      amount: 80,
    });
  });

  it("is unavailable while no other mint holds funds", async () => {
    const { commands, linkshu } = setup({ balances: { [TARGET]: 10 } });
    expect(await commands.meltToDefaultMint()).toEqual({
      _tag: "Unavailable",
    });
    expect(linkshu.autoswapCashu).not.toHaveBeenCalled();
  });

  it("refuses a default mint without a url", async () => {
    const { commands } = setup({ defaultMint: " " });
    expect(await commands.meltToDefaultMint()).toEqual({
      _tag: "InvalidTarget",
    });
  });

  it("fails with the claim's error", async () => {
    const { commands } = setup({
      autoswapCashu: async () =>
        Result.fail(
          new MintUnreachable({
            mint: MintUrl.make(FOREIGN_STORED),
            detail: "offline",
          }),
        ),
    });
    expect(await commands.meltToDefaultMint()).toEqual({
      _tag: "Failed",
      detail: expect.any(String),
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

  it("sweeps the confirmed source under the spelling linkshu stored", async () => {
    const { commands, linkshu } = setup();
    const onStarted = vi.fn();

    const outcome = await commands.moveConfirmedMintFunds(sweep, {
      onStarted,
    });

    expect(outcome._tag).toBe("Moved");
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(linkshu.autoswapCashu).toHaveBeenCalledWith({
      sourceMint: FOREIGN_STORED,
      targetMint: TARGET,
      maxFromSourceSat: 80,
    });
  });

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

  it("moves exactly the confirmed amount while the source still holds it", async () => {
    const { commands, linkshu } = setup({
      balances: { [TARGET]: 10, [FOREIGN_STORED]: 30 },
    });

    await commands.moveConfirmedMintFunds({
      ...sweep,
      amountSat: 25,
      maxFromSource: 28,
    });

    expect(linkshu.autoswapCashu).toHaveBeenCalledWith({
      sourceMint: FOREIGN_STORED,
      targetMint: TARGET,
      amountSat: 25,
      maxFromSourceSat: 28,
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

  it("asks again when the melt refused the confirmed total before sending", async () => {
    // The source's proofs changed after linkshu's check; its melt sent nothing.
    const { commands } = setup({
      autoswapCashu: async () =>
        Result.fail(
          new MaxTotalExceeded({
            mint: MintUrl.make(FOREIGN_STORED),
            total: Amount.make(29),
            maxTotal: Amount.make(28),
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
  });

  it.each([
    ["a sweep whose source balance changed", sweep, { [FOREIGN_STORED]: 79 }],
    [
      "an amount and fees the source no longer holds",
      { ...sweep, amountSat: 50, maxFromSource: 53 },
      { [FOREIGN_STORED]: 52 },
    ],
    [
      "a priced sweep whose source holds less than it was priced from",
      { ...sweep, amountSat: 75, maxFromSource: 78, sweep: true },
      { [FOREIGN_STORED]: 79 },
    ],
    [
      "an offer whose target received funds meanwhile",
      offer,
      { [TARGET]: 30, [FOREIGN_STORED]: 80 },
    ],
    [
      "an offer whose largest other mint is now another one",
      offer,
      {
        [TARGET]: 10,
        [FOREIGN_STORED]: 80,
        "https://bigger.example": 90,
      },
    ],
  ])(
    "asks again over the balances now stored instead of moving for %s",
    async (_case, move, balances) => {
      const { commands, linkshu } = setup({ balances });
      const onStarted = vi.fn();

      expect(
        await commands.moveConfirmedMintFunds(move, { onStarted }),
      ).toEqual({
        _tag: "Changed",
        balances: walletBalancesOf(balances),
      });
      expect(onStarted).not.toHaveBeenCalled();
      expect(linkshu.autoswapCashu).not.toHaveBeenCalled();
    },
  );

  it("asks again when the default mint changed since the offer", async () => {
    const { commands, linkshu } = setup({
      defaultMint: "https://other-default.example",
    });

    expect(await commands.moveConfirmedMintFunds(offer)).toMatchObject({
      _tag: "Changed",
    });
    expect(linkshu.autoswapCashu).not.toHaveBeenCalled();
  });

  it("asks again over the balances read after the claim when the source can no longer cover the move and its fees", async () => {
    const { commands, linkshu } = setup({
      autoswapCashu: async () =>
        Result.fail(
          new InsufficientFunds({
            mint: MintUrl.make(FOREIGN_STORED),
            required: Amount.make(82),
            available: NonNegativeAmount.make(80),
          }),
        ),
    });

    linkshu.readWalletBalances
      .mockResolvedValueOnce(walletBalancesOf({ [FOREIGN_STORED]: 80 }))
      .mockResolvedValueOnce(walletBalancesOf({ [FOREIGN_STORED]: 75 }));

    expect(await commands.moveConfirmedMintFunds(sweep)).toEqual({
      _tag: "Changed",
      balances: walletBalancesOf({ [FOREIGN_STORED]: 75 }),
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
