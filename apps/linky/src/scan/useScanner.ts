import { RegistryContext, useAtomSet } from "@linky-fit/linkstr-react";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import { isAnimatedQrFrame } from "@linky-fit/linky-core/lib/animatedQr";
import {
  SCAN_DIAGNOSTICS_START,
  scanDiagnosticsAtom,
  scanEntryPointAtom,
  scanIsOpenAtom,
  type ScanEntryPoint,
} from "@linky-fit/linky-core/state/shell/scan";
import { useContext, useMemo, useRef } from "react";
import { readClipboardText } from "../contacts/clipboard";
import { pickScanImage } from "./pickScanImage";
import {
  createScanOpening,
  scanOpeningAtom,
  type ScanOpening,
} from "./scanOpening";
import {
  NO_SCAN_CAMERA,
  nextScanCamera,
  reportScannedText,
  scanCameraAtom,
  scanWorkingAtom,
} from "./scanState";

interface UseScannerParams {
  /** Handles text as typed text is; `entryPoint` overrides the open scanner's. */
  readonly handleScannedText: (
    text: string,
    entryPoint?: ScanEntryPoint,
    isClosed?: () => boolean,
  ) => Promise<void>;
  readonly pushToast: (message: string) => void;
  readonly t: Translate;
}

/** Opens and closes the scanner sheet, switches its web camera, and hands on a picked picture or pasted text. */
export const useScanner = ({
  handleScannedText,
  pushToast,
  t,
}: UseScannerParams) => {
  const registry = useContext(RegistryContext);
  const setOpen = useAtomSet(scanIsOpenAtom);
  const setEntryPoint = useAtomSet(scanEntryPointAtom);
  const setDiagnostics = useAtomSet(scanDiagnosticsAtom);
  const setCamera = useAtomSet(scanCameraAtom);
  const setWorking = useAtomSet(scanWorkingAtom);
  const picking = useRef(false);

  return useMemo(() => {
    const reset = () => {
      setDiagnostics(SCAN_DIAGNOSTICS_START);
      setCamera(NO_SCAN_CAMERA);
      setWorking(false);
    };
    const endOpening = () => {
      registry.get(scanOpeningAtom)?.close();
      registry.set(scanOpeningAtom, null);
    };
    const open = (next: ScanEntryPoint) => {
      endOpening();
      reset();
      registry.set(
        scanOpeningAtom,
        createScanOpening(next, (text, entryPoint, isClosed) => {
          setWorking(true);
          return handleScannedText(text, entryPoint, isClosed);
        }),
      );
      setEntryPoint(next);
      setOpen(true);
    };
    const readPicture = async (opening: ScanOpening) => {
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
      await opening.deliver(picked.text, "image");
    };
    return {
      closeScan: () => {
        endOpening();
        setOpen(false);
        setEntryPoint(null);
        reset();
      },
      cycleScanCamera: () => setCamera(nextScanCamera),
      onPickScanImage: () => {
        const opening = registry.get(scanOpeningAtom);
        if (opening === null || picking.current) return;
        picking.current = true;
        void readPicture(opening).finally(() => {
          picking.current = false;
        });
      },
      openReceiveScan: () => open("receive"),
      openScan: () => open("contacts"),
      openWalletScan: () => open("send"),
      pasteScanValue: async (entryPoint?: ScanEntryPoint) => {
        // The sheet's paste names no entry point and races the camera and the gallery for its opening's result.
        const opening =
          entryPoint === undefined ? registry.get(scanOpeningAtom) : null;
        const text = (await readClipboardText()).trim();
        if (!text) {
          pushToast(t("pasteEmpty"));
          return;
        }
        if (opening !== null) {
          await opening.deliver(text, "paste");
          return;
        }
        reportScannedText(text, "paste", entryPoint ?? null);
        await handleScannedText(text, entryPoint);
      },
    };
  }, [
    handleScannedText,
    pushToast,
    registry,
    setCamera,
    setDiagnostics,
    setEntryPoint,
    setOpen,
    setWorking,
    t,
  ]);
};
