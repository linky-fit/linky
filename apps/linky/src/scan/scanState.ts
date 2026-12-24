import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import { scannedTextKind } from "@linky-fit/linky-core/lib/scannedTextKind";
import type { ScanEntryPoint } from "@linky-fit/linky-core/state/shell/scan";
import { Atom } from "effect/reactivity";
import type { ScanCameras } from "./scanCameraProps";

export interface ScanCameraChoice extends ScanCameras {
  /** The camera "switch camera" asked for, opened in place of the default. */
  readonly preferred: string | null;
}

export const NO_SCAN_CAMERA: ScanCameraChoice = {
  ids: [],
  current: null,
  preferred: null,
};

/** The web cameras the open scanner can switch between. */
export const scanCameraAtom = Atom.keepAlive(
  Atom.make<ScanCameraChoice>(NO_SCAN_CAMERA),
);

/** Whether the open scanner took its result and is working on it, e.g. looking an LNURL up. */
export const scanWorkingAtom = Atom.keepAlive(Atom.make(false));

/** The next camera after the one in use, as the Vite app cycles them. */
export const nextScanCamera = (choice: ScanCameraChoice): ScanCameraChoice => {
  if (choice.ids.length < 2) return choice;
  const index = choice.ids.findIndex((id) => id === choice.current);
  const next = choice.ids[index < 0 ? 0 : (index + 1) % choice.ids.length];
  return next === undefined ? choice : { ...choice, preferred: next };
};

export type ScanSource = "camera" | "image" | "paste" | "nfc";

/** Records what kind of text the scanner hands on; never the text. */
export const reportScannedText = (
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
