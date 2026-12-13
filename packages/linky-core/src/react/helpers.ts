import * as LR from "@linky-fit/linkstr-react";
import { Option } from "effect";
import { AsyncResult, type Atom } from "effect/reactivity";
import React from "react";
import type { Translate } from "../i18n/index";
import * as Insp from "../inspector/inspector";
import { navIntentsAtom, type NavIntents } from "../state/shell/navIntents";
import { getUnknownErrorMessage } from "../utils/unknown";
import { useLatest } from "./useLatest";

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

export const formatErrorStatus = (t: Translate, err: unknown, fb = "unknown") =>
  `${t("errorPrefix")}: ${getUnknownErrorMessage(err, fb)}`;

export const useSerialPasses = <O>(
  owner: O | null,
  pass: (owner: O, isCancelled: () => boolean) => Promise<number | null>,
): (() => void) => {
  const passRef = useLatest(pass);
  const kickRef = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    if (owner === null) return;
    let off = false;
    let run = false;
    let again = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const kick = () => {
      if (off) return;
      if (run) {
        again = true;
        return;
      }
      run = true;
      clearTimeout(timer);
      void (async () => {
        let ms: number | null = null;
        try {
          do {
            again = false;
            ms = await passRef.current(owner, () => off);
          } while (again && !off);
        } finally {
          run = false;
        }
        if (!off && ms !== null) timer = setTimeout(kick, ms);
      })();
    };
    kickRef.current = kick;
    kick();
    return () => {
      off = true;
      clearTimeout(timer);
    };
  }, [owner, passRef]);
  return React.useCallback(() => kickRef.current(), []);
};
