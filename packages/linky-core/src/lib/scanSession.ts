import {
  createAnimatedQrReader,
  isAnimatedQrFrame,
  type AnimatedQrReader,
} from "./animatedQr";

/** What one decoded camera frame did to an open scan. */
export type ScanFrameOutcome =
  /** The scan already handed on its payload or was closed. */
  | { readonly _tag: "Ignored" }
  | {
      readonly _tag: "Collecting";
      readonly received: number;
      readonly expected: number | null;
    }
  /** A frame of another animation, or one that broke this one. */
  | { readonly _tag: "Rejected"; readonly reason: string }
  /** The scan's one result. */
  | { readonly _tag: "Payload"; readonly payload: string };

export interface ScanSession {
  /** Feeds one decoded frame; resolves to what it did. */
  readonly receive: (value: string) => Promise<ScanFrameOutcome>;
  /** Ignores every frame from now on. */
  readonly close: () => void;
}

const IGNORED: ScanFrameOutcome = { _tag: "Ignored" };

/**
 * One opening of the scanner. A camera decodes several frames a second, so
 * the first whole payload ends the scan and every later frame is ignored,
 * also frames decoded while that payload is still being handled. A NUT-16
 * animation's frames are collected until it completes.
 */
export const createScanSession = (): ScanSession => {
  let finished = false;
  // Shared, so frames arriving while the reader loads feed one reader.
  let reader: Promise<AnimatedQrReader> | null = null;
  return {
    receive: async (rawValue) => {
      const value = rawValue.trim();
      if (finished || !value) return IGNORED;
      if (!isAnimatedQrFrame(value)) {
        finished = true;
        return { _tag: "Payload", payload: value };
      }
      reader ??= createAnimatedQrReader();
      const progress = (await reader).receive(value);
      if (finished) return IGNORED;
      switch (progress.status) {
        case "collecting":
          return {
            _tag: "Collecting",
            received: progress.received,
            expected: progress.expected,
          };
        case "rejected":
          return { _tag: "Rejected", reason: progress.reason };
        case "done":
          finished = true;
          return { _tag: "Payload", payload: progress.payload };
      }
    },
    close: () => {
      finished = true;
    },
  };
};
