import { Effect, Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { diagLiveRead } from "../../diagnostics/evoluDiagnostics";
import { keepRead } from "../platform";
type Subscribe = (listener: () => void) => () => void;
export interface LiveSource<A> {
  readonly all: Effect.Effect<A, unknown>;
  readonly subscribe: Subscribe;
}
const NO_ROWS: ReadonlyArray<never> = [];
export const changesAtom = <R, E>(
  repository: Atom.Atom<AsyncResult.AsyncResult<R, E>>,
  subscribe: (repository: R) => Subscribe,
) =>
  Atom.make((get): number => {
    const result = get(repository);
    if (!AsyncResult.isSuccess(result)) return 0;
    get.addFinalizer(
      subscribe(result.value)(() =>
        // Dependents re-read after Evolu's change callback, not inside it.
        queueMicrotask(() =>
          get.setSelf(Option.getOrElse(get.self<number>(), () => 0) + 1),
        ),
      ),
    );
    return 0;
  });
export const liveAtom = <R, E, A>(
  repository: Atom.Atom<AsyncResult.AsyncResult<R, E>>,
  source: (repository: R) => LiveSource<A>,
  label?: string,
) => {
  const changes = changesAtom(repository, (r) => source(r).subscribe);
  return Atom.keepAlive(
    Atom.make((get) =>
      Effect.gen(function* () {
        get(changes);
        const current = yield* get.result(repository);
        const startedAt = performance.now();
        const value = yield* source(current).all;
        if (label !== undefined) diagLiveRead(label, startedAt, value);
        return value;
      }),
    ),
  );
};
export const liveRowsAtom = <A>(
  live: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<A>, unknown>>,
) =>
  keepRead((get) =>
    Option.getOrElse(AsyncResult.value(get(live)), () => NO_ROWS),
  );
export const liveTableAtom = <A, E>(
  repository: Atom.Atom<
    AsyncResult.AsyncResult<LiveSource<ReadonlyArray<A>>, E>
  >,
  label?: string,
) => liveRowsAtom(liveAtom(repository, (r) => r, label));
