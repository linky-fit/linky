import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import { isAnimatedQrFrame } from "@linky-fit/linky-core/lib/animatedQr";
import {
  SCAN_DIAGNOSTICS_START,
  scanDiagnosticsAtom,
  scanEntryPointAtom,
  scanIsOpenAtom,
  type ScanEntryPoint,
} from "@linky-fit/linky-core/state/shell/scan";
import { useMemo, useRef } from "react";
import { pickScanImage } from "./pickScanImage";
import {
  NO_SCAN_CAMERA,
  nextScanCamera,
  reportScannedText,
  scanCameraAtom,
} from "./scanState";

interface UseScannerParams {
  readonly handleScannedText: (text: string) => Promise<void>;
  readonly pushToast: (message: string) => void;
  readonly t: Translate;
}

/** Opens and closes the scanner sheet, switches its web camera and reads a picked picture. */
export const useScanner = ({
  handleScannedText,
  pushToast,
  t,
}: UseScannerParams) => {
  const setOpen = useAtomSet(scanIsOpenAtom);
  const setEntryPoint = useAtomSet(scanEntryPointAtom);
  const setDiagnostics = useAtomSet(scanDiagnosticsAtom);
  const setCamera = useAtomSet(scanCameraAtom);
  const entryPoint = useAtomValue(scanEntryPointAtom);
  const picking = useRef(false);

  return useMemo(() => {
    const reset = () => {
      setDiagnostics(SCAN_DIAGNOSTICS_START);
      setCamera(NO_SCAN_CAMERA);
    };
    const open = (next: ScanEntryPoint) => {
      reset();
      setEntryPoint(next);
      setOpen(true);
    };
    const readPicture = async () => {
      const picked = await pickScanImage().catch(
        () => ({ _tag: "Unreadable" }) as const,
      );
      if (picked._tag === "Cancelled") return;
      if (picked._tag === "Unreadable") {
        pushToast(t("scanImageUnsupported"));
        return;
      }
      // A still picture holds one frame of an animation, never the whole token.
      if (isAnimatedQrFrame(picked.text)) {
        pushToast(t("scanAnimatedQrNeedsCamera"));
        return;
      }
      reportScannedText(picked.text, "image", entryPoint);
      await handleScannedText(picked.text);
    };
    return {
      closeScan: () => {
        setOpen(false);
        setEntryPoint(null);
        reset();
      },
      cycleScanCamera: () => setCamera(nextScanCamera),
      onPickScanImage: () => {
        if (picking.current) return;
        picking.current = true;
        void readPicture().finally(() => {
          picking.current = false;
        });
      },
      openReceiveScan: () => open("receive"),
      openScan: () => open("contacts"),
      openWalletScan: () => open("send"),
    };
  }, [
    entryPoint,
    handleScannedText,
    pushToast,
    setCamera,
    setDiagnostics,
    setEntryPoint,
    setOpen,
    t,
  ]);
};
