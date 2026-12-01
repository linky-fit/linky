import {
  scanCommandsAtom,
  type ScanCommands,
} from "@linky-fit/linky-core/state/shell/scan";
import type { AtomRegistry } from "effect/reactivity";
import { vi } from "vitest";

/** Scanner commands that record their calls, provided in `registry` as the wallet owner provides them. */
export const provideScanCommands = (registry: AtomRegistry.AtomRegistry) => {
  const commands = {
    closeScan: vi.fn<ScanCommands["closeScan"]>(),
    cycleScanCamera: vi.fn<ScanCommands["cycleScanCamera"]>(),
    handleScannedText: vi.fn<ScanCommands["handleScannedText"]>(async () => {}),
    onPickScanImage: vi.fn<ScanCommands["onPickScanImage"]>(),
    openReceiveScan: vi.fn<ScanCommands["openReceiveScan"]>(),
    openScan: vi.fn<ScanCommands["openScan"]>(),
    openWalletScan: vi.fn<ScanCommands["openWalletScan"]>(),
    pasteScanValue: vi.fn<ScanCommands["pasteScanValue"]>(async () => {}),
  } satisfies ScanCommands;
  registry.set(scanCommandsAtom, { read: () => commands });
  return commands;
};
