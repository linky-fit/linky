import { Amount, MintUrl, QuoteId } from "@linky-fit/linkshu";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  lightningInvoiceQuoteAtom,
  pendingLightningInvoiceAtom,
} from "@linky-fit/linky-core/state/shell/confirmations";
import { paidOverlayAtom } from "@linky-fit/linky-core/state/shell/paidOverlay";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { act } from "react";
import { describe, expect, it, vi, type Mock } from "vitest";
import { byTestId } from "../../test/dom";
import { render } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";

const wallet: {
  perMint: { mint: string; amount: number }[];
  moveConfirmedMintFunds: Mock<() => Promise<string>>;
} = vi.hoisted(() => ({ perMint: [], moveConfirmedMintFunds: vi.fn() }));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory: () => ({
    loaded: true,
    balances: { perMint: wallet.perMint },
  }),
  useWalletBalance: () => ({ cashuBalanceAfterMelt: 100 }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useMoveMintFunds", () => ({
  useMoveMintFunds: () => ({
    moveConfirmedMintFunds: wallet.moveConfirmedMintFunds,
  }),
}));

import { mintMoveOfferAtom } from "./useMintMoveOffer";
import { WalletOverlays } from "./WalletOverlays";

const INVOICE = "lnbc500n1invoice";
const quoted = {
  _tag: "Quoted",
  amount: 50,
  fee: 3,
  mint: MintUrl.make("https://mint.example"),
  quoteId: QuoteId.make("quote-1"),
  maxTotal: Amount.make(53),
} as const;

const renderInvoice = async (amountSat: number) => {
  const wallet = fakeWalletCommands();
  const registry = makeTestAppRegistry();
  registry.set(walletCommandsAtom, wallet.owner);
  registry.set(pendingLightningInvoiceAtom, {
    invoice: INVOICE,
    amountSat,
    description: "Coffee",
    expiresAtSec: null,
  });
  registry.set(lightningInvoiceQuoteAtom, {
    invoice: INVOICE,
    outcome: "pending",
  });
  await render(<WalletOverlays />, registry);
  return { registry, wallet };
};

const confirmButton = () => byTestId(document.body, "payment-confirm");

describe("WalletOverlays", () => {
  it("enables Pay only once the invoice is priced, showing the most the fee can be", async () => {
    const { registry } = await renderInvoice(50);
    expect(document.body.textContent).toContain("Estimating the fee…");
    expect(confirmButton()?.hasAttribute("disabled")).toBe(true);
    await act(async () =>
      registry.set(lightningInvoiceQuoteAtom, {
        invoice: INVOICE,
        outcome: quoted,
      }),
    );
    expect(document.body.textContent).toContain("Plus up to 3 sat in fees");
    expect(confirmButton()?.hasAttribute("disabled")).toBe(false);
  });

  it("confirms a double-tapped invoice once", async () => {
    const { registry, wallet } = await renderInvoice(50);
    await act(async () =>
      registry.set(lightningInvoiceQuoteAtom, {
        invoice: INVOICE,
        outcome: quoted,
      }),
    );
    await act(async () => {
      confirmButton()?.click();
      confirmButton()?.click();
    });
    await act(async () => wallet.settle());
    expect(
      wallet.commands.confirmLightningInvoicePayment,
    ).toHaveBeenCalledTimes(1);
  });

  it("says why Pay is off when the wallet cannot cover the invoice", async () => {
    await renderInvoice(500);
    expect(document.body.textContent).toContain("Not enough funds.");
    expect(confirmButton()?.hasAttribute("disabled")).toBe(true);
  });

  it("raises nothing over the paid banner", async () => {
    const { registry } = await renderInvoice(50);
    await act(async () =>
      registry.set(paidOverlayAtom, {
        id: 1,
        details: null,
        phase: "sending",
        title: null,
      }),
    );
    expect(confirmButton()).toBeNull();
  });

  describe("the move into the default mint", () => {
    const offer = {
      sourceMint: "https://other.example",
      targetMint: "https://default.example",
      sourceBalance: 80,
      maxFromSource: 80,
      targetBalance: 10,
    };
    const renderOffer = async () => {
      const registry = makeTestAppRegistry();
      registry.set(mintMoveOfferAtom, offer);
      await render(<WalletOverlays />, registry);
      return registry;
    };

    it("moves exactly the pair and balance it named, once for a double tap", async () => {
      wallet.moveConfirmedMintFunds.mockReset();
      wallet.moveConfirmedMintFunds.mockResolvedValue("moved");
      const registry = await renderOffer();
      expect(document.body.textContent).toContain("other.example");
      expect(document.body.textContent).toContain("default.example");
      const confirm = confirmButton();
      await act(async () => {
        confirm?.click();
        confirm?.click();
      });
      expect(wallet.moveConfirmedMintFunds).toHaveBeenCalledTimes(1);
      expect(wallet.moveConfirmedMintFunds).toHaveBeenCalledWith(offer);
      expect(registry.get(mintMoveOfferAtom)).toBeNull();
    });

    it("asks again over the balances now on screen when the move changed", async () => {
      wallet.moveConfirmedMintFunds.mockReset();
      wallet.moveConfirmedMintFunds.mockResolvedValue("changed");
      wallet.perMint = [
        { mint: "https://default.example", amount: 10 },
        { mint: "https://other.example", amount: 60 },
      ];
      const registry = await renderOffer();
      await act(async () => confirmButton()?.click());
      expect(registry.get(mintMoveOfferAtom)).toMatchObject({
        sourceMint: "https://other.example",
        sourceBalance: 60,
        maxFromSource: 60,
      });
    });
  });
});
