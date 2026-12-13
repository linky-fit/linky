import * as LR from "@linky-fit/linkstr-react";
import { Option } from "effect";
import { AsyncResult, type Atom } from "effect/reactivity";
import React from "react";
import * as Insp from "../inspector/inspector";
import { navIntentsAtom, type NavIntents } from "../state/shell/navIntents";

export const useAsyncAtom = <A, E>(
  a: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
) => Option.getOrNull(AsyncResult.value(LR.useAtomValue(a)));

export const useAtomPatch = <T>(a: Atom.Writable<T>) => {
  const set = LR.useAtomSet(a);
  return React.useCallback(
    (p: Partial<T>) => set((c) => ({ ...c, ...p })),
    [set],
  );
};

export const useRegistry = () => React.useContext(LR.RegistryContext);

export const useExclusiveRun = () => {
  const ref = React.useRef(false);
  return React.useCallback(async (fn: () => Promise<void>) => {
    if (ref.current) return;
    ref.current = true;
    try {
      await fn();
    } finally {
      ref.current = false;
    }
  }, []);
};

export const useSetNavIntent = <K extends keyof NavIntents>(key: K) => {
  const set = LR.useAtomSet(navIntentsAtom);
  return React.useCallback(
    (v: NavIntents[K]) => set((c) => (c[key] === v ? c : { ...c, [key]: v })),
    [key, set],
  );
};

export const useReadNavIntent = <K extends keyof NavIntents>(key: K) => {
  const reg = useRegistry();
  return React.useCallback(
    (): NavIntents[K] => reg.get(navIntentsAtom)[key],
    [key, reg],
  );
};

export const emitInspector = (row: Omit<Insp.InspectorRow, "at">): void => {
  if (Insp.getInspectorEmissionEnabled())
    Insp.reportInspectorRows([{ at: Date.now(), ...row }]);
};

/** Coalesce kicks during a pass and cancel scheduled retries when the owner changes. */
export const useSerialPasses = <Owner>(
  owner: Owner | null,
  pass: (owner: Owner, isCancelled: () => boolean) => Promise<number | null>,
): (() => void) => {
  const passRef = React.useRef(pass);
  React.useEffect(() => {
    passRef.current = pass;
  });
  const kickRef = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    if (owner === null) return;
    let cancelled = false;
    let running = false;
    let again = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const isCancelled = () => cancelled;
    const kick = () => {
      if (cancelled) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      clearTimeout(timeoutId);
      void (async () => {
        let delayMs: number | null = null;
        try {
          do {
            again = false;
            delayMs = await passRef.current(owner, isCancelled);
          } while (again && !cancelled);
        } finally {
          running = false;
        }
        if (!cancelled && delayMs !== null) {
          timeoutId = setTimeout(kick, delayMs);
        }
      })();
    };
    kickRef.current = kick;
    kick();
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [owner]);
  return React.useCallback(() => kickRef.current(), []);
};
