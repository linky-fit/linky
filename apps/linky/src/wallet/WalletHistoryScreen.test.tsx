import type { HistoryEntry } from "@linky-fit/linky-core/lib/onchainTransferHistory";
import { onchainTransferViewFixture } from "@linky-fit/linky-core/testing/onchainTransfers";
import { router } from "expo-router";
import { describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";

const orders = vi.hoisted(() => ({ list: [] }));
const history: { entries: ReadonlyArray<HistoryEntry> } = vi.hoisted(() => ({
  entries: [],
}));
vi.mock(
  "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders")
    >()),
    useRecurringPaymentOrders: () => orders.list,
  }),
);

vi.mock("@linky-fit/linky-core/react/contacts/useContactSummaries", () => ({
  useContactSummaries: () => new Map(),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useTransactionHistory", () => ({
  useTransactionHistory: () => history,
}));

import { WalletHistoryScreen } from "./WalletHistoryScreen";

describe("WalletHistoryScreen", () => {
  it("explains recurring payments while there are none, opens the form to add one, and says the history is empty", async () => {
    const container = await render(<WalletHistoryScreen />);
    expect(container.textContent).toContain(
      "Pay a contact the same amount every day, week or month.",
    );
    expect(container.textContent).toContain(
      "Payments you send and receive show up here.",
    );
    await press(byTestId(container, "recurring-add-button"));
    expect(router.push).toHaveBeenCalledWith("/wallet/recurring/new");
  });

  it("lists a finished on-chain transfer under its day", async () => {
    history.entries = [
      {
        kind: "onchainTransfer",
        transfer: onchainTransferViewFixture({ phase: "completed" }),
      },
    ];
    const container = await render(<WalletHistoryScreen />);
    expect(container.textContent).not.toContain(
      "Payments you send and receive show up here.",
    );
    expect(byTestId(container, "onchain-transfer-row")?.textContent).toContain(
      "To on-chain wallet",
    );
    history.entries = [];
  });
});
