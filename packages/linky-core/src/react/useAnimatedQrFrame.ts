import { useEffect, useState } from "react";
import {
  ANIMATED_QR_FRAME_MS,
  createAnimatedQrFrames,
} from "../lib/animatedQr";

/** The NUT-16 frame of `payload` to show now, advancing on a timer; null until the first frame or without a payload. */
export const useAnimatedQrFrame = (payload: string | null): string | null => {
  const [frame, setFrame] = useState<{
    readonly payload: string;
    readonly value: string;
  } | null>(null);
  useEffect(() => {
    if (payload === null) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    let current = true;
    void createAnimatedQrFrames(payload).then((frames) => {
      if (!current) return;
      const show = () => setFrame({ payload, value: frames.next() });
      show();
      timer = setInterval(show, ANIMATED_QR_FRAME_MS);
    });
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [payload]);
  return frame !== null && frame.payload === payload ? frame.value : null;
};
