import { Context, Duration, Effect, Layer, Schema as S } from "effect";
import { Proof } from "./codec";
import * as D from "./domain";
import { Envelope } from "./envelope";
import * as Core from "./internal/core";
import * as Flows from "./internal/flows";
import { Autoswap, Melt, Topup } from "./melt";
import { Receive } from "./receive";
import { ReclaimReport, Tokens, Validation } from "./tokens";

// --- Send ---
export class SendDraft extends S.Class<SendDraft>("SendDraft")({
  mint: D.MintUrl,
  amount: D.Amount,
  memo: S.optional(S.NonEmptyString),
  produceAs: S.Literals(["issued", "pending"]),
  lockTo: S.optional(D.P2pkPubkey),
  includeRecipientFee: S.optional(S.Boolean),
}) {}
export class SendReceipt extends S.Class<SendReceipt>("SendReceipt")({
  operationId: D.OperationId,
  tokenText: D.TokenText,
  proofs: S.Array(Proof),
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  amount: D.Amount,
  lockTo: S.NullOr(D.P2pkPubkey),
  changeAmount: D.NonNegativeAmount,
  feePaid: D.NonNegativeAmount,
}) {}
export const SendError = S.Union([
  D.InsufficientFunds,
  D.AmountConsumedByFee,
  D.LockingUnsupported,
  D.MintUnreachable,
  D.MintRejected,
  D.CounterLockTimeout,
]);
export type SendError = typeof SendError.Type;
export interface PlanSendMintArgs {
  readonly balances: ReadonlyArray<{
    readonly mint: D.MintUrl;
    readonly amount: number;
  }>;
  readonly amount: number;
  readonly isPreferredMint?: (mint: D.MintUrl) => boolean;
}
/** Mints covering `amount`, non-preferred largest-first then preferred. */
export const rankSendMints = ({
  balances,
  amount,
  isPreferredMint = () => false,
}: PlanSendMintArgs): ReadonlyArray<D.MintUrl> =>
  !Number.isFinite(amount) || amount <= 0
    ? []
    : balances
        .filter((b) => b.amount >= amount)
        .sort((a, b) =>
          isPreferredMint(a.mint) !== isPreferredMint(b.mint)
            ? isPreferredMint(a.mint)
              ? 1
              : -1
            : b.amount - a.amount,
        )
        .map((b) => b.mint);
/** First mint of `rankSendMints`; null when no single mint covers `amount`. */
export const planSendMint = (args: PlanSendMintArgs): D.MintUrl | null =>
  rankSendMints(args)[0] ?? null;
const makeSend = Effect.gen(function* () {
  const deps = yield* Core.walletDeps;
  const { instances } = deps;
  const { ins, createOp } = Core.makeTools(deps, "send");
  return {
    send: (d: SendDraft): Effect.Effect<SendReceipt, SendError> =>
      Effect.gen(function* () {
        const w = yield* instances.get(d.mint, Core.sat);
        if (d.lockTo !== undefined && !Core.supportsNut(w, 11))
          return yield* new D.LockingUnsupported({ mint: d.mint });
        const scope = yield* Core.scopeOf(d.mint, w);
        const rFee = Core.inputFeeForAmount(w, d.amount);
        if (d.includeRecipientFee !== true && d.amount <= rFee)
          return yield* Core.consumedByFee(d.mint, d.amount, rFee);
        const spendCtx = Flows.spendCtxOf(deps, w, d.mint, "send");
        const { spendable, available } =
          yield* Flows.selectSpendableProofs(spendCtx);
        const req = d.includeRecipientFee
          ? Core.feeInclusiveTotal(w, d.amount)
          : d.amount;
        if (available < req)
          return yield* Core.shortFunds(d.mint, req, available);
        const sw = yield* Flows.swapProofsForAmount(
          { ...deps, wallet: w, scope },
          {
            amount: d.amount,
            proofs: spendable.map(Core.toDomainProof),
            available,
            ...(d.lockTo ? { lockSendTo: d.lockTo } : {}),
            ...(d.includeRecipientFee ? { includeFees: true } : {}),
          },
        );
        const enc = Core.encodeCashuProofs({
          mint: d.mint,
          unit: Core.sat,
          memo: d.memo ?? null,
          proofs: sw.send,
        });
        if (!enc) return yield* Flows.malformedSwapProofs(d.mint);
        const tr = yield* createOp(
          {
            kind: "send",
            status: d.produceAs,
            mint: d.mint,
            amount: enc.amount,
            tokenText: enc.tokenText,
          },
          "send",
        );
        const handedOut = Core.toNewProofs(
          sw.send,
          d.mint,
          Core.sat,
          "handedOut",
          tr.id,
        );
        if (!handedOut) return yield* Flows.malformedSwapProofs(d.mint);
        const out = yield* Flows.settleSwap(
          spendCtx,
          spendable,
          sw,
          "send-change",
          [{ proofs: handedOut, reason: "send" }],
        );
        const feePaid = out ? available - enc.amount - out.keepAmount : -1;
        if (!out || feePaid < 0)
          return yield* Flows.malformedSwapProofs(d.mint);
        return new SendReceipt({
          operationId: tr.id,
          tokenText: enc.tokenText,
          proofs: enc.proofs,
          mint: d.mint,
          unit: Core.sat,
          amount: enc.amount,
          lockTo: d.lockTo ?? null,
          changeAmount: D.NonNegativeAmount.make(out.keepAmount),
          feePaid: D.NonNegativeAmount.make(feePaid),
        });
      }).pipe(
        ins(
          "send",
          {
            mint: d.mint,
            amount: d.amount,
            produceAs: d.produceAs,
            lockTo: d.lockTo ?? null,
          },
          Core.redactReceipt,
        ),
      ),
  } as const;
});
/** Sends Cashu tokens by swapping exact-amount proofs with deterministic outputs. */
export class Send extends Context.Service<Send>()("linkshu/Send", {
  make: makeSend,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Core.WalletInstances.layer),
  );
}

