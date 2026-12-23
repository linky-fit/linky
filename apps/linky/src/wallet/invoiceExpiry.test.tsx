import { getLightningInvoicePreview } from "@linky-fit/linkshu";
import { pendingLightningInvoiceAtom } from "@linky-fit/linky-core/state/shell/confirmations";
import { lnInvoicePayTargetAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  invoiceTimestamp,
  makeLightningInvoice,
} from "@linky-fit/linky-core/testing/lightningInvoice";
import { walletBalancesOf } from "@linky-fit/linky-core/testing/walletFakes";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";
import { LnInvoicePayScreen } from "./LnInvoicePayScreen";
import { WalletOverlays } from "./WalletOverlays";

vi.mock(
  "@linky-fit/linky-core/react/wallet/useWalletInventory",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@linky-fit/linky-core/react/wallet/useWalletInventory")
      >();
    return {
      ...original,
      useWalletInventory: () => ({
        ...original.useWalletInventory(),
        balances: walletBalancesOf({ "https://mint.example": 5_000 }),
        loaded: true,
      }),
    };
  },
);

const LIFETIME_SEC = 600;
const EXPIRED = "This invoice has expired. Ask for a new one.";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime((invoiceTimestamp + LIFETIME_SEC - 2) * 1000);
});
afterEach(() => vi.useRealTimers());

const pass = (seconds: number) =>
  act(async () => {
    vi.advanceTimersByTime(seconds * 1000);
  });

const setup = () => {
  const registry = makeTestAppRegistry();
  const { commands, owner } = fakeWalletCommands();
  registry.set(walletCommandsAtom, owner);
  return { commands, registry };
};

const isDisabled = (button: HTMLElement | null) =>
  button?.getAttribute("aria-disabled") === "true" ||
  button?.hasAttribute("disabled");

it("stops offering Send for an invoice that expires while it waits for a confirmation", async () => {
  const { commands, registry } = setup();
  registry.set(
    pendingLightningInvoiceAtom,
    getLightningInvoicePreview(makeLightningInvoice("20u", LIFETIME_SEC)),
  );
  await render(<WalletOverlays />, registry);
  const send = () => byTestId(document.body, "payment-confirm");
  expect(document.body.textContent).toContain("2s");

  await pass(3);
  expect(document.body.textContent).toContain("0s");
  expect(isDisabled(send())).toBe(false);

  await pass(60);
  expect(document.body.textContent).toContain(EXPIRED);
  expect(isDisabled(send())).toBe(true);
  await press(send());
  expect(commands.confirmLightningInvoicePayment).not.toHaveBeenCalled();
});

it("stops offering Send for an expired invoice without an amount", async () => {
  const { commands, registry } = setup();
  registry.set(lnInvoicePayTargetAtom, makeLightningInvoice("", LIFETIME_SEC));
  const screen = await render(<LnInvoicePayScreen />, registry);
  const seven = [...screen.querySelectorAll<HTMLElement>("button")].find(
    (button) => button.textContent === "7",
  );
  await press(seven ?? null);
  expect(isDisabled(byTestId(screen, "pay-send"))).toBe(false);

  await pass(62);
  expect(byTestId(screen, "payment-blocked-reason")?.textContent).toBe(EXPIRED);
  expect(isDisabled(byTestId(screen, "pay-send"))).toBe(true);
  await press(byTestId(screen, "pay-send"));
  expect(commands.payLightningInvoiceWithCashu).not.toHaveBeenCalled();
});
