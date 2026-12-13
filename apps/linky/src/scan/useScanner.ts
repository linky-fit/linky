import { RegistryContext, useAtomSet } from "@linky-fit/linkstr-react";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import { isAnimatedQrFrame } from "@linky-fit/linky-core/lib/animatedQr";
import { scannedTextKind } from "@linky-fit/linky-core/lib/scannedTextKind";
import {
  SCAN_DIAGNOSTICS_START,
  scanDiagnosticsAtom,
  scanEntryPointAtom,
  scanIsOpenAtom,
  type ScanEntryPoint,
} from "@linky-fit/linky-core/state/shell/scan";
import { Atom } from "effect/reactivity";
import { useContext, useMemo, useRef } from "react";
import { readClipboardText } from "../contacts/clipboard";
import { pickScanImage } from "./pickScanImage";

export interface ScanCameras {
  readonly ids: readonly string[];
  readonly current: string | null;
}

export interface ScanCameraProps {
  readonly active: boolean;
  readonly onCode: (value: string) => Promise<boolean>;
  readonly deviceId: string | null;
  readonly onCameras: (cameras: ScanCameras) => void;
}

export interface ScanCameraChoice extends ScanCameras {
  readonly preferred: string | null;
}

export type ScanSource = "camera" | "image" | "paste";

export interface ScanOpening {
  readonly entryPoint: ScanEntryPoint;
  readonly deliver: (text: string, source: ScanSource) => Promise<boolean>;
  readonly close: () => void;
}

const NO_CAMERA: ScanCameraChoice = { ids: [], current: null, preferred: null };
export const scanCameraAtom = Atom.keepAlive(
  Atom.make<ScanCameraChoice>(NO_CAMERA),
);
export const scanOpeningAtom = Atom.keepAlive(
  Atom.make<ScanOpening | null>(null),
);

const nextCamera = (c: ScanCameraChoice): ScanCameraChoice => {
  if (c.ids.length < 2) return c;
  const i = c.ids.findIndex((id) => id === c.current);
  const next = c.ids[i < 0 ? 0 : (i + 1) % c.ids.length];
  return next === undefined ? c : { ...c, preferred: next };
};

const reportScanned = (
  text: string,
  source: ScanSource,
  entryPoint: ScanEntryPoint | null,
): void => {
  if (!getInspectorEmissionEnabled()) return;
  const kind = scannedTextKind(text);
  reportAppLog({
    tag: "scan.read",
    summary: `Scanner read a ${kind} from ${source}`,
    payload: { kind, source, entryPoint },
  });
};

const createOpening = (
  entryPoint: ScanEntryPoint,
  handle: (text: string, entryPoint: ScanEntryPoint) => Promise<void>,
): ScanOpening => {
  let accepting = true;
  return {
    entryPoint,
    deliver: async (text, source) => {
      if (!accepting) return false;
      accepting = false;
      reportScanned(text, source, entryPoint);
      await handle(text, entryPoint);
      return true;
    },
    close: () => {
      accepting = false;
    },
  };
};

export const useScanner = ({
  handleScannedText,
  pushToast,
  t,
}: {
  readonly handleScannedText: (
    text: string,
    entryPoint?: ScanEntryPoint,
  ) => Promise<void>;
  readonly pushToast: (message: string) => void;
  readonly t: Translate;
}) => {
  const registry = useContext(RegistryContext);
  const setOpen = useAtomSet(scanIsOpenAtom);
  const setEntryPoint = useAtomSet(scanEntryPointAtom);
  const setDiagnostics = useAtomSet(scanDiagnosticsAtom);
  const setCamera = useAtomSet(scanCameraAtom);
  const picking = useRef(false);

  return useMemo(() => {
    const reset = () => {
      setDiagnostics(SCAN_DIAGNOSTICS_START);
      setCamera(NO_CAMERA);
    };
    const endOpening = () => {
      registry.get(scanOpeningAtom)?.close();
      registry.set(scanOpeningAtom, null);
    };
    const open = (next: ScanEntryPoint) => {
      endOpening();
      reset();
      registry.set(scanOpeningAtom, createOpening(next, handleScannedText));
      setEntryPoint(next);
      setOpen(true);
    };
    const readPicture = async (opening: ScanOpening) => {
      const picked = await pickScanImage().catch(
        () => ({ _tag: "Unreadable" }) as const,
      );
      if (picked._tag === "Cancelled") return;
      if (picked._tag === "Unreadable")
        return pushToast(t("scanImageUnsupported"));
      if (isAnimatedQrFrame(picked.text))
        return pushToast(t("scanAnimatedQrNeedsCamera"));
      await opening.deliver(picked.text, "image");
    };
    return {
      closeScan: () => {
        endOpening();
        setOpen(false);
        setEntryPoint(null);
        reset();
      },
      cycleScanCamera: () => setCamera(nextCamera),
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
        const opening =
          entryPoint === undefined ? registry.get(scanOpeningAtom) : null;
        const text = (await readClipboardText()).trim();
        if (!text) return pushToast(t("pasteEmpty"));
        if (opening !== null)
          return void (await opening.deliver(text, "paste"));
        reportScanned(text, "paste", entryPoint ?? null);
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
    t,
  ]);
};
