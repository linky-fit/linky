import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { reportAppLog } from "../inspector/appLog";
import type { KeyValuePort, PlatformPorts } from "../platform/ports";
export const tag = <T extends string>(_tag: T) => ({ _tag });
export const keep = <A>(v: A) => Atom.keepAlive(Atom.make(v));
export const keepRead = <A>(f: (get: Atom.AtomContext) => A) =>
  Atom.keepAlive(Atom.readable(f));
export const selfOf = <A>(get: Atom.AtomContext) =>
  Option.getOrUndefined(get.self<A>());
export const asyncVal = <A, E>(r: AsyncResult.AsyncResult<A, E>) =>
  Option.getOrNull(AsyncResult.value(r));
export const logApp = (
  t: string,
  summary: string,
  payload: unknown = null,
  links?: Record<string, string | string[]>,
) =>
  reportAppLog(
    links ? { tag: t, summary, links, payload } : { tag: t, summary, payload },
  );
export const mapAsync2 = <A, B, E1, E2, R>(
  a: Atom.Atom<AsyncResult.AsyncResult<A, E1>>,
  b: Atom.Atom<AsyncResult.AsyncResult<B, E2>>,
  f: (a: A, b: B, get: Atom.AtomContext) => R,
) =>
  Atom.readable((get) =>
    AsyncResult.map(AsyncResult.all([get(a), get(b)]), ([va, vb]) =>
      f(va, vb, get),
    ),
  );
export const mapAsync3 = <A, B, C, E1, E2, E3, R>(
  a: Atom.Atom<AsyncResult.AsyncResult<A, E1>>,
  b: Atom.Atom<AsyncResult.AsyncResult<B, E2>>,
  c: Atom.Atom<AsyncResult.AsyncResult<C, E3>>,
  f: (a: A, b: B, c: C, get: Atom.AtomContext) => R,
) =>
  Atom.readable((get) =>
    AsyncResult.map(AsyncResult.all([get(a), get(b), get(c)]), ([va, vb, vc]) =>
      f(va, vb, vc, get),
    ),
  );
export const platformAtom: Atom.Atom<PlatformPorts> = keepRead((get) =>
  Option.getOrThrowWith(
    get.self<PlatformPorts>(),
    () => new Error("platformAtom is seeded by makeAppRegistry"),
  ),
);
export const kvSeededAtom = <A>(
  read: (kv: KeyValuePort, ports: PlatformPorts) => A,
  persist?: (kv: KeyValuePort, value: A) => void,
  { persistSeed = false }: { readonly persistSeed?: boolean } = {},
): Atom.Writable<A> =>
  Atom.keepAlive(
    Atom.writable(
      (get) =>
        Option.getOrElse(get.self<A>(), () => {
          const p = get(platformAtom);
          const seed = read(p.kv, p);
          if (persistSeed) persist?.(p.kv, seed);
          return seed;
        }),
      (ctx, v: A) => {
        persist?.(ctx.get(platformAtom).kv, v);
        ctx.setSelf(v);
      },
    ),
  );
export const lazyStateAtom = <A>(
  init: (get: Atom.AtomContext) => A,
): Atom.Writable<A> =>
  Atom.keepAlive(
    Atom.writable(
      (get) => Option.getOrElse(get.self<A>(), () => init(get)),
      (ctx, v: A) => ctx.setSelf(v),
    ),
  );
