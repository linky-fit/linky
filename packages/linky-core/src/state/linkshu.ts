import * as L from "@linky-fit/linkshu";
import { decodeNsec } from "@linky-fit/linkstr";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  Cause,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Result,
  Schema,
  Scope,
  Semaphore,
} from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { linkshuAppInspector } from "../inspector";
import * as LW from "../lib/wallet";
import { normalizeMintUrl } from "../utils";
import * as S from "./session";

type QueuedOpts = { readonly background?: boolean };
export type RunQueuedTask = <A>(
  task: () => Promise<A>,
  options?: QueuedOpts,
) => Promise<A>;
export interface WalletOps {
  readonly runExclusive: <A, E, R>(
    op: Effect.Effect<A, E, R>,
  ) => Effect.Effect<Option.Option<A>, E, R>;
  readonly runQueued: <A, E, R>(
    op: Effect.Effect<A, E, R>,
    options?: QueuedOpts,
  ) => Effect.Effect<A, E, R>;
  readonly runExclusiveTask: <A>(
    task: () => Promise<A>,
  ) => Promise<Option.Option<A>>;
  readonly runQueuedTask: RunQueuedTask;
}
const BUSY = S.tag("Busy");
export const runExclusiveOrBusy = async <A>(
  ops: Pick<WalletOps, "runExclusiveTask">,
  task: () => Promise<A>,
): Promise<A | typeof BUSY> =>
  Option.getOrElse(await ops.runExclusiveTask(task), () => BUSY);
export const makeWalletOps = (
  onRunningChange: (running: boolean) => void,
  deferUpdateWhile: (work: Promise<void>) => void = () => {},
  acquireWalletWorkGuard?: () => Promise<() => void>,
): WalletOps => {
  let running = 0;
  const q = Semaphore.makeUnsafe(1);
  const enter = Effect.sync(() => ++running === 1 && onRunningChange(true));
  const leave = Effect.sync(() => --running === 0 && onRunningChange(false));
  const tryEnter = Effect.suspend(() =>
    running > 0 ? Effect.succeed(false) : Effect.as(enter, true),
  );
  const guard: Effect.Effect<() => void> = acquireWalletWorkGuard
    ? Effect.promise(acquireWalletWorkGuard)
    : Effect.sync(() => {
        let settle = () => {};
        deferUpdateWhile(new Promise<void>((r) => (settle = r)));
        return settle;
      });
  const withGuard = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      guard,
      () => eff,
      (rel) => Effect.sync(rel),
    );
  const runExclusive: WalletOps["runExclusive"] = (op) =>
    Effect.acquireUseRelease(
      tryEnter,
      (ok) => (ok ? withGuard(Effect.asSome(op)) : Effect.succeedNone),
      (ok) => (ok ? leave : Effect.void),
    );
  const runQueued: WalletOps["runQueued"] = (op, opts) => {
    const g = withGuard(q.withPermits(1)(op));
    return opts?.background === true
      ? g
      : Effect.acquireUseRelease(
          enter,
          () => g,
          () => leave,
        );
  };
  return {
    runExclusive,
    runQueued,
    runExclusiveTask: (t) => Effect.runPromise(runExclusive(Effect.promise(t))),
    runQueuedTask: (t, o) => Effect.runPromise(runQueued(Effect.promise(t), o)),
  };
};
export const walletOpRunningAtom = S.keep(false);
export const walletOpsAtom = S.keepRead((get) => {
  const { deferUpdateWhile, acquireWalletWorkGuard } = get(
    S.platformAtom,
  ).lifecycle;
  return makeWalletOps(
    (r) => get.registry.set(walletOpRunningAtom, r),
    deferUpdateWhile,
    acquireWalletWorkGuard,
  );
});
export class WalletOpQueue extends Context.Service<WalletOpQueue, WalletOps>()(
  "linky/WalletOpQueue",
) {}
export class LinkshuNotConfigured extends Schema.TaggedError<LinkshuNotConfigured>()(
  "LinkshuNotConfigured",
  {},
) {}
export const linkshuSeedAtom = Atom.keepAlive(
  Atom.make((get) => {
    const session = get.once(S.sessionAtom);
    if (session._tag !== "SignedIn")
      return Effect.fail(new LinkshuNotConfigured());
    const { secrets, wallet } = get.once(S.platformAtom);
    return Effect.suspend(() => {
      wallet.prepareStorage?.();
      return Effect.promise(() => LW.resolveLinkshuSeed(session, secrets));
    }).pipe(
      Effect.flatMap((s) =>
        s === null
          ? Effect.fail(new LinkshuNotConfigured())
          : Effect.succeed(s),
      ),
      Effect.tapDefect((d) =>
        Effect.sync(() => console.warn("[linky] linkshu seed failed", d)),
      ),
    );
  }),
);
class WalletScope extends Context.Service<WalletScope, Scope.Scope>()(
  "linky/WalletScope",
) {
  static readonly layer = Layer.effect(
    WalletScope,
    Effect.acquireRelease(Scope.make(), (s) => Scope.close(s, Exit.void)),
  );
}
export const nostrKeyOptionsOf = (nsec: string | null) => {
  const key = nsec ? decodeNsec(nsec) : null;
  if (key === null) return { lockingOptions: {}, unlockOptions: {} };
  const hex = bytesToHex(key);
  return {
    lockingOptions: { lockingKey: L.QuoteLockingKey.make(hex) },
    unlockOptions: { unlockingKey: L.P2pkUnlockingKey.make(hex) },
  };
};
class NostrKeyOptions extends Context.Service<
  NostrKeyOptions,
  ReturnType<typeof nostrKeyOptionsOf>
