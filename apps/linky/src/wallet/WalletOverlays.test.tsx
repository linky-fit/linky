import { Amount, MintUrl, QuoteId } from "@linky-fit/linkshu";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  lightningInvoiceQuoteAtom,
  pendingLightningInvoiceAtom,
  pendingPaymentMintMoveAtom,
} from "@linky-fit/linky-core/state/shell/confirmations";
import { paidOverlayAtom } from "@linky-fit/linky-core/state/shell/paidOverlay";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";

vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory: () => ({ loaded: true }),
  useWalletBalance: () => ({ cashuBalanceAfterMelt: 100 }),
}));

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

  it("asks to move funds into the default mint first, and moves only on confirm", async () => {
    const wallet = fakeWalletCommands();
    const registry = makeTestAppRegistry();
    registry.set(walletCommandsAtom, wallet.owner);
    registry.set(pendingPaymentMintMoveAtom, {
      fromMint: "https://from.example",
      toMint: "https://to.example",
    });
    await render(<WalletOverlays />, registry);
    expect(document.body.textContent).toContain("from.example");
    expect(wallet.commands.confirmPaymentMintMelt).not.toHaveBeenCalled();
    await press(confirmButton());
    expect(wallet.commands.confirmPaymentMintMelt).toHaveBeenCalledTimes(1);
  });

  it("raises nothing over the paid banner", async () => {
    const wallet = fakeWalletCommands();
    const registry = makeTestAppRegistry();
    registry.set(walletCommandsAtom, wallet.owner);
    registry.set(pendingPaymentMintMoveAtom, {
      fromMint: "https://from.example",
      toMint: "https://to.example",
    });
    registry.set(paidOverlayAtom, {
      id: 1,
      details: null,
      phase: "sending",
      title: null,
    });
    await render(<WalletOverlays />, registry);
    expect(confirmButton()).toBeNull();
  });
});
