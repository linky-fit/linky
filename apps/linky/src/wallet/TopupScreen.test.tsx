import { encodeNsec, NostrSecretKey } from "@linky-fit/linkstr";
import {
  scanCommandsAtom,
  type ScanCommands,
} from "@linky-fit/linky-core/state/shell/scan";
import { topupAmountAtom } from "@linky-fit/linky-core/state/wallet/topup";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, byTestId, press } from "../../test/dom";
import { render, settle } from "../../test/render";
import { TopupScreen } from "./TopupScreen";
import { topupInvoiceRequestAtom } from "./topupInvoiceRequest";

const pasteScanValue = vi.fn<ScanCommands["pasteScanValue"]>(async () => {});

const renderScreen = async () => {
  const registry = makeTestAppRegistry({
    session: signedInSession({
      nsec: encodeNsec(NostrSecretKey.make(createSecretKey(3))),
    }),
  });
  const commands: ScanCommands = {
    closeScan: () => {},
    cycleScanCamera: () => {},
    handleScannedText: async () => {},
    onPickScanImage: () => {},
    openReceiveScan: () => {},
    openScan: () => {},
    openWalletScan: () => {},
    pasteScanValue,
  };
  registry.set(scanCommandsAtom, { read: () => commands });
  return { registry, container: await render(<TopupScreen />, registry) };
};

describe("TopupScreen", () => {
  beforeEach(() => {
    pasteScanValue.mockClear();
    vi.mocked(router.push).mockClear();
  });

  it("opens the invoice only once an amount was typed", async () => {
    const { container, registry } = await renderScreen();
    const showInvoice = byTestId(container, "topup-show-invoice");
    expect(showInvoice?.hasAttribute("disabled")).toBe(true);
    await press(buttonNamed(container, "2"));
    await press(buttonNamed(container, "1"));
    expect(registry.get(topupAmountAtom)).toBe("21");
    await press(byTestId(container, "topup-show-invoice"));
    expect(router.push).toHaveBeenCalledWith("/wallet/topup/invoice");
    expect(registry.get(topupInvoiceRequestAtom)).toBe(21);
  });

  it("pastes an amount, and hands other clipboard text to the receive scan", async () => {
    const { container, registry } = await renderScreen();
    vi.mocked(Clipboard.getStringAsync).mockResolvedValueOnce("150");
    await press(buttonNamed(container, "Paste"));
    await settle();
    expect(registry.get(topupAmountAtom)).toBe("150");
    expect(pasteScanValue).not.toHaveBeenCalled();

    vi.mocked(Clipboard.getStringAsync).mockResolvedValueOnce("lnurl1withdraw");
    await press(buttonNamed(container, "Paste"));
    await settle();
    expect(pasteScanValue).toHaveBeenCalledWith("receive");
  });
});
