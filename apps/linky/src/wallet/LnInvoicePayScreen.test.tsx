import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { lnInvoicePayTargetAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { Redirect } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";

vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory: () => ({ loaded: true, balances: { perMint: [] } }),
  useWalletBalance: () => ({
    canPayWithCashu: true,
    cashuBalance: 100,
    cashuBalanceAfterMelt: 100,
    cashuIsBusy: false,
  }),
}));

import { LnInvoicePayScreen } from "./LnInvoicePayScreen";

const INVOICE = "lnbc1amountless";
const OTHER_INVOICE = "lnbc1otheramountless";

const renderScreen = async (invoice: string | null) => {
  const wallet = fakeWalletCommands();
  const registry = makeTestAppRegistry();
  registry.set(lnInvoicePayTargetAtom, invoice);
  registry.set(walletCommandsAtom, wallet.owner);
  return {
    wallet,
    registry,
    container: await render(<LnInvoicePayScreen />, registry),
  };
};

const typeAmount = async (container: HTMLElement, sats: number) => {
  for (const digit of String(sats)) await press(buttonNamed(container, digit));
};

describe("LnInvoicePayScreen", () => {
  beforeEach(() => vi.mocked(Redirect).mockClear());

  it("returns to the wallet when opened without an invoice, as after a reload", async () => {
    await renderScreen(null);
    expect(vi.mocked(Redirect).mock.calls[0]?.[0]).toEqual({ href: "/wallet" });
  });

  it("pays the invoice with the typed amount once, however often Pay is tapped", async () => {
    const { container, wallet } = await renderScreen(INVOICE);
    await typeAmount(container, 21);
    const send = byTestId(container, "pay-send");
    await act(async () => {
      send?.click();
      send?.click();
    });
    await act(async () => wallet.settle());
    expect(wallet.commands.payLightningInvoiceWithCashu.mock.calls).toEqual([
      [INVOICE, 21],
    ]);
  });

  it("starts over with no amount when a link opens another invoice over it", async () => {
    const { container, registry, wallet } = await renderScreen(INVOICE);
    await typeAmount(container, 21);
    await act(async () => registry.set(lnInvoicePayTargetAtom, OTHER_INVOICE));
    await press(byTestId(container, "pay-send"));
    expect(wallet.commands.payLightningInvoiceWithCashu).not.toHaveBeenCalled();
    await typeAmount(container, 5);
    await press(byTestId(container, "pay-send"));
    await act(async () => wallet.settle());
    expect(wallet.commands.payLightningInvoiceWithCashu.mock.calls).toEqual([
      [OTHER_INVOICE, 5],
    ]);
  });

  it("takes another link's invoice only once the payment in flight settled", async () => {
    const { container, registry, wallet } = await renderScreen(INVOICE);
    await typeAmount(container, 21);
    await press(byTestId(container, "pay-send"));
    await act(async () => registry.set(lnInvoicePayTargetAtom, OTHER_INVOICE));
    expect(container.textContent).toContain(INVOICE);
    expect(container.textContent).not.toContain(OTHER_INVOICE);
    await press(byTestId(container, "pay-send"));
    expect(wallet.commands.payLightningInvoiceWithCashu.mock.calls).toEqual([
      [INVOICE, 21],
    ]);

    await act(async () => wallet.settle());
    expect(container.textContent).toContain(OTHER_INVOICE);
    await typeAmount(container, 5);
    await press(byTestId(container, "pay-send"));
    await act(async () => wallet.settle());
    expect(wallet.commands.payLightningInvoiceWithCashu.mock.calls).toEqual([
      [INVOICE, 21],
      [OTHER_INVOICE, 5],
    ]);
  });

  it("blocks an amount above what the wallet can spend", async () => {
    const { container, wallet } = await renderScreen(INVOICE);
    await typeAmount(container, 150);
    expect(byTestId(container, "payment-blocked-reason")?.textContent).toBe(
      "Not enough funds.",
    );
    await press(byTestId(container, "pay-send"));
    expect(wallet.commands.payLightningInvoiceWithCashu).not.toHaveBeenCalled();
  });
});