// --- Mints ---
export class MintInfo extends S.Class<MintInfo>("MintInfo")({
  url: D.MintUrl,
  name: S.NullOr(S.String),
  inputFeePpk: S.NullOr(S.Natural),
  supportsMpp: S.Boolean,
  supportsP2pk: S.Boolean,
  isFakeLightning: S.Boolean,
  iconUrl: S.NullOr(S.String),
}) {}
export const GENERIC_MINT_ICON_DATA_URL =
  "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0%' stop-color='%2314b8a6'/><stop offset='100%' stop-color='%230ea5e9'/></linearGradient></defs><rect width='64' height='64' rx='32' fill='url(%23g)'/><path d='M21 44V20h6l5 10 5-10h6v24h-5V29l-4.5 8h-3L26 29v15z' fill='white'/></svg>";
const icons = new Map(
  Object.entries({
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
  }),
);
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
  if (!Array.isArray(value))
    for (const k of ICON_KEYS) {
      const r = value[k];
      if (typeof r === "string" && r.trim()) return r.trim();
    }
  for (const inner of Object.values(value)) {
    const found = findMintInfoIconValue(inner, seen);
    if (found) return found;
  }
  return null;
};
export const isTestMintUrl = (mint: string) =>
  Core.tryOr(
    () =>
      ["localhost", "127.0.0.1", "testnut.cashu.space"].includes(
        new URL(mint).hostname.toLowerCase(),
      ),
    false,
  );
const buildMintInfo = (mint: D.MintUrl, w: Core.LoadedWallet) => {
  const pub = w.getMintInfo();
  const raw = pub.cache;
  const adv = JSON.stringify(raw).toLowerCase();
  const icon = findMintInfoIconValue(raw, new Set());
  return new MintInfo({
    url: mint,
    name: typeof raw.name === "string" && raw.name.length > 0 ? raw.name : null,
    inputFeePpk: Core.boundKs(w)?.fee ?? null,
    supportsMpp: pub.isSupported(15).supported,
    supportsP2pk: Core.supportsNut(w, 11),
    isFakeLightning:
      isTestMintUrl(mint) ||
      adv.includes("fakewallet") ||
      adv.includes("all your lightning invoices will always be marked paid"),
    iconUrl: icon
      ? Core.tryOr(() => new URL(icon, mint).toString(), null)
      : null,
  });
};
const makeMints = Effect.gen(function* () {
  const { kv, proofStore, operationStore, instances, inspector } =
    yield* Core.walletDeps;
  const ins = Core.makeIns(inspector, "mints");
  return {
    info: (mint: D.MintUrl) =>
      instances.get(mint, Core.sat).pipe(
        Effect.map((w) => buildMintInfo(mint, w)),
        ins("info", { mint }),
      ),
    fetchInfo: (mint: D.MintUrl) =>
      instances.loadFresh(mint, Core.sat).pipe(
        Effect.map((w) => buildMintInfo(mint, w)),
        ins("fetchInfo", { mint }),
      ),
    knownMints: Core.collectKnownMints(kv, proofStore, operationStore),
    addKnownMint: (mint: D.MintUrl) =>
      kv.set(Core.seenMintKey(mint), mint).pipe(ins("addKnownMint", { mint })),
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
            : kv.remove(Core.seenMintKey(mint)),
        ),
        ins("removeKnownMint", { mint }),
      ),
  } as const;
});
/** Mint info, fee metadata, and known-mint registry. */
export class Mints extends Context.Service<Mints>()("linkshu/Mints", {
  make: makeMints,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Core.WalletInstances.layer),
  );
}

