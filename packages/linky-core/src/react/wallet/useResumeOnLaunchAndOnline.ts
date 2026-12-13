import { useEffect, useMemo, useRef } from "react";
import { useLatest } from "../useLatest";

export type SubscribeReconnect = (listener: () => void) => () => void;
export const useResumeOnLaunchAndOnline = (
  resume: (() => void) | null | undefined,
  sub: SubscribeReconnect,
) => {
  const ranRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!resume) return;
    if (ranRef.current !== resume) (ranRef.current = resume)();
    return sub(resume);
  }, [resume, sub]);
};
export const useResumedPoll = <T>(
  ready: T | null,
  run: (v: T) => Promise<void>,
  sub: SubscribeReconnect,
  active: boolean,
  getDelay: (t0: number, n: number) => number,
  key?: string,
) => {
  const ref = useLatest({ run, getDelay });
  const busy = useRef<Promise<void> | null>(null);
  const pass = useMemo(() => {
    const clear = () => (busy.current = null);
    return ready
      ? () => (busy.current ??= ref.current.run(ready).finally(clear))
      : null;
  }, [ready, ref]);
  useResumeOnLaunchAndOnline(pass, sub);
  useEffect(() => {
    if (!active || !pass) return;
    const t0 = Date.now();
    let dead = false;
    let n = 0;
    let t: ReturnType<typeof setTimeout> | undefined;
    const go = () => (t = setTimeout(tick, ref.current.getDelay(t0, n++)));
    const tick = () => void pass().then(() => !dead && go());
    (key !== undefined ? tick : go)();
    return () => {
      dead = true;
      clearTimeout(t);
    };
  }, [active, key, pass, ref]);
};
