import * as C from "@cashu/cashu-ts";
import { Context, Duration, Effect, Exit, Layer, Schema } from "effect";
import * as D from "../domain";
import { Inspector } from "../inspector/Inspector";
import * as Core from "../internal/core";
import {
  createFastDeterministicOutput,
  makeFastOutputDataCreator,
} from "../internal/fastBlind";
import * as P from "../ports";

export class MintInfo extends Schema.Class<MintInfo>("MintInfo")({
  url: D.MintUrl,
  name: Schema.NullOr(Schema.String),
  inputFeePpk: Schema.NullOr(Schema.Natural),
  supportsMpp: Schema.Boolean,
  supportsP2pk: Schema.Boolean,
  isFakeLightning: Schema.Boolean,
  iconUrl: Schema.NullOr(Schema.String),
}) {}
export const GENERIC_MINT_ICON_DATA_URL =
  "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0%' stop-color='%2314b8a6'/><stop offset='100%' stop-color='%230ea5e9'/></linearGradient></defs><rect width='64' height='64' rx='32' fill='url(%23g)'/><path d='M21 44V20h6l5 10 5-10h6v24h-5V29l-4.5 8h-3L26 29v15z' fill='white'/></svg>";
const ICON_OVERRIDES = {
  "cashu.cz": "https://cashu.cz/icon.webp",
  "testnut.cashu.space":
    "https://image.nostr.build/46ee47763c345d2cfa3317f042d332003f498ee281fb42808d47a7d3b9585911.png",
  "mint.minibits.cash":
    "https://play-lh.googleusercontent.com/raLGxOOzbxOsEx25gr-rISzJOdbgVPG11JHuI2yV57TxqPD_fYBof9TRh-vUE-XyhgmN=w40-h480-rw",
  "linky.cashu.cz": "https://linky-weld.vercel.app/icon.svg",
  "kashu.me":
    "https://image.nostr.build/ca72a338d053ffa0f283a1399ebc772bef43814e4998c1fff8aa143b1ea6f29e.jpg",
  "cashu.21m.lol":
    "https://em-content.zobj.net/source/apple/391/zany-face_1f92a.png",
} as const;
const icons = new Map(Object.entries(ICON_OVERRIDES));
export const getMintIconOverride = (host: string | null) =>
  host ? (icons.get(host.toLowerCase()) ?? null) : null;
const ICON_KEYS = [
  "icon_url",
  "iconUrl",
  "icon",
  "logo",
  "image",
  "image_url",
  "imageUrl",
];
type SearchObj = { [key: string]: SearchVal };
type SearchVal =
  | SearchObj
  | boolean
  | number
  | string
  | null
  | undefined
  | SearchVal[];
const isSearchable = (v: unknown): v is SearchObj | SearchVal[] =>
  typeof v === "object" && v !== null;