// --- Restore ---
export class RestoreDraft extends S.Class<RestoreDraft>("RestoreDraft")({
  mints: S.optional(S.Array(D.MintUrl)),
}) {}
export class RestoreReport extends S.Class<RestoreReport>("RestoreReport")({
  restoredAmount: D.NonNegativeAmount,
  restoredProofs: S.Int,
  scannedMints: S.Array(D.MintUrl),
  unavailableMints: S.Array(D.MintUrl),
}) {}
export interface RestoreProgress {
  readonly phase: "preparing" | "scanning" | "refreshing";
  readonly completedKeysets: number;
  readonly totalKeysets: number;
  readonly totalMints: number;
}
const isKsId = S.is(D.KeysetId);
const SEED_PREFIXES = [
  Core.DETERMINISTIC_COUNTER_KEY_PREFIX,
  Core.COUNTER_LOCK_KEY_PREFIX,
  Core.RESTORE_CURSOR_KEY_PREFIX,
  Flows.LOST_SWAP_KEY_PREFIX,
];
const makeRestore = Effect.gen(function* () {
  const ctx = yield* Core.walletDeps;
  const { kv, proofStore, operationStore, instances, inspector } = ctx;
  const ins = Core.makeIns(inspector, "restore");
  const restoreKeyset = (
    w: Core.LoadedWallet,
    mint: D.MintUrl,
    keysetId: D.KeysetId,
  ) => {
    const scope: Core.CounterScope = { mint, unit: Core.sat, keysetId };
    return Core.withCounterLock(
      kv,
      scope,
    )(
      Effect.gen(function* () {
        const scan = yield* Core.scanKeyset({
          restoreFrom: (start) =>
            Core.mintCall(mint, () =>
              w.batchRestore(300, 100, start, keysetId),
            ).pipe(
              Effect.flatMap((b) => {
                const proofs = Core.toDomainProofs(b.proofs);
                const last = b.lastCounterWithSignature;
                return proofs
                  ? Effect.succeed({
                      proofs,
                      lastCounterWithSignature:
                        typeof last === "number" && Number.isFinite(last)
                          ? last
                          : null,
                    })
                  : Effect.fail(
                      Core.mintRejected(
                        mint,
                        "mint returned malformed proofs from restore",
                      ),
                    );
              }),
            ),
          proofStates: (ps) => Core.checkProofStates(w, mint, ps),
          knownSecrets: (ps) => Core.knownSecretsOf(proofStore, ps),
          cursor: yield* Core.readStoredInteger(
            kv,
            Core.restoreCursorKey(scope),
            0,
          ),
          counter: yield* Core.readCounter(kv, scope),
        });
        if (scan.status === "unavailable") return null;
        const rows = yield* Core.insertProofs(
          ctx,
          Core.domainToNewProofs(
            scan.proofs,
            mint,
            Core.sat,
            "available",
            null,
          ),
          "restore",
        );
        if (scan.nextCursor !== null) {
          yield* Core.advanceRestoreCursor(kv, scope, scan.nextCursor);
          yield* Core.advanceCounterTo(
            kv,
            inspector,
            scope,
            scan.nextCursor,
            "restore",
          );
        }
        return {
          proofIds: rows.map((p) => p.id),
          amount: Core.totalAmount(scan.proofs),
        };
      }),
    ).pipe(Effect.catch(() => Effect.succeed(null)));
  };
  const restoreAll = (
    draft: RestoreDraft,
    onProgress?: (p: RestoreProgress) => void,
  ) =>
    Effect.gen(function* () {
      const mints = [
        ...new Set(
          draft.mints ??
            (yield* Core.collectKnownMints(kv, proofStore, operationStore)),
        ),
      ];
      const [scannedMints, unavailableMints, proofIds]: [
        D.MintUrl[],
        D.MintUrl[],
        D.ProofId[],
      ] = [[], [], []];
      let amount = 0;
      let prog: RestoreProgress = {
        phase: "preparing",
        completedKeysets: 0,
        totalKeysets: 0,
        totalMints: mints.length,
      };
      onProgress?.(prog);
      const plans = yield* Effect.forEach(mints, (mint) =>
        Effect.gen(function* () {
          const wallet = yield* instances.get(mint, Core.sat);
          const live = wallet.keyChain
            .getKeysets()
            .filter((k) => k.toMintKeyset().unit === Core.sat)
            .flatMap((k) => (isKsId(k.id) ? [k.id] : []));
          yield* Effect.forEach(
            live,
            (id) => kv.set(Core.seenKeysetKey(mint, Core.sat, id), id),
            { discard: true },
          );
          const seen: D.KeysetId[] = [];
          for (const k of yield* kv.listKeys(
            Core.seenKeysetsPrefix(mint, Core.sat),
          )) {
            const d = Core.decKs(yield* kv.get(k));
            if (d._tag === "Some") seen.push(d.value);
          }
          return { mint, wallet, keysetIds: [...new Set([...live, ...seen])] };
        }).pipe(
          Effect.catch(
            () => (unavailableMints.push(mint), Effect.succeed(null)),
          ),
        ),
      );
      prog = {
        ...prog,
        phase: "scanning",
        totalKeysets: plans.reduce((s, p) => s + (p?.keysetIds.length ?? 0), 0),
      };
      onProgress?.(prog);
      for (const plan of plans) {
        if (!plan) continue;
        let ok = true;
        for (const ksId of plan.keysetIds) {
          const sc = yield* restoreKeyset(plan.wallet, plan.mint, ksId);
          if (!sc) ok = false;
          else {
            proofIds.push(...sc.proofIds);
            amount += sc.amount;
          }
          onProgress?.(
            (prog = { ...prog, completedKeysets: prog.completedKeysets + 1 }),
          );
        }
        (ok ? scannedMints : unavailableMints).push(plan.mint);
      }
      return {
        proofIds,
        progress: prog,
        report: new RestoreReport({
          restoredAmount: D.NonNegativeAmount.make(amount),
          restoredProofs: proofIds.length,
          scannedMints,
          unavailableMints,
        }),
      };
    }).pipe(ins("restore", { mints: draft.mints ?? null }, (r) => r.report));
  return {
    restore: (d: RestoreDraft, onProgress?: (p: RestoreProgress) => void) =>
      Effect.map(restoreAll(d, onProgress), (r) => r.report),
    restoreAndReclaim: (
      d: RestoreDraft,
      onProgress?: (p: RestoreProgress) => void,
    ) =>
      Effect.gen(function* () {
        const { report, proofIds, progress } = yield* restoreAll(d, onProgress);
        onProgress?.({ ...progress, phase: "refreshing" });
        const reclaim = yield* Effect.map(
          Flows.reclaimProofsRaw(ctx, proofIds),
          (r) => new ReclaimReport(r),
        ).pipe(Core.inspectOp(inspector, "tokens.reclaim", { proofIds }));
        return { restore: report, reclaim };
      }),
    wipeSeedBoundState: Effect.forEach(
      SEED_PREFIXES,
      (p) =>
        Effect.flatMap(kv.listKeys(p), (ks) =>
          Effect.forEach(ks, (k) => kv.remove(k), { discard: true }),
        ),
      { discard: true },
    ).pipe(ins("wipeSeedBoundState")),
  } as const;
});
/** NUT-09 deterministic proof recovery from the wallet seed. */
export class Restore extends Context.Service<Restore>()("linkshu/Restore", {
  make: makeRestore,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Core.WalletInstances.layer),
  );
}

