import {
  Amount,
  AutoswapEstimate,
  MintUrl,
  NonNegativeAmount,
} from "@linky-fit/linkshu";
import type {
  ConfirmedMintMove,
  ConfirmedMoveResult,
  MintMove,
} from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import { walletBalancesOf } from "@linky-fit/linky-core/testing/walletFakes";
import { act, useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, byTestId, press } from "../../../test/dom";
import { render } from "../../../test/render";

const SOURCE = "https://source.example";
const STORED_SOURCE = "https://Source.example";
const TARGET = "https://target.example";

const fake = vi.hoisted(() => ({
  estimateMintMove: vi.fn(),
  moveConfirmedMintFunds: vi.fn(),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useMoveMintFunds", () => ({
  useMoveMintFunds: () => fake,
}));
vi.mock("@linky-fit/linky-core/react/wallet/useMintInfo", () => ({
  useMintIcons: () => ({
    getMintIconUrl: () => ({ url: null, origin: null }),
  }),
}));

import { MintMoveFunds } from "./MintMoveFunds";

/** A sweep of the 80 sat balance is priced at the most whose fees fit it. */
const estimateOf = (move: MintMove, lightningFeeReserve = 2) => {
  const amount = move.amountSat ?? 80 - lightningFeeReserve - 1;
  return new AutoswapEstimate({
    sourceMint: MintUrl.make(STORED_SOURCE),
    targetMint: MintUrl.make(move.targetMint),
    amount: Amount.make(amount),
    lightningFeeReserve: NonNegativeAmount.make(lightningFeeReserve),
    inputFee: NonNegativeAmount.make(1),
    totalFromSource: Amount.make(amount + lightningFeeReserve + 1),
  });
};

const renderForm = (available = 80, onMoved = vi.fn()) =>
  render(
    <MintMoveFunds
      available={available}
      busy={false}
      onMoved={onMoved}
      sourceMint={SOURCE}
      targets={[TARGET]}
    />,
  );

const key = (container: HTMLElement, name: string) =>
  press(buttonNamed(container, name));

describe("MintMoveFunds", () => {
  beforeEach(() => {
    fake.estimateMintMove.mockReset();
    fake.estimateMintMove.mockImplementation(async (move: MintMove) =>
      estimateOf(move),
    );
    fake.moveConfirmedMintFunds.mockReset();
  });

  it("prices the move first, then moves exactly the priced source, target and arrival, at most the priced total", async () => {
    fake.moveConfirmedMintFunds.mockResolvedValue({ _tag: "Moved" });
    const onMoved = vi.fn();
    const container = await renderForm(80, onMoved);
    expect(byTestId(container, "mint-move-confirm")).toBeNull();
    await key(container, "C");
    await key(container, "3");
    await key(container, "0");
    await press(byTestId(container, "mint-move-estimate"));
    expect(container.textContent).toContain("33 sat");
    await press(byTestId(container, "mint-move-confirm"));
    expect(fake.moveConfirmedMintFunds).toHaveBeenCalledWith({
      sourceMint: STORED_SOURCE,
      targetMint: TARGET,
      amountSat: 30,
      maxFromSource: 33,
      sourceBalance: 80,
      sweep: false,
    } satisfies ConfirmedMintMove);
    expect(onMoved).toHaveBeenCalledTimes(1);
  });

  it("states what a sweep leaves behind when its fees cannot take the last sat", async () => {
    fake.estimateMintMove.mockImplementation(
      async (move: MintMove) =>
        new AutoswapEstimate({
          sourceMint: MintUrl.make(STORED_SOURCE),
          targetMint: MintUrl.make(move.targetMint),
          amount: Amount.make(76),
          lightningFeeReserve: NonNegativeAmount.make(2),
          inputFee: NonNegativeAmount.make(1),
          totalFromSource: Amount.make(79),
        }),
    );
    const container = await renderForm();
    await press(byTestId(container, "mint-move-estimate"));
    expect(container.textContent).toContain(
      "Stays at this mint (at least)1 sat",
    );
    expect(container.textContent).not.toContain("Moves the whole balance");
  });

  it("claims the whole balance only for a sweep that leaves nothing behind", async () => {
    const container = await renderForm();
    await press(byTestId(container, "mint-move-estimate"));
    expect(container.textContent).toContain("Moves the whole balance");
    expect(container.textContent).not.toContain("Stays at this mint");
  });

  it("moves once for a double tap", async () => {
    let finish: (result: ConfirmedMoveResult) => void = () => {};
    fake.moveConfirmedMintFunds.mockImplementation(
      () =>
        new Promise<ConfirmedMoveResult>((resolve) => {
          finish = resolve;
        }),
    );
    const container = await renderForm();
    await press(byTestId(container, "mint-move-estimate"));
    const confirm = byTestId(container, "mint-move-confirm");
    await press(confirm);
    await press(confirm);
    await act(async () => finish({ _tag: "Moved" }));
    expect(fake.moveConfirmedMintFunds).toHaveBeenCalledTimes(1);
    // The sweep moves exactly the arrival it showed.
    expect(fake.moveConfirmedMintFunds).toHaveBeenCalledWith({
      sourceMint: STORED_SOURCE,
      targetMint: TARGET,
      amountSat: 77,
      maxFromSource: 80,
      sourceBalance: 80,
      sweep: true,
    } satisfies ConfirmedMintMove);
  });

  it("prices the move again and shows the new numbers when it is no longer what was confirmed", async () => {
    fake.moveConfirmedMintFunds.mockResolvedValue({
      _tag: "Changed",
      balances: walletBalancesOf({}),
    });
    const onMoved = vi.fn();
    const container = await renderForm(80, onMoved);
    await key(container, "C");
    await key(container, "3");
    await key(container, "0");
    await press(byTestId(container, "mint-move-estimate"));
    expect(container.textContent).toContain("33 sat");
    fake.estimateMintMove.mockImplementation(async (move: MintMove) =>
      estimateOf(move, 6),
    );
    await press(byTestId(container, "mint-move-confirm"));
    expect(fake.estimateMintMove).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("37 sat");
    expect(byTestId(container, "mint-move-confirm")).not.toBeNull();
    expect(onMoved).not.toHaveBeenCalled();
  });

  it("drops an estimate once the source balance changed under it", async () => {
    const setBalance: { current: (amount: number) => void } = {
      current: () => {},
    };
    function Harness() {
      const [available, setAvailable] = useState(80);
      useEffect(() => {
        setBalance.current = setAvailable;
      }, []);
      return (
        <MintMoveFunds
          available={available}
          busy={false}
          onMoved={() => {}}
          sourceMint={SOURCE}
          targets={[TARGET]}
        />
      );
    }
    const container = await render(<Harness />);
    await press(byTestId(container, "mint-move-estimate"));
    expect(byTestId(container, "mint-move-confirm")).not.toBeNull();
    await act(async () => setBalance.current(70));
    expect(byTestId(container, "mint-move-confirm")).toBeNull();
    expect(fake.moveConfirmedMintFunds).not.toHaveBeenCalled();
  });
});