export const findMintInfoIconValue = (
  value: unknown,
  seen: Set<SearchObj | SearchVal[]>,
): string | null => {
  if (!isSearchable(value) || seen.has(value)) return null;
  seen.add(value);
  if (!Array.isArray(value)) {
    for (const k of ICON_KEYS) {
      const r = value[k];
      if (typeof r === "string" && r.trim()) return r.trim();
    }
  }
  for (const inner of Object.values(value)) {
    const found = findMintInfoIconValue(inner, seen);
    if (found) return found;
  }
  return null;
};
export const isTestMintUrl = (mint: string) => {
  try {
    return ["localhost", "127.0.0.1", "testnut.cashu.space"].includes(
      new URL(mint).hostname.toLowerCase(),
    );
  } catch {
    return false;
  }
};
type WalletWithProbe = C.Wallet & {
  probeLastSignedCounter?: (
    start: number,
    count: number,
    ksId: string,
  ) => Promise<number | null>;
};
export const loadWallet = async (args: {
  Mint: typeof C.Mint;
  Wallet: typeof C.Wallet;
  bip39seed?: Uint8Array;
  mintUrl: string;
  unit?: string | null;
  timeoutMs?: number;
}): Promise<WalletWithProbe> => {
  const opts: NonNullable<ConstructorParameters<typeof C.Wallet>[1]> = {};
  if (args.unit?.trim()) opts.unit = args.unit.trim();
  if (args.bip39seed) opts.bip39seed = args.bip39seed;
  const fast = makeFastOutputDataCreator();
  if (fast) opts.outputDataCreator = fast;
  const mint = new args.Mint(args.mintUrl);
  const base = new args.Wallet(mint, opts);
  const { bip39seed } = args;
  const wallet: WalletWithProbe =
    bip39seed && typeof mint.restore === "function"
      ? Object.assign(base, {
          probeLastSignedCounter: async (
            start: number,
            count: number,
            ksId: string,
          ) => {
            const outs = Array.from(
              { length: count },
              (_, i) =>
                createFastDeterministicOutput(0, bip39seed, start + i, ksId)
                  .blindedMessage,
            );
            const { outputs: signed } = await mint.restore({ outputs: outs });
            const set = new Set(signed.map((x) => x.B_));
            for (let i = count - 1; i >= 0; i -= 1)
              if (outs[i] && set.has(outs[i].B_)) return start + i;
            return null;
          },
        })
      : base;
  const ms = args.timeoutMs ?? 15_000;
  const ctrl = new AbortController();
  const req: unknown = Reflect.get(mint, "_request");
  if (typeof req === "function") {
    const loadReq: C.RequestFn = (o) =>
      Reflect.apply(req, mint, [{ ...o, signal: ctrl.signal }]);
    const [pI, pKs, pK] = [
      mint.getInfo.bind(mint),
      mint.getKeySets.bind(mint),
      mint.getKeys.bind(mint),
    ];
    mint.getInfo = (r) => pI(r ?? loadReq);
    mint.getKeySets = (r) => pKs(r ?? loadReq);
    mint.getKeys = (id, url, r) => pK(id, url, r ?? loadReq);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const loading = wallet.loadMint();
    loading.catch(() => {});
    await Promise.race([
      loading,
      new Promise<never>((_, rej) => {
        timer = setTimeout(() => {
          const t = new Error(`mint load timed out after ${ms} ms`);
          t.name = "TimeoutError";
          ctrl.abort(t);
          rej(t);
        }, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    ctrl.abort();
    for (const k of ["getInfo", "getKeySets", "getKeys"])
      Reflect.deleteProperty(mint, k);
  }
  return wallet;
};
const SEEN_MINTS = "linkshu.seenMints.";
export const seenMintKey = (mint: D.MintUrl) =>
  SEEN_MINTS + encodeURIComponent(mint);
export interface LoadedWallet extends Pick<
  C.Wallet,
  | "keysetId"
  | "getMintInfo"
  | "loadMint"
  | "prepareSwapToSend"
  | "selectProofsToSend"
  | "createMintQuoteBolt11"
  | "createLockedMintQuote"
  | "createMeltQuoteBolt11"
  | "checkMeltQuoteBolt11"
  | "meltProofsBolt11"
  | "restore"
  | "batchRestore"
> {
  readonly keyChain: Pick<C.KeyChain, "getKeysets" | "ensureKeysetKeys">;
  prepareSwapToReceive(
    token: string,
    c?: C.ReceiveConfig,
    o?: C.OutputType,
  ): Promise<C.SwapPreview>;
  completeSwap(p: C.SwapPreview, privkey?: string): Promise<C.SendResponse>;
  checkMintQuoteBolt11(quote: string): Promise<C.MintQuoteBolt11Response>;
  mintProofsBolt11(
    a: C.AmountLike,
    q: string,
    c?: C.MintProofsConfig,
    o?: C.OutputType,
  ): Promise<C.Proof[]>;
  checkProofsStates(
    ps: Array<Pick<C.ProofLike, "secret" | "id">>,
  ): Promise<C.ProofState[]>;
  readonly mint: {
    readonly webSocketConnection: Pick<C.WSConnection, "onClose"> | undefined;
    disconnectWebSocket(): void;
    restore(payload: C.PostRestorePayload): Promise<C.PostRestoreResponse>;
  };
  readonly on: Pick<C.Wallet["on"], "mintQuoteUpdates">;
  probeLastSignedCounter?(
    start: number,
    count: number,
    keysetId: string,
  ): Promise<number | null>;
}
const decKs = Schema.decodeUnknownOption(D.KeysetId);
export const mintRejected = (mint: D.MintUrl, detail: string) =>
  new D.MintRejected({ mint, code: null, detail });
export const mintCall = <A>(mint: D.MintUrl, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (e) => classifyMintError(mint, e) });
export const boundedMintCall =
  (mint: D.MintUrl, duration: Duration.Input, detail: string) =>
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | D.MintUnreachable, R> =>
    Effect.timeoutOrElse(effect, {
      duration,
      orElse: () => Effect.fail(new D.MintUnreachable({ mint, detail })),
    });
export const boundKeysetId = (mint: D.MintUrl, w: LoadedWallet) => {
  const d = decKs(w.keysetId);
  return d._tag === "Some"
    ? Effect.succeed(d.value)
    : Effect.fail(
        mintRejected(mint, `wallet bound to non-hex keyset id "${w.keysetId}"`),
      );
};
export const scopeOf = (
  mint: D.MintUrl,
  w: LoadedWallet,
  unit = Core.sat,
): Effect.Effect<Core.CounterScope, D.MintRejected> =>
  Effect.map(boundKeysetId(mint, w), (keysetId) => ({ mint, unit, keysetId }));
export const supportsNut = (w: LoadedWallet, nut: 7 | 11 | 20) => {
  try {
    return w.getMintInfo().isSupported(nut).supported;
  } catch {
    return false;
  }
};
export const supportsP2pk = (w: LoadedWallet) => supportsNut(w, 11);
export const collectKnownMints = (
  kv: P.KeyValueStoreService,
  ps: P.ProofStoreService,
  ops: P.OperationStoreService,
): Effect.Effect<ReadonlyArray<D.MintUrl>> =>
  Effect.gen(function* () {
    const mints = new Set<D.MintUrl>();
    for (const p of yield* ps.loadUnspent) mints.add(p.mint);
    for (const op of yield* ops.loadAll) {
      mints.add(op.mint);
      if (op.sourceMint) mints.add(op.sourceMint);
    }
    for (const k of yield* kv.listKeys(SEEN_MINTS)) {
      const v = yield* kv.get(k);
      const m = v ? D.parseMintUrl(v) : null;
      if (m) mints.add(m);
    }
    return [...mints].sort();
  });
export const classifyMintError = (
  mint: D.MintUrl,
  e: unknown,
): D.MintUnreachable | D.MintRejected => {
  const detail = Core.errorMessage(e, "unknown mint error");
  if (e instanceof C.MintOperationError)
    return new D.MintRejected({ mint, code: e.code, detail });
  if (e instanceof C.HttpResponseError)
    return e.status >= 500
      ? new D.MintUnreachable({ mint, detail })
      : mintRejected(mint, detail);
  if (
    e instanceof C.NetworkError ||
    e instanceof TypeError ||
    (e instanceof Error &&
      (e.name === "AbortError" || e.name === "TimeoutError"))
  )
    return new D.MintUnreachable({ mint, detail });
  return mintRejected(mint, detail);
};
// NUT-13 derives secrets without mint URL; reject mints listing another mint's keyset.
const foreignProof = (
  mint: D.MintUrl,
  w: LoadedWallet,
  ps: ReadonlyArray<P.StoredProof>,
) => {
  const listed = new Set(w.keyChain.getKeysets().map(({ id }) => id));
  const oldest = new Map<string, P.StoredProof>();
  for (const p of ps) {
    const cur = oldest.get(p.keysetId);
    if (listed.has(p.keysetId) && (!cur || Core.isOlderProof(p, cur)))
      oldest.set(p.keysetId, p);
  }
  return [...oldest.values()].find((p) => p.mint !== mint);
};
export const makeWalletInstances = (
  kv: P.KeyValueStoreService,
  load: (mint: D.MintUrl, unit: D.CurrencyUnit) => Promise<LoadedWallet>,
  oldestByKeysets: P.ProofStoreService["findOldestByKeysets"],
) => {
  const inFlight = new Map<string, Promise<LoadedWallet>>();
  const rejectForeign = (mint: D.MintUrl, w: LoadedWallet) => {
    const ks = w.keyChain.getKeysets().flatMap(({ id }) => {
      const d = decKs(id);
      return d._tag === "Some" ? [d.value] : [];
    });
    return Effect.flatMap(oldestByKeysets(ks), (ps) => {
      const f = foreignProof(mint, w, ps);
      return f
        ? Effect.fail(
            new D.MintRejected({
              mint,
              code: null,
              detail: `its keyset belongs to ${f.mint}`,
              keysetOwner: f.mint,
            }),
          )
        : Effect.void;
    });
  };
  return {
    get: (mint: D.MintUrl, unit: D.CurrencyUnit) =>
      Effect.suspend(() => {
        const key = `${mint}|${unit}`;
        const cached = inFlight.get(key);
        const loading = cached ?? load(mint, unit);
        if (!cached) inFlight.set(key, loading);
        return mintCall(mint, () => loading).pipe(
          Effect.onExit((exit) =>
            Exit.isSuccess(exit)
              ? Effect.void
              : Effect.sync(() =>
                  inFlight.get(key) === loading
                    ? inFlight.delete(key)
                    : undefined,
                ),
          ),
          Effect.tap((w) => rejectForeign(mint, w)),
          Effect.tap(() =>
            cached ? Effect.void : kv.set(seenMintKey(mint), mint),
          ),
        );
      }),
    loadFresh: (mint: D.MintUrl, unit: D.CurrencyUnit) =>
      mintCall(mint, () => load(mint, unit)),
  };
};
export class WalletInstances extends Context.Service<WalletInstances>()(
  "linkshu/internal/WalletInstances",
  {
    make: Effect.gen(function* () {
      const { bip39Seed } = yield* P.CashuSeed;
      return makeWalletInstances(
        yield* P.KeyValueStore,
        (mint, unit) =>
          loadWallet({
            Mint: C.Mint,
            Wallet: C.Wallet,
            mintUrl: mint,
            unit,
            bip39seed: bip39Seed,
          }),
        (yield* P.ProofStore).findOldestByKeysets,
      );
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
const boundKs = (w: LoadedWallet) =>
  w.keyChain.getKeysets().find((k) => k.id === w.keysetId);
const ppkMap = (w: LoadedWallet) =>
  new Map(w.keyChain.getKeysets().map((k) => [k.id, k.fee]));
const netWorth = (w: LoadedWallet) => {
  const m = ppkMap(w);
  return (p: { readonly id: string; readonly amount: number }) =>
    p.amount - (m.get(p.id) ?? 0) / 1000;
};
const splitLen = (w: LoadedWallet, a: number) => {
  const ks = boundKs(w);
  if (!ks?.hasKeys) return null;
  try {
    return C.splitAmount(a, ks.keys).length;
  } catch {
    return null;
  }
};
export const inputFeeAllowance = (w: LoadedWallet, count: number) => {
  const ppk = boundKs(w)?.fee ?? 0;
  return ppk <= 0 ? 0 : Math.ceil((ppk * count) / 1000);
};
export const inputFeeForProofs = (
  w: LoadedWallet,
  ps: ReadonlyArray<{ readonly id: string }>,
) => {
  const m = ppkMap(w);
  return Math.ceil(ps.reduce((s, p) => s + (m.get(p.id) ?? 0), 0) / 1000);
};
export const proofsWorthSpending = <
  X extends { readonly id: string; readonly amount: number },
>(
  w: LoadedWallet,
  ps: ReadonlyArray<X>,
) => ps.filter((p) => netWorth(w)(p) > 0);
export const selectionInputFee = (
  w: LoadedWallet,
  ps: ReadonlyArray<{ readonly id: string; readonly amount: number }>,
  target: number,
) => {
  const nw = netWorth(w);
  const worthy = ps.filter((p) => nw(p) > 0);
  const cutoff = Math.min(...worthy.map(nw).filter((v) => v >= target));
  return inputFeeForProofs(
    w,
    worthy.filter((p) => nw(p) <= cutoff),
  );
};
export const feeInclusiveTotal = (w: LoadedWallet, amount: number) => {
  const outs = splitLen(w, amount);
  if (outs === null) return amount;
  let fee = inputFeeAllowance(w, outs);
  while (
    inputFeeAllowance(w, outs + (fee === 0 ? 0 : (splitLen(w, fee) ?? 0))) > fee
  )
    fee += 1;
  return amount + fee;
};
export const inputFeeForAmount = (w: LoadedWallet, amount: number) => {
  const c = splitLen(w, amount);
  return c === null ? 0 : inputFeeAllowance(w, c);
};
const buildMintInfo = (mint: D.MintUrl, w: LoadedWallet) => {
  const pub = w.getMintInfo();
  const raw = pub.cache;
  const adv = JSON.stringify(raw).toLowerCase();
  const icon = findMintInfoIconValue(raw, new Set());
  let iconUrl: string | null = null;
  if (icon) {
    try {
      iconUrl = new URL(icon, mint).toString();
    } catch {
      iconUrl = null;
    }
  }
  return new MintInfo({
    url: mint,
    name: typeof raw.name === "string" && raw.name.length > 0 ? raw.name : null,
    inputFeePpk: boundKs(w)?.fee ?? null,
    supportsMpp: pub.isSupported(15).supported,
    supportsP2pk: supportsP2pk(w),
    isFakeLightning:
      isTestMintUrl(mint) ||
      adv.includes("fakewallet") ||
      adv.includes("all your lightning invoices will always be marked paid"),
    iconUrl,
  });
};
export const validationDeps = {
  proofStore: P.ProofStore,
  operationStore: P.OperationStore,
  instances: WalletInstances,
  inspector: Inspector.orNoop,
};
export const walletDeps = Effect.all({
  kv: P.KeyValueStore,
  ...validationDeps,
});
const makeMints = Effect.gen(function* () {
  const { kv, proofStore, operationStore, instances, inspector } =
    yield* walletDeps;
  return {
    info: (mint: D.MintUrl) =>
      instances.get(mint, Core.sat).pipe(
        Effect.map((w) => buildMintInfo(mint, w)),
        Core.inspectOperation(inspector, "mints.info", { mint }),
      ),
    fetchInfo: (mint: D.MintUrl) =>
      instances.loadFresh(mint, Core.sat).pipe(
        Effect.map((w) => buildMintInfo(mint, w)),
        Core.inspectOperation(inspector, "mints.fetchInfo", { mint }),
      ),
    knownMints: collectKnownMints(kv, proofStore, operationStore),
    addKnownMint: (mint: D.MintUrl) =>
      kv
        .set(seenMintKey(mint), mint)
        .pipe(Core.inspectOperation(inspector, "mints.addKnownMint", { mint })),
    removeKnownMint: (mint: D.MintUrl): Effect.Effect<void, D.MintInUse> =>
      Effect.all({
        proofCount: Effect.map(
          proofStore.loadUnspent,
          (ps) => ps.filter((p) => p.mint === mint).length,
        ),
        deferredReceiveCount: Effect.map(
          operationStore.loadAll,
          (ops) =>
            ops.filter(
              (o) =>
                o.mint === mint &&
                o.kind === "deferredReceive" &&
                o.status === "pending",
            ).length,
        ),
      }).pipe(
        Effect.flatMap((u) =>
          u.proofCount > 0 || u.deferredReceiveCount > 0
            ? Effect.fail(new D.MintInUse({ mint, ...u }))
            : kv.remove(seenMintKey(mint)),
        ),
        Core.inspectOperation(inspector, "mints.removeKnownMint", { mint }),
      ),
  } as const;
});
/** Mint info, fee metadata, and known-mint registry. */
export class Mints extends Context.Service<Mints>()("linkshu/Mints", {
  make: makeMints,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(WalletInstances.layer),
  );
}