// --- FeeProbe ---
export class FeeProbeDraft extends S.Class<FeeProbeDraft>("FeeProbeDraft")({
  mint: D.MintUrl,
  probeMint: D.MintUrl,
  amount: S.optional(D.Amount),
}) {}
export class LightningFeeProbeResult extends S.Class<LightningFeeProbeResult>(
  "LightningFeeProbeResult",
)({
  mint: D.MintUrl,
  probeMint: D.MintUrl,
  amount: D.Amount,
  feeReserve: D.NonNegativeAmount,
  percent: S.Number,
}) {}
export const FeeProbeError = S.Union([D.MintUnreachable, D.MintRejected]);
export type FeeProbeError = typeof FeeProbeError.Type;
const CachedJson = S.fromJsonString(
  S.Struct({ result: LightningFeeProbeResult, at: D.UnixSeconds }),
);
const encCached = S.encodeSync(CachedJson);
const decCached = S.decodeUnknownOption(CachedJson);
const makeFeeProbe = Effect.gen(function* () {
  const kv = yield* D.KeyValueStore;
  const instances = yield* Core.WalletInstances;
  const inspector = yield* D.Inspector.orNoop;
  const ins = Core.makeIns(inspector, "feeProbe");
  const runProbe = (
    d: FeeProbeDraft,
  ): Effect.Effect<LightningFeeProbeResult, FeeProbeError> =>
    Effect.gen(function* () {
      const req = d.amount ?? 10_000;
      const pw = yield* instances.get(d.probeMint, Core.sat);
      const probe = yield* Flows.createMintQuote(pw, d.probeMint, req);
      const w = yield* instances.get(d.mint, Core.sat);
      const raw = yield* Core.mintCall(d.mint, () =>
        w.createMeltQuoteBolt11(probe.invoice),
      );
      const res = Core.decNonNeg(Core.cashuAmountToNumber(raw.fee_reserve));
      const qid = Core.decQuoteId(raw.quote);
      if (res._tag === "None" || qid._tag === "None")
        return yield* Core.mintRejected(
          d.mint,
          "mint returned a melt quote without a usable fee reserve",
        );
      const q = Core.decAmt(Core.cashuAmountToNumber(raw.amount));
      const amount = q._tag === "Some" ? q.value : D.Amount.make(req);
      const result = new LightningFeeProbeResult({
        mint: d.mint,
        probeMint: d.probeMint,
        amount,
        feeReserve: res.value,
        percent: (res.value / amount) * 100,
      });
      yield* kv.set(
        Core.feeProbeCacheKey(result.mint),
        encCached({ result, at: yield* Core.nowUnix }),
      );
      inspector.emit(
        () =>
          new D.LightningFeeProbed(
            { ...result, meltQuoteId: qid.value, mintQuoteId: probe.quoteId },
            { disableChecks: true },
          ),
      );
      return result;
    }).pipe(
      Core.boundedMintCall(
        d.mint,
        Duration.seconds(15),
        "the fee probe did not finish in time",
      ),
    );
  return {
    probeLightningFee: (
      d: FeeProbeDraft,
    ): Effect.Effect<LightningFeeProbeResult, FeeProbeError> =>
      Effect.gen(function* () {
        const now = yield* Core.nowSeconds;
        const c = decCached(yield* kv.get(Core.feeProbeCacheKey(d.mint)));
        return c._tag === "Some" &&
          now - c.value.at < Core.FEE_PROBE_CACHE_TTL_SECONDS
          ? c.value.result
          : yield* runProbe(d);
      }).pipe(
        ins("probeLightningFee", { mint: d.mint, probeMint: d.probeMint }),
      ),
  } as const;
});
/** Estimates a mint's Lightning melt fee reserve using a throwaway mint quote. */
export class FeeProbe extends Context.Service<FeeProbe>()("linkshu/FeeProbe", {
  make: makeFeeProbe,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Core.WalletInstances.layer),
  );
}

