import { useEffect, useState } from "react";
import {
  ANIMATED_QR_FRAME_MS,
  createAnimatedQrFrames,
} from "../lib/animatedQr";

export interface AnimatedQrFrame {
  readonly value: string;
  /** The frame's place in the loop, from 1 to `total`. */
  readonly position: number;
  readonly total: number;
}

/** The NUT-16 frame of `payload` to show now, advancing on a timer; null until the first frame or without a payload. */
export const useAnimatedQrFrame = (
  payload: string | null,
): AnimatedQrFrame | null => {
  const [frame, setFrame] = useState<{
    readonly payload: string;
    readonly shown: AnimatedQrFrame;
  } | null>(null);
  useEffect(() => {
    if (payload === null) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    let current = true;
    void createAnimatedQrFrames(payload).then((frames) => {
      if (!current) return;
      const total = frames.length;
      let index = 0;
      const show = () => {
        const value = frames[index];
        if (value === undefined) return;
        setFrame({ payload, shown: { value, position: index + 1, total } });
        index = (index + 1) % total;
      };
      show();
      timer = setInterval(show, ANIMATED_QR_FRAME_MS);
    });
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [payload]);
  return frame !== null && frame.payload === payload ? frame.shown : null;
};
