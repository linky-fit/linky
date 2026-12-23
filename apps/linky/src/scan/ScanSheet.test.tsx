import {
  scanCommandsAtom,
  type ScanEntryPoint,
} from "@linky-fit/linky-core/state/shell/scan";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { getStringAsync } from "expo-clipboard";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { buttonNamed, press } from "../../test/dom";
import { provideScanCommands } from "../../test/scanCommands";
import { render, settle } from "../../test/render";
import { ScanSheet } from "./ScanSheet";
import { useScanner } from "./useScanner";

vi.mock("./ScanCamera", () => ({ ScanCamera: () => null }));

it("shows that a pasted code is being looked up until the scanner closes", async () => {
  vi.mocked(getStringAsync).mockResolvedValue("lnurl1slow");
  const handleScannedText = vi.fn<
    (
      text: string,
      entryPoint?: ScanEntryPoint,
      isClosed?: () => boolean,
    ) => Promise<void>
  >(() => new Promise(() => {}));
  const registry = makeTestAppRegistry();
  const commands = provideScanCommands(registry);
  const pushToast = () => {};
  const t = (key: string) => key;
  const Scanner = () => {
    const scanner = useScanner({ handleScannedText, pushToast, t });
    registry.set(scanCommandsAtom, {
      read: () => ({ ...commands, ...scanner }),
    });
    return <ScanSheet />;
  };
  await render(<Scanner />, registry);
  const scan = () => registry.get(scanCommandsAtom)?.read();
  await act(async () => scan()?.openWalletScan());
  expect(buttonNamed(document.body, "Paste")).not.toBeNull();

  await press(buttonNamed(document.body, "Paste"));
  await settle();
  expect(handleScannedText).toHaveBeenCalledExactlyOnceWith(
    "lnurl1slow",
    "send",
    expect.any(Function),
  );
  const isClosed = handleScannedText.mock.calls[0]?.[2];
  expect(isClosed?.()).toBe(false);
  expect(document.body.textContent).toContain("Loading");
  expect(buttonNamed(document.body, "Paste")).toBeNull();

  await act(async () => scan()?.closeScan());
  await act(async () => scan()?.openWalletScan());
  expect(isClosed?.()).toBe(true);
  expect(document.body.textContent).not.toContain("Loading");
  expect(buttonNamed(document.body, "Paste")).not.toBeNull();
});
