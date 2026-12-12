// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- ambient declaration for ESM subpath import
/// <reference path="./bcUr.d.ts" />
const loadUr = () => import("@gandlaf21/bc-ur/dist/lib/es6/index.js");
export const isAnimatedQrFrame = (v: string): boolean =>
  /^ur:bytes\/[0-9]+-[0-9]+\//i.test(v.trim());
type Progress =
  | { status: "collecting"; received: number; expected: number | null }
  | { status: "done"; payload: string }
  | { status: "rejected"; reason: string };
export interface AnimatedQrReader {
  receive: (frame: string) => Progress;
}
export const createAnimatedQrReader = async (): Promise<AnimatedQrReader> => {
  const { URDecoder } = await loadUr();
  let dec = new URDecoder();
  const reset = (reason: string): Progress => {
    dec = new URDecoder();
    return { status: "rejected", reason };
  };
  return {
    receive: (frame) => {
      try {
        if (!dec.receivePart(frame.trim().toLowerCase()))
          return { status: "rejected", reason: "part refused" };
      } catch (e) {
        return {
          status: "rejected",
          reason: e instanceof Error ? e.message : "part threw",
        };
      }
      if (dec.isError()) return reset("decode failed");
      if (!dec.isComplete()) {
        const exp = dec.expectedPartCount();
        return {
          status: "collecting",
          received: dec.receivedPartIndexes().length,
          expected: exp > 0 ? exp : null,
        };
      }
      try {
        const bytes = dec.resultUR().decodeCBOR();
        return { status: "done", payload: new TextDecoder().decode(bytes) };
      } catch {
        return reset("not a byte string");
      }
    },
  };
};
