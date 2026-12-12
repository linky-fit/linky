import { Effect } from "effect";
import { useEffect, useMemo, useState } from "react";
import type { CoreSchema, ScopeRegistry, ShardStore } from "../core";

export interface LiveSource<A> {
  readonly all: Effect.Effect<A>;
  readonly subscribe: (listener: () => void) => () => void;
}

export const useLiveValue = <A>(source: LiveSource<A>, initial: A): A => {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    let latest = 0;
    const read = () => {
      const seq = ++latest;
      void Effect.runPromise(source.all).then((next) => {
        if (seq === latest) setValue(next);
      });
    };
    read();
    const unsub = source.subscribe(read);
    return () => {
      latest += 1;
      unsub();
    };
  }, [source]);
  return value;
};

const NO_ROWS: ReadonlyArray<never> = [];

export const useRepositoryRows = <Row>(
  repository: LiveSource<ReadonlyArray<Row>>,
): ReadonlyArray<Row> => useLiveValue(repository, NO_ROWS);

export const useHydrated = <
  S extends CoreSchema,
  R extends ScopeRegistry<keyof S & string>,
>(
  store: ShardStore<S, R>,
): boolean =>
  useLiveValue(
    useMemo(
      () => ({ all: store.hydrated, subscribe: store.subscribeHydration }),
      [store],
    ),
    false,
  );
