import type { ScanEntryPoint } from "@linky-fit/linky-core/state/shell/scan";
import { Atom } from "effect/reactivity";
import { reportScannedText, type ScanSource } from "./scanState";

/**
 * One opening of the scanner. Camera frames, a picked image, NFC and paste race
 * for its one result: the first to arrive takes it, closing the scanner
 * drops whatever arrives later, and the result is handled with this
 * opening's entry point.
 */
export interface ScanOpening {
  readonly entryPoint: ScanEntryPoint;
  /** Hands on `text` as this opening's result; false when one was already taken or the scanner closed. */
  readonly deliver: (text: string, source: ScanSource) => Promise<boolean>;
  readonly close: () => void;
}

export const createScanOpening = (
  entryPoint: ScanEntryPoint,
  handle: (
    text: string,
    entryPoint: ScanEntryPoint,
    isClosed: () => boolean,
  ) => Promise<void>,
): ScanOpening => {
  let accepting = true;
  let closed = false;
  return {
    entryPoint,
    deliver: async (text, source) => {
      if (!accepting) return false;
      accepting = false;
      reportScannedText(text, source, entryPoint);
      await handle(text, entryPoint, () => closed);
      return true;
    },
    close: () => {
      accepting = false;
      closed = true;
    },
  };
};

/** The scanner's current opening; null while it is closed. */
export const scanOpeningAtom = Atom.keepAlive(
  Atom.make<ScanOpening | null>(null),
);