>()("linky/NostrKeyOptions") {
  static readonly layer = (nsec: string | null) =>
    Layer.succeed(NostrKeyOptions, nostrKeyOptionsOf(nsec));
}
type LinkshuEnv =
  | L.LinkshuServices
  | WalletScope
  | NostrKeyOptions
  | WalletOpQueue;
export const linkshuRuntimeAtom = Atom.keepAlive(
  Atom.runtime((get) =>
    Layer.unwrap(
      Effect.gen(function* () {
        const bip39Seed = yield* get.result(linkshuSeedAtom);
        const w = yield* get.result(S.walletRepositoryAtom);
        const services = L.linkshuServices({
          bip39Seed,
          keyValueStore: get.once(S.platformAtom).wallet.keyValueStore,
          proofStore: w.proofStore,
          operationStore: w.operationStore,
        }).pipe(Layer.provideMerge(linkshuAppInspector));
        // Built over services so WalletScope closes before services shut down.
        return Layer.fresh(
          Layer.mergeAll(
            WalletScope.layer,
            NostrKeyOptions.layer(
              S.sessionSecrets(get.once(S.sessionAtom))?.nsec ?? null,
            ),
            Layer.succeed(WalletOpQueue, get.once(walletOpsAtom)),
          ).pipe(Layer.provideMerge(services)),
        );
      }),
    ),
  ),
);
export interface MeltCashuInvoiceArgs {
  readonly invoice: string;
  readonly mint: string;
  readonly amountSat?: number | undefined;
  readonly confirmed?:
    | { readonly quoteId: L.QuoteId; readonly maxTotal: L.Amount }
    | undefined;
}
interface EnvRef {
  readonly mint: string;
  readonly key: string;
}
export interface CashuTopupHandle {
  readonly quote: L.TopupQuote;
  readonly completion: Promise<Result.Result<L.TopupReceipt, L.TopupError>>;
}
type SwapArgs = {
  readonly sourceMint: string;
  readonly targetMint: string;
  readonly amountSat?: number;
  readonly maxFromSourceSat?: number;
};
const dec = Schema.decodeUnknownSync;
const decMintOpt = Schema.decodeUnknownOption(L.MintUrl);
const opId = L.OperationId.make;
const isHanded = (p: L.StoredProof) =>
  p.state === "handedOut" || p.state === "externalized";
