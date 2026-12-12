import { keep } from "../platform";
import { ownerCommandsAtom } from "./ownerCommands";
export type ScanEntryPoint = "contacts" | "receive" | "send";
interface ScanDiagnostics {
  reads: number;
  lastRejection: string;
  lastValue: string;
  animation: { received: number; expected: number | null } | null;
}
export const SCAN_DIAGNOSTICS_START: ScanDiagnostics = {
  animation: null,
  lastRejection: "",
  lastValue: "",
  reads: 0,
};
export const scanIsOpenAtom = keep(false);
export const scanEntryPointAtom = keep<ScanEntryPoint | null>(null);
export const scanDiagnosticsAtom = keep<ScanDiagnostics>(
  SCAN_DIAGNOSTICS_START,
);
export interface ScanCommands {
  readonly openScan: () => void;
  readonly openReceiveScan: () => void;
  readonly openWalletScan: () => void;
  readonly closeScan: () => void;
  readonly cycleScanCamera: () => void;
  readonly onPickScanImage: () => void;
  readonly pasteScanValue: (entryPoint?: ScanEntryPoint) => Promise<void>;
  readonly handleScannedText: (text: string) => Promise<void>;
}
export const scanCommandsAtom = ownerCommandsAtom<ScanCommands>();
