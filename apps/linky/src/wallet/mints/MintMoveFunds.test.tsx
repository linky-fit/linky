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

const estimateOf = (move: MintMove) =>
  new AutoswapEstimate({
    sourceMint: MintUrl.make(STORED_SOURCE),
    targetMint: MintUrl.make(move.targetMint),
    amount: Amount.make(move.amountSat ?? 80),
    lightningFeeReserve: NonNegativeAmount.make(2),
    inputFee: NonNegativeAmount.make(1),
    totalFromSource: Amount.make((move.amountSat ?? 80) + 3),
  });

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

  it("prices the move first, then moves exactly the priced source, target, amount and balance", async () => {
    fake.moveConfirmedMintFunds.mockResolvedValue("moved");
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
      sourceBalance: 80,
    } satisfies ConfirmedMintMove);
    expect(onMoved).toHaveBeenCalledTimes(1);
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
    await act(async () => finish("moved"));
    expect(fake.moveConfirmedMintFunds).toHaveBeenCalledTimes(1);
    expect(fake.moveConfirmedMintFunds).toHaveBeenCalledWith({
      sourceMint: STORED_SOURCE,
      targetMint: TARGET,
      sourceBalance: 80,
    });
  });

  it("asks for a new estimate when the move is no longer what was confirmed", async () => {
    fake.moveConfirmedMintFunds.mockResolvedValue("changed");
    const onMoved = vi.fn();
    const container = await renderForm(80, onMoved);
    await press(byTestId(container, "mint-move-estimate"));
    await press(byTestId(container, "mint-move-confirm"));
    expect(byTestId(container, "mint-move-confirm")).toBeNull();
    expect(byTestId(container, "mint-move-estimate")).not.toBeNull();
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