export const storedSourceMint = (mint: string) =>
  Effect.map(
    Effect.flatMap(L.Tokens, (t) => t.balances),
    ({ perMint }) => LW.storedMintSpelling(perMint, mint),
  );
type Run = <A, E>(op: Effect.Effect<A, E, LinkshuEnv>) => Promise<A>;
const makeLinkshuCommands = (run: Run) => {
  const runRes = <A, E>(e: Effect.Effect<A, E, LinkshuEnv>) =>
    run(Effect.result(e));
  const svc = <Svc, A, E>(
    t: Effect.Effect<Svc, never, LinkshuEnv>,
    fn: (s: Svc) => Effect.Effect<A, E>,
  ) => run(Effect.flatMap(t, fn));
  const res = <Svc, A, E>(
    t: Effect.Effect<Svc, never, LinkshuEnv>,
    fn: (s: Svc) => Effect.Effect<A, E>,
  ) => runRes(Effect.suspend(() => Effect.flatMap(t, fn)));
  const tok = <A, E>(fn: (t: L.Tokens["Service"]) => Effect.Effect<A, E>) =>
    svc(L.Tokens, fn);
  const tokRes = <A, E>(fn: (t: L.Tokens["Service"]) => Effect.Effect<A, E>) =>
    res(L.Tokens, fn);
  const envRes = <A, E>(
    fn: (e: L.Envelope["Service"]) => Effect.Effect<A, E>,
  ) => res(L.Envelope, fn);
  const topup = <A, E>(
    use: (
      t: L.Topup["Service"],
      l: L.TopupLockingOptions,
      s: Scope.Scope,
    ) => Effect.Effect<A, E>,
  ) =>
    Effect.gen(function* () {
      const { lockingOptions } = yield* NostrKeyOptions;
      return yield* use(yield* L.Topup, lockingOptions, yield* WalletScope);
    });
  const unlock = <A, E, R>(
    use: (u: L.ReceiveUnlockOptions) => Effect.Effect<A, E, R>,
  ) =>
    Effect.flatMap(NostrKeyOptions, ({ unlockOptions }) => use(unlockOptions));
  const toHandle = (h: L.TopupHandle): CashuTopupHandle => {
    const completion = runRes(h.result);
    completion.catch(() => {});
    return { quote: h.quote, completion };
  };
  const meltDraft = (a: MeltCashuInvoiceArgs) =>
    dec(L.MeltDraft)({
      invoice: a.invoice,
      mint: a.mint,
      ...(a.amountSat !== undefined && { amount: a.amountSat }),
      ...a.confirmed,
    });
  const swapDraft = (a: SwapArgs) =>
    dec(L.AutoswapDraft)({
      sourceMint: a.sourceMint,
      targetMint: a.targetMint,
      ...(a.amountSat !== undefined && { amount: a.amountSat }),
      ...(a.maxFromSourceSat !== undefined && {
        maxFromSource: a.maxFromSourceSat,
      }),
    });
  const warmed = new Set<string>();
  const warming = new Map<string, Promise<void>>();
  return {
    receiveCashuToken: (
      text: string,
      opts?: { readonly automatic?: boolean },
    ) =>
      runRes(
        unlock((u) =>
          Effect.flatMap(L.Receive, (r) =>
            r.receive(
              new L.ReceiveDraft({ text, automatic: opts?.automatic === true }),
              u,
            ),
          ),
        ),
      ),
    resumeDeferredCashuReceives: () =>
      run(unlock((u) => Effect.flatMap(L.Receive, (r) => r.resumeDeferred(u)))),
    sendCashuToken: (a: {
      readonly amountSat: number;
      readonly memo?: string | null;
      readonly mint: string;
      readonly produceAs: "issued" | "pending";
      readonly lockTo?: L.P2pkPubkey | null;
      readonly includeRecipientFee?: boolean;
    }) =>
      res(L.Send, (s) =>
        s.send(
          dec(L.SendDraft)({
            amount: a.amountSat,
            mint: a.mint,
            produceAs: a.produceAs,
            ...(a.memo && { memo: a.memo }),
            ...(a.lockTo && { lockTo: a.lockTo }),
            ...(a.includeRecipientFee && { includeRecipientFee: true }),
          }),
        ),
      ),
    meltCashuInvoice: (a: MeltCashuInvoiceArgs) =>
      res(L.Melt, (m) => m.melt(meltDraft(a))),
    quoteCashuMelt: (a: Omit<MeltCashuInvoiceArgs, "confirmed">) =>
      res(L.Melt, (m) =>
        Effect.flatMap(m.quote(meltDraft(a)), (q) => m.cost(q)),
      ),
    resumePendingCashuMelts: () => svc(L.Melt, (m) => m.resumePending),
    startCashuTopup: (a: {
      readonly amountSat: number;
      readonly description?: string | null;
      readonly mint: string;
    }) =>
      runRes(
        Effect.suspend(() => {
          const d = dec(L.TopupDraft)({
            mint: a.mint,
            amount: a.amountSat,
            ...(a.description && { description: a.description }),
          });
          return topup((t, l, s) => Scope.provide(t.start(d, l), s));
        }).pipe(Effect.map(toHandle)),
      ),
    resumePendingCashuTopups: () =>
      run(
        topup((t, l, s) => Scope.provide(t.resumePending(l), s)).pipe(
          Effect.map((hs) => hs.map(toHandle)),
        ),
      ),
    adoptPaidCashuQuote: (a: {
      readonly mint: string;
      readonly quoteId: string;
      readonly amountSat: number;
      readonly invoice: string;
      readonly expiresAt: number | null;
      readonly locked: boolean;
    }) =>
      runRes(
        Effect.suspend(() =>
          topup((t, l) =>
            t.adopt(dec(L.PaidQuoteDraft)({ ...a, amount: a.amountSat }), l),
          ),
        ),
      ),
    resolveAutoswapSource: (mint: string) => run(storedSourceMint(mint)),
    autoswapCashu: (a: SwapArgs) =>
      res(L.Autoswap, (s) => s.claim(swapDraft(a))),
    estimateAutoswapCashu: (a: SwapArgs & { readonly exact?: boolean }) =>
      res(L.Autoswap, (s) =>
        s.estimate(swapDraft(a), { exact: a.exact === true }),
      ),
    resumePendingCashuAutoswapClaims: () =>
      svc(L.Autoswap, (s) => s.resumePendingClaims),
    probeLightningFee: (a: {
      readonly mint: string;
      readonly probeMint: string;
    }) => res(L.FeeProbe, (f) => f.probeLightningFee(dec(L.FeeProbeDraft)(a))),
    fetchMintInfo: (mint: string) =>
      res(L.Mints, (m) => {
        const url = dec(L.MintUrl)(mint);
        return m.fetchInfo(url).pipe(
          Effect.timeoutOrElse({
            duration: "8 seconds",
            orElse: () =>
              Effect.fail(
                new L.MintUnreachable({
                  mint: url,
                  detail: "mint info did not arrive within 8 s",
                }),
              ),
          }),
        );
      }),
    warmCashuMint: (mint: string): Promise<void> => {
      const url = decMintOpt(mint);
      if (url._tag === "None" || warmed.has(url.value))
        return Promise.resolve();
      const hit = warming.get(url.value);
      if (hit !== undefined) return hit;
      const p = res(L.Mints, (m) => m.info(url.value))
        .then((o) => void (Result.isSuccess(o) && warmed.add(url.value)))
        .catch(() => {})
        .finally(() => warming.delete(url.value));
      return (warming.set(url.value, p), p);
    },
    readWalletBalances: () => tok((t) => t.balances),
    readCashuMeltOperations: (inv: string) => {
      const low = inv.trim().toLowerCase();
      return tok((t) =>
        Effect.map(t.operations, (ops) =>
          ops.filter(
            (o) => o.kind === "melt" && o.invoice?.trim().toLowerCase() === low,
          ),
        ),
      );
    },
    readCashuTopupOperation: (mint: string, quoteId: string) => {
      const nm = normalizeMintUrl(mint);
      return tok((t) =>
        Effect.map(
          t.operations,
          (ops) =>
            ops.find(
              (o) =>
                o.kind === "topup" &&
                o.quoteId === quoteId &&
                normalizeMintUrl(o.mint) === nm,
            ) ?? null,
        ),
      );
    },
    inspectCashuProofStates: () =>
      svc(L.Validation, (v) => v.inspectProofStates),
    checkAllCashuTokens: () => svc(L.Validation, (v) => v.checkAll),
    checkCashuTransfer: (id: string) =>
      res(L.Validation, (v) => v.checkTransfer(opId(id))),
    restoreCashuTokens: (
      mints: readonly string[],
      onProgress?: (p: L.RestoreProgress) => void,
    ) =>
      run(
        Effect.suspend(() =>
          Effect.flatMap(L.Restore, (r) =>
            r.restoreAndReclaim(dec(L.RestoreDraft)({ mints }), onProgress),
          ),
        ),
      ),
    reclaimCashuTokens: (mints?: readonly string[]) =>
      run(
        Effect.gen(function* () {
          const tokens = yield* L.Tokens;
          const restore =
            mints === undefined
              ? null
              : yield* Effect.flatMap(L.Restore, (r) =>
                  r.restore(dec(L.RestoreDraft)({ mints })),
                );
          const ids = (yield* tokens.unspentProofs)
            .filter(
              (p) =>
                isHanded(p) || (mints !== undefined && p.state === "available"),
            )
            .map((p) => p.id);
          return { restore, reclaim: yield* tokens.reclaim(ids) };
        }),
      ),
    cashuEnvelopes: {
      open: (a: EnvRef & { readonly amountSat: number }) =>
        envRes((e) =>
          e.open(dec(L.EnvelopeOpenDraft)({ ...a, amount: a.amountSat })),
        ),
      state: (ref: EnvRef) => envRes((e) => e.state(dec(L.EnvelopeRef)(ref))),
      send: (a: EnvRef & { readonly memo: string | null }) =>
        envRes((e) =>
          e.send(
            dec(L.EnvelopeSendDraft)({
              mint: a.mint,
              key: a.key,
              ...(a.memo !== null && { memo: a.memo }),
            }),
          ),
        ),
      melt: (a: EnvRef & { readonly invoice: string }) =>
        res(L.Melt, (m) => m.meltEnvelope(dec(L.EnvelopeMeltDraft)(a))),
      release: (ref: EnvRef) =>
        envRes((e) => e.release(dec(L.EnvelopeRef)(ref))),
    },
    cashuTransferLifecycle: {
      reclaim: (id: string) =>
        tok((t) =>
          Effect.flatMap(t.proofsOf(opId(id)), (ps) =>
            t.reclaim(ps.filter(isHanded).map((p) => p.id)),
          ),
        ),
      checkIssuedClaims: () => svc(L.Validation, (v) => v.checkIssued),
      forget: (id: string) => tokRes((t) => t.forget(opId(id))),
      importProofs: (d: readonly L.ImportProofDraft[]) =>
        tok((t) => t.importProofs(d)),
      importOperation: (d: L.NewOperation) => tok((t) => t.importOperation(d)),
      importLegacyRows: (r: readonly L.LegacyTokenRow[]) =>
        tok((t) => t.ingestLegacyRows(r)),
      markExternalized: (id: string) =>
        tokRes((t) => t.markExternalized(opId(id))),
      markIssued: (id: string) => tokRes((t) => t.markIssued(opId(id))),
      returnToWallet: (id: string) =>
        runRes(
          unlock((u) =>
            Effect.flatMap(L.Tokens, (t) => t.returnToWallet(opId(id), u)),
          ),
        ),
    },
  };
};
// Plain readable atom (not Atom.fn): concurrent calls settle independently and do not replay on rebuild.
export const linkshuCommandsAtom = Atom.readable((get) =>
  AsyncResult.map(get(linkshuRuntimeAtom), (ctx) =>
    makeLinkshuCommands(Effect.runPromiseWith(ctx)),
  ),
);
export type LinkshuCommands = ReturnType<typeof makeLinkshuCommands>;
type C = LinkshuCommands;
export type AdoptPaidCashuQuote = C["adoptPaidCashuQuote"];
export type CashuEnvelopes = C["cashuEnvelopes"];
export type CashuTransferLifecycle = C["cashuTransferLifecycle"];
export type InspectCashuProofStates = C["inspectCashuProofStates"];
export type ProbeLightningFee = C["probeLightningFee"];
export type ReadCashuTopupOperation = C["readCashuTopupOperation"];
export type ReceiveCashuToken = C["receiveCashuToken"];
export type ResumeDeferredCashuReceives = C["resumeDeferredCashuReceives"];
export type ResumePendingCashuAutoswapClaims =
  C["resumePendingCashuAutoswapClaims"];
