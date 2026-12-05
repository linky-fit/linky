import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { navigateTo } from "../hooks/useRouting";
import { renderIntoDocument } from "../testUtils/renderIntoDocument";
import { WalletHistoryPage, WalletPage } from "./WalletPage";

const state = vi.hoisted(() => ({
  orders: new Array<{ id: string }>(),
}));

vi.mock("../app/hooks/shell", async () =>
  (await import("../testUtils/shellHooks")).shellHooksMock(),
);
vi.mock("@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders", () => ({
  useRecurringPaymentOrders: () => state.orders,
}));
vi.mock("@linky-fit/linky-core/react/wallet/useTransactionHistory", () => ({
  useTransactionHistory: () => ({
    entries: [],
    t: (key: string) => key,
  }),
}));
vi.mock("../app/hooks/useOnchainTransfers", () => ({
  useOnchainTransfers: () => [],
}));
vi.mock("../app/hooks/wallet/useWalletInventory", () => ({
  useWalletBalance: () => ({ cashuTotalBalance: 0 }),
}));
vi.mock("../components/DisplayAmount", () => ({ DisplayAmount: () => null }));
vi.mock("../components/WalletPendingReceives", () => ({
  WalletPendingReceives: () => null,
}));
vi.mock("../components/RecurringPaymentsList", () => ({
  RecurringPaymentsList: () => <div data-testid="recurring-list" />,
}));
vi.mock("../hooks/useRouting", () => ({ navigateTo: vi.fn() }));

const renderInRegistry = (element: React.ReactElement) =>
  renderIntoDocument(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      {element}
    </RegistryContext.Provider>,
  );
const closeScan = vi.fn();
const renderWallet = () =>
  renderInRegistry(
    <WalletPage closeScan={closeScan} openScan={vi.fn()} scanIsOpen />,
  );
const renderHistory = () => renderInRegistry(<WalletHistoryPage />);

const button = (container: HTMLElement, label: string) =>
  Array.from(container.querySelectorAll("button")).find(
    (element) =>
      element.textContent === label ||
      element.getAttribute("aria-label") === label,
  );

afterEach(() => {
  state.orders = [];
  vi.mocked(navigateTo).mockClear();
});

describe("WalletPage", () => {
  it("opens the history from its own button instead of listing it", async () => {
    const { container } = await renderWallet();

    expect(container.textContent).not.toContain("transactionsTitle");
    expect(button(container, "recurringPaymentNewTitle")).toBeUndefined();
    await act(async () => {
      button(container, "walletHistory")?.click();
    });
    expect(navigateTo).toHaveBeenCalledWith({ route: "walletHistory" });
  });

  it("closes the open scanner before it opens History or Receive", async () => {
    const { container } = await renderWallet();

    for (const label of ["walletHistory", "walletReceive"]) {
      closeScan.mockClear();
      await act(async () => {
        button(container, label)?.click();
      });
      expect(closeScan).toHaveBeenCalledOnce();
    }
    expect(navigateTo).toHaveBeenCalledWith({ route: "topup" });
  });
});

describe("WalletHistoryPage", () => {
  it("explains recurring payments while there are none, with the button to add one", async () => {
    const { container } = await renderHistory();

    expect(container.textContent).toContain("recurringEmptyHint");
    await act(async () => {
      button(container, "recurringPaymentNewTitle")?.click();
    });
    expect(navigateTo).toHaveBeenCalledWith({ route: "recurringPaymentNew" });
  });

  it("drops the explanation once a recurring payment exists", async () => {
    state.orders = [{ id: "rp-1" }];
    const { container } = await renderHistory();

    expect(container.textContent).not.toContain("recurringEmptyHint");
    expect(container.querySelector("[data-testid='recurring-list']")).not.toBe(
      null,
    );
    expect(button(container, "recurringPaymentNewTitle")).toBeDefined();
  });
});
