import { lnAddressPayTargetAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { walletBalancesOf } from "@linky-fit/linky-core/testing/walletFakes";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { byTestId } from "../../test/dom";
import { render } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";
import { LnAddressPayScreen } from "./LnAddressPayScreen";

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
        balances: walletBalancesOf({ "https://one.example": 11 }),
        loaded: true,
      }),
    };
  },
);
vi.mock("@linky-fit/linky-core/react/wallet/useLnurlPayPreview", () => ({
  useLnurlPayPreview: () => ({
    error: null,
    fixedAmountSat: null,
    loading: false,
    preview: null,
    retry: () => {},
  }),
  getLnurlPayAmountRangeError: () => null,
}));

const presser = (screen: HTMLElement) => (label: string) =>
  act(async () => {
    const button = [
      ...screen.querySelectorAll<HTMLElement>('button, [role="button"]'),
    ].find(
      (element) =>
        element.getAttribute("aria-label") === label ||
        element.textContent === label,
    );
    if (!button) throw new Error(`no button ${label}`);
    button.click();
  });
const pay = (screen: HTMLElement) =>
  act(async () => byTestId(screen, "pay-send")?.click());

const ENTRIES = [
  { how: "tapping the balance", keys: ["Available: 11 sat"], sendsAll: true },
  {
    how: "typing over the tapped balance",
    keys: ["Available: 11 sat", "C", "1", "1"],
    sendsAll: false,
  },
];

it.each(ENTRIES)("sends the whole balance only after $how", async (entry) => {
  const registry = makeTestAppRegistry();
  const { commands, owner } = fakeWalletCommands();
  registry.set(lnAddressPayTargetAtom, "alice@example.com");
  registry.set(walletCommandsAtom, owner);
  const screen = await render(<LnAddressPayScreen />, registry);
  for (const key of entry.keys) await presser(screen)(key);
  await pay(screen);
  expect(commands.payLightningAddressWithCashu).toHaveBeenCalledExactlyOnceWith(
    "alice@example.com",
    11,
    null,
    null,
    entry.sendsAll,
  );
});
