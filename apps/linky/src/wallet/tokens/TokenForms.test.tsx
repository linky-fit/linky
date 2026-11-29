import { ProofStateSnapshot, type StoredProof } from "@linky-fit/linkshu";
import { createStoredProofFixture } from "@linky-fit/linky-core/testing/cashuInventory";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { act } from "react";
import { testTokenText } from "../../../test/cashuToken";
import { buttonNamed, byTestId, press } from "../../../test/dom";
import { render, settle } from "../../../test/render";
import { fakeWalletCommands } from "../../../test/walletCommands";

const fake: {
  proofs: StoredProof[];
  offerMove: Mock<() => void>;
  inspect: Mock<() => Promise<ProofStateSnapshot[]>>;
} = vi.hoisted(() => ({ proofs: [], offerMove: vi.fn(), inspect: vi.fn() }));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory: () => ({ loaded: true, proofs: fake.proofs }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletTokens", () => ({
  useInspectCashuProofStates: () => fake.inspect,
}));
vi.mock("./useWalletTokens", () => ({
  useWalletTokens: () => ({
    cashuEmitAmount: "1200",
    setCashuEmitAmount: vi.fn(),
    emitCashuToken: vi.fn(async () => {}),
    cashuBulkCheckIsBusy: false,
    checkAllCashuTokensAndDeleteInvalid: vi.fn(async () => {}),
    checkIssuedCashuTokensAndDeleteClaimed: vi.fn(async () => ({
      claimed: [],
    })),
  }),
}));
vi.mock("../useBalance", () => ({
  useLoadedBalance: () => ({
    cashuBalance: 996,
    cashuBalanceAfterMelt: 1490,
    cashuHasMultipleAcceptedMints: true,
    cashuIsBusy: false,
    cashuMeltToMainMintButtonLabel: "Move funds to cashu.cz",
  }),
}));
vi.mock("../useMintMoveOffer", () => ({
  useMintMoveOffer: () => fake.offerMove,
}));

import { CashuProofsScreen } from "./CashuProofsScreen";
import { CashuTokenEmitScreen } from "./CashuTokenEmitScreen";
import { CashuTokenNewScreen } from "./CashuTokenNewScreen";

const TOKEN = testTokenText;

describe("CashuTokenNewScreen", () => {
  const renderPaste = async () => {
    const wallet = fakeWalletCommands();
    const registry = makeTestAppRegistry();
    registry.set(walletCommandsAtom, wallet.owner);
    const container = await render(<CashuTokenNewScreen />, registry);
    return { container, wallet };
  };
  const type = (container: HTMLElement, value: string) =>
    act(async () => {
      const field = byTestId<HTMLTextAreaElement>(
        container,
        "token-paste-input",
      );
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(field, value);
      field?.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("receives a pasted token at once and keeps other text as a draft", async () => {
    const { container, wallet } = await renderPaste();
    await type(container, "not a token");
    expect(wallet.commands.saveCashuFromText).not.toHaveBeenCalled();
    await type(container, `here: ${TOKEN}`);
    expect(wallet.commands.saveCashuFromText).toHaveBeenCalledTimes(1);
    expect(wallet.commands.saveCashuFromText).toHaveBeenCalledWith(TOKEN, {
      navigateToTokens: true,
      onResolved: expect.any(Function),
    });
  });

  it.each([
    [
      "empties the field when the pasted token was already saved",
      "terminal",
      "",
    ],
    [
      "keeps the pasted token for a retry after a failure worth one",
      "transient",
      TOKEN,
    ],
  ] as const)("%s", async (_case, resolution, left) => {
    const { container, wallet } = await renderPaste();
    // Like the shared flow: an already saved token resolves without touching the field.
    wallet.commands.saveCashuFromText.mockImplementation(
      async (_token, options) => options.onResolved?.(resolution),
    );
    await type(container, TOKEN);
    expect(
      byTestId<HTMLTextAreaElement>(container, "token-paste-input")?.value,
    ).toBe(left);
  });
});

describe("CashuTokenNewScreen before the wallet is ready", () => {
  it("keeps a pasted token in the field for Save", async () => {
    const container = await render(<CashuTokenNewScreen />);
    await act(async () => {
      const field = byTestId<HTMLTextAreaElement>(
        container,
        "token-paste-input",
      );
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(field, TOKEN);
      field?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(
      byTestId<HTMLTextAreaElement>(container, "token-paste-input")?.value,
    ).toBe(TOKEN);
  });
});

describe("CashuProofsScreen", () => {
  beforeEach(() => {
    fake.offerMove.mockClear();
    fake.inspect.mockReset();
  });

  it("lists the proofs by state with the mint's answer, and offers the move into the default mint", async () => {
    const unspent = createStoredProofFixture({ amount: 8 });
    const held = createStoredProofFixture({
      id: "BBBBBBBBBBBBBBBBBBBBBB",
      amount: 4,
      state: "held",
    });
    fake.proofs = [unspent, held];
    fake.inspect.mockResolvedValue([
      new ProofStateSnapshot({ proofId: unspent.id, state: "spent" }),
    ]);
    const container = await render(<CashuProofsScreen />);
    await settle();
    const titles = [
      ...container.querySelectorAll('[data-testid="proof-section-title"]'),
    ].map((title) => title.textContent);
    expect(titles).toEqual([
      expect.stringContaining("8 sat"),
      expect.stringContaining("4 sat"),
    ]);
    const rows = container.querySelectorAll('[data-testid="proof-row"]');
    expect(rows[0]?.textContent).toMatch(/spent/i);
    expect(rows[1]?.textContent).toMatch(/unknown/i);
    await press(byTestId(container, "proofs-move-to-default"));
    expect(fake.offerMove).toHaveBeenCalledTimes(1);
  });
});

describe("CashuTokenEmitScreen", () => {
  beforeEach(() => fake.offerMove.mockClear());

  it("offers the move into the default mint for an amount only the other mint's funds cover", async () => {
    const container = await render(<CashuTokenEmitScreen />);
    await press(buttonNamed(container, "Move funds to cashu.cz"));
    // An argument would name the shortfall's pair, which this offer has none of.
    expect(fake.offerMove).toHaveBeenCalledWith();
  });
});