export type ResumePendingCashuMelts = C["resumePendingCashuMelts"];
export type ResumePendingCashuTopups = C["resumePendingCashuTopups"];
export type StartCashuTopup = C["startCashuTopup"];
export type WarmCashuMint = C["warmCashuMint"];
export const emptyReadModel: {
  readonly balances: L.WalletBalances;
  readonly unspentProofs: ReadonlyArray<L.StoredProof>;
  readonly operations: ReadonlyArray<L.StoredOperation>;
  readonly transfers: ReadonlyArray<L.TokenTransfer>;
} = {
  balances: new L.WalletBalances({
    total: L.NonNegativeAmount.make(0),
    spendable: L.NonNegativeAmount.make(0),
    perMint: [],
  }),
  unspentProofs: [],
  operations: [],
  transfers: [],
};
const walletChangesAtom = S.changesAtom(
  S.walletRepositoryAtom,
  (w) => w.subscribe,
);
const opChangesAtom = Atom.family((id: L.OperationId) =>
  S.changesAtom(
    S.walletRepositoryAtom,
    (w) => (fn) => w.subscribeOperations([id], fn),
  ),
);
const warn = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
  eff.pipe(
    Effect.tapCause((c) =>
      Cause.hasInterruptsOnly(c)
        ? Effect.void
        : Effect.sync(() =>
            console.warn("[linky] linkshu wallet read failed", c),
          ),
    ),
  );
export const walletReadModelAtom = Atom.keepAlive(
  linkshuRuntimeAtom.atom((get) =>
    Effect.gen(function* () {
      get(walletChangesAtom);
      return yield* (yield* L.Tokens).snapshot;
    }).pipe(warn),
  ),
);
export const operationProofsAtom = Atom.family((id: L.OperationId) =>
  linkshuRuntimeAtom.atom((get) =>
    Effect.gen(function* () {
      get(opChangesAtom(id));
      return yield* (yield* L.Tokens).proofsOf(id);
    }).pipe(warn),
  ),
);
export const pendingSendsSpentProofsAtom = linkshuRuntimeAtom.atom((get) =>
  Effect.gen(function* () {
    const model = yield* get.result(walletReadModelAtom);
    const tokens = yield* L.Tokens;
    const sends = LW.pendingTokenTransfers(
      model.transfers,
      model.unspentProofs,
    );
    for (const s of sends) get(opChangesAtom(s.id));
    return (yield* Effect.forEach(sends, (s) => tokens.proofsOf(s.id)))
      .flat()
      .filter((p) => p.state === "spent");
  }).pipe(warn),
);
