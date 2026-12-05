import { onchainTransfersAtom } from "@linky-fit/linky-core/state/wallet/onchainTransfers";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { onchainTransferViewFixture } from "@linky-fit/linky-core/testing/onchainTransfers";
import { router } from "expo-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { provideScanCommands } from "../../test/scanCommands";

const inventory: {
  loaded: boolean;
  deferredReceives: { amount: number; mint: string }[];
} = vi.hoisted(() => ({ loaded: true, deferredReceives: [] }));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory: () => inventory,
  useWalletBalance: () => ({ cashuTotalBalance: 2100 }),
}));

import { WalletHome } from "./WalletHome";

describe("WalletHome", () => {
  beforeEach(() => {
    vi.mocked(router.push).mockClear();
    inventory.loaded = true;
    inventory.deferredReceives = [];
  });

  it("shows the balance only once the inventory was read", async () => {
    inventory.loaded = false;
    const loading = await render(<WalletHome />);
    expect(
      loading.querySelector('[aria-label="Available balance"]'),
    ).toBeNull();

    inventory.loaded = true;
    const loaded = await render(<WalletHome />);
    expect(
      loaded.querySelector('[aria-label="Available balance"]')?.textContent,
    ).toContain("2,100");
  });

  it("opens the history and the top-up, and sends through the send scanner", async () => {
    const registry = makeTestAppRegistry();
    const scan = provideScanCommands(registry);
    const container = await render(<WalletHome />, registry);
    await press(byTestId(container, "wallet-history-button"));
    await press(byTestId(container, "wallet-receive"));
    await press(byTestId(container, "wallet-send"));
    expect(vi.mocked(router.push).mock.calls).toEqual([
      ["/wallet/history"],
      ["/wallet/topup"],
    ]);
    expect(scan.openWalletScan).toHaveBeenCalledOnce();
  });

  it("shows tokens waiting for their mint apart from the balance", async () => {
    inventory.deferredReceives = [
      { amount: 5, mint: "https://a.example" },
      { amount: 7, mint: "https://b.example" },
    ];
    const container = await render(<WalletHome />);
    const pending = byTestId(container, "wallet-pending");
    expect(pending?.textContent).toContain("12");
    await press(pending);
    expect(router.push).toHaveBeenCalledWith("/advanced/mints");
  });

  it("lists the on-chain transfers in progress under the balance, and no finished one", async () => {
    const registry = makeTestAppRegistry();
    registry.set(onchainTransfersAtom, [
      onchainTransferViewFixture({ phase: "sent" }),
      onchainTransferViewFixture({ phase: "completed" }),
    ]);
    const container = await render(<WalletHome />, registry);
    expect(container.textContent).toContain("In progress");
    expect(
      container.querySelectorAll('[data-testid="onchain-transfer-row"]'),
    ).toHaveLength(1);
  });
});
