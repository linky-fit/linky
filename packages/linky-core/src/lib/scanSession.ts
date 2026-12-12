import {
  createAnimatedQrReader,
  isAnimatedQrFrame,
  type AnimatedQrReader,
} from "./animatedQr";
type Outcome =
  | { readonly _tag: "Ignored" }
  | {
      readonly _tag: "Collecting";
      readonly received: number;
      readonly expected: number | null;
    }
  | { readonly _tag: "Rejected"; readonly reason: string }
  | { readonly _tag: "Payload"; readonly payload: string };
export interface ScanSession {
  readonly receive: (value: string) => Promise<Outcome>;
  readonly close: () => void;
}
const IGNORED: Outcome = { _tag: "Ignored" };
export const createScanSession = (): ScanSession => {
  let finished = false;
  let reader: Promise<AnimatedQrReader> | null = null;
  return {
    receive: async (raw) => {
      const v = raw.trim();
      if (finished || !v) return IGNORED;
      if (!isAnimatedQrFrame(v)) {
        finished = true;
        return { _tag: "Payload", payload: v };
      }
      const p = (await (reader ??= createAnimatedQrReader())).receive(v);
      if (finished) return IGNORED;
      if (p.status === "collecting")
        return {
          _tag: "Collecting",
          received: p.received,
          expected: p.expected,
        };
      if (p.status === "rejected")
        return { _tag: "Rejected", reason: p.reason };
      finished = true;
      return { _tag: "Payload", payload: p.payload };
    },
    close: () => {
      finished = true;
    },
  };
};