// --- Composition ---
export interface LinkshuServicesConfig {
  readonly bip39Seed: D.Bip39Seed;
  readonly keyValueStore?: Layer.Layer<D.KeyValueStore> | undefined;
  readonly proofStore?: Layer.Layer<D.ProofStore> | undefined;
  readonly operationStore?: Layer.Layer<D.OperationStore> | undefined;
}
export interface LinkshuHeadlessConfig extends LinkshuServicesConfig {
  readonly inspector?: Layer.Layer<D.Inspector> | undefined;
}
/** Assembles all wallet services over the configured ports (in-memory defaults when omitted). */
export const linkshuServices = (config: LinkshuServicesConfig) =>
  Layer.mergeAll(
    Tokens.layer,
    Receive.layer,
    Send.layer,
    Melt.layer,
    Validation.layer,
    Restore.layer,
    Topup.layer,
    Autoswap.layer,
    Envelope.layer,
    FeeProbe.layer,
    Mints.layer,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        D.CashuSeed.fromBytes(config.bip39Seed),
        config.keyValueStore ?? D.inMemoryKeyValueStore,
        config.proofStore ?? D.inMemoryProofStore,
        config.operationStore ?? D.inMemoryOperationStore,
      ),
    ),
  );
export type LinkshuServices = Layer.Success<ReturnType<typeof linkshuServices>>;
/** Promise-facing one-shot runner: builds services, runs `effect`, and tears down. */
export const runLinkshu = <A, E>(
  config: LinkshuHeadlessConfig,
  effect: Effect.Effect<A, E, LinkshuServices>,
): Promise<A> =>
  Effect.runPromise(
    // Outside the service layer so services read the inspector while building.
    Effect.provide(
      Effect.provide(effect, linkshuServices(config)),
      config.inspector ?? D.Inspector.disabled,
    ),
  );
