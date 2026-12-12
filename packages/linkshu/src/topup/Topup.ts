import {
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  Result,
  Schema as S,
  type Scope,
} from "effect";
import { getPubKeyFromPrivKey, type MintProofsConfig } from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import * as D from "../domain";
import * as Core from "../internal/core";
import * as Quotes from "../internal/quotes";
import * as Mints from "../mint/Mints";

export class TopupDraft extends S.Class<TopupDraft>("TopupDraft")({
  mint: D.MintUrl,
  amount: D.Amount,
  description: S.optional(S.NonEmptyString),
}) {}
const qFields = {
  quoteId: D.QuoteId,
  mint: D.MintUrl,
  amount: D.Amount,
  invoice: D.Bolt11Invoice,
  expiresAt: S.NullOr(D.UnixSeconds),
  locked: S.Boolean,
};
export class TopupQuote extends S.Class<TopupQuote>("TopupQuote")(qFields) {}
export class TopupReceipt extends S.Class<TopupReceipt>("TopupReceipt")({
  operationId: D.OperationId,
  tokenText: D.TokenText,
  mint: D.MintUrl,
  amount: D.Amount,
  quoteId: D.QuoteId,
}) {}
export const TopupError = S.Union([
  D.MintUnreachable,
  D.MintRejected,
  D.QuoteExpired,
  D.QuoteAlreadyIssued,
  D.CounterLockTimeout,
]);
export type TopupError = typeof TopupError.Type;
export class PaidQuoteDraft extends S.Class<PaidQuoteDraft>("PaidQuoteDraft")(
  qFields,
) {}
export const QuoteLockingKey = S.String.pipe(
  S.check(S.isPattern(/^[0-9a-f]{64}$/)),
  S.brand("QuoteLockingKey"),
);
export type QuoteLockingKey = typeof QuoteLockingKey.Type;
export interface TopupLockingOptions {
  readonly lockingKey?: QuoteLockingKey | undefined;
}
export const TopupAdoptError = S.Union([
  D.MintUnreachable,
  D.MintRejected,
  D.QuoteAlreadyIssued,
  D.QuoteInProgress,
  D.CounterLockTimeout,
]);
export type TopupAdoptError = typeof TopupAdoptError.Type;
export interface TopupHandle {
  readonly quote: TopupQuote;
  readonly result: Effect.Effect<TopupReceipt, TopupError>;
}
const POLL = Duration.seconds(5);
const pollInterval = (age: number) =>
  age < 300 ? POLL : age < 3600 ? Duration.minutes(1) : Duration.minutes(5);
const mintCfg = (
  p: Pick<Quotes.PendingTopup, "mint" | "locked">,
  opts: TopupLockingOptions,
): Effect.Effect<MintProofsConfig | undefined, D.MintRejected> =>
  !p.locked
    ? Effect.succeed(undefined)
    : opts.lockingKey === undefined
      ? Effect.fail(
          Mints.mintRejected(
            p.mint,
            "quote is locked to a key this wallet was not given",
          ),
        )
      : Effect.succeed({ privkey: opts.lockingKey });
const makeTopup = Effect.gen(function* () {
  const deps = yield* Mints.walletDeps;
  const { kv, proofStore, instances, inspector } = deps;
  const records = Quotes.topupRecords(deps);
  const watched = Quotes.makeHeldQuotes();
  const mkRec = (
    q: Pick<
      TopupQuote,
      "quoteId" | "mint" | "amount" | "invoice" | "expiresAt" | "locked"
    >,
    keysetId: D.KeysetId,
    createdAt: D.UnixSeconds,
  ) => ({ ...q, unit: Core.sat, keysetId, createdAt, counter: null });
  const pollUntilSettled = (w: Mints.LoadedWallet, p: Quotes.PendingTopup) =>
    Effect.gen(function* () {
      let last: string | null = null;
      let fails = 0;
      for (;;) {
        const res = yield* Effect.result(Quotes.checkMintQuote(w, p));
        if (Result.isFailure(res)) {
          if (res.failure._tag === "MintRejected" || ++fails >= 10)
            return yield* Effect.fail(res.failure);
        } else {
          fails = 0;
          const { state } = res.success;
          if (state !== last)
            Quotes.emitQuoteState(inspector, "topup", p, (last = state));
          if (state !== Quotes.QUOTE_UNPAID) return;
          if ((yield* Core.nowSeconds) > records.deadlineOf(p))
            return yield* new D.QuoteExpired({
              quoteId: p.quoteId,
              mint: p.mint,
            });
        }
        yield* Effect.sleep(
          pollInterval((yield* Core.nowSeconds) - p.createdAt),
        );
      }
    });
  const awaitSettled = (w: Mints.LoadedWallet, p: Quotes.PendingTopup) => {
    const poll = pollUntilSettled(w, p);
    return Quotes.supportsMintQuoteSubscription(w, p.unit)
      ? Effect.raceFirst(
          poll,
          Quotes.awaitMintQuoteSettled(w, p).pipe(
            Effect.map((q) =>
              Quotes.emitQuoteState(
                inspector,
                "topup",
                p,
                q.state,
                "subscription",
              ),
            ),
            Effect.catch(() => Effect.never),
          ),
        )
      : poll;
  };
  const mintUnderLock = (
    w: Mints.LoadedWallet,
    p: Quotes.PendingTopup,
    mintConfig: MintProofsConfig | undefined,
  ) =>
    Quotes.claimMintQuote(
      {
        kv,
        inspector,
        proofStore,
        wallet: w,
        reason: "topup",
        mintConfig,
        records,
      },
      p,
    ).pipe(
      Effect.map(
        (c) =>
          new TopupReceipt({
            operationId: c.operationId,
            tokenText: c.tokenText,
            mint: p.mint,
            amount: c.amount,
            quoteId: p.quoteId,
          }),
      ),
      Effect.catchIf(
        (e) => e instanceof Quotes.QuoteIssuedElsewhere,
        (e) =>
          Effect.andThen(
            records.settle(p, "failed", e.detail),
            new D.QuoteAlreadyIssued({ quoteId: p.quoteId, mint: p.mint }),
          ),
      ),
    );
  const complete = (
    p: Quotes.PendingTopup,
    opts: TopupLockingOptions,
  ): Effect.Effect<TopupReceipt, TopupError> =>
    Effect.gen(function* () {
      const cfg = yield* mintCfg(p, opts);
      const w = yield* instances.get(p.mint, p.unit);
      for (;;) {
        yield* awaitSettled(w, p);
        const res = yield* Effect.result(mintUnderLock(w, p, cfg));
        if (Result.isSuccess(res)) return res.success;
        if (!(res.failure instanceof Quotes.UnpaidMintQuote))
          return yield* Effect.fail(res.failure);
        Quotes.emitQuoteState(inspector, "topup", p, Quotes.QUOTE_UNPAID);
        yield* Effect.sleep(POLL);
      }
    }).pipe(
      Effect.tapError((e) =>
        e._tag === "QuoteExpired" && p.counter === null
          ? records.settle(p, "failed")
          : Effect.void,
      ),
      Core.inspectOperationWith(
        inspector,
        "topup.complete",
        { mint: p.mint, quoteId: p.quoteId, amount: p.amount },
        Core.redactReceipt,
      ),
    );
  const watch = (
    p: Quotes.PendingTopup,
    opts: TopupLockingOptions,
  ): Effect.Effect<TopupHandle, never, Scope.Scope> =>
    Effect.map(
      Effect.forkScoped(
        Effect.ensuring(
          Effect.andThen(Effect.yieldNow, complete(p, opts)),
          watched.release(p),
        ),
        { startImmediately: true },
      ),
      (fiber) => ({
        quote: new TopupQuote({
          quoteId: p.quoteId,
          mint: p.mint,
          amount: p.amount,
          invoice: p.invoice,
          expiresAt: p.expiresAt,
          locked: p.locked,
        }),
        result: Fiber.join(fiber),
      }),
    );
  return {
    start: (
      d: TopupDraft,
      opts: TopupLockingOptions = {},
    ): Effect.Effect<
      TopupHandle,
      D.MintUnreachable | D.MintRejected,
      Scope.Scope
    > =>
      Effect.gen(function* () {
        const w = yield* instances.get(d.mint, Core.sat);
        const keysetId = yield* Mints.boundKeysetId(d.mint, w);
        const desc =
          d.description &&
          w.getMintInfo().supportsNut04Description("bolt11", Core.sat)
            ? d.description
            : undefined;
        const pub =
          opts.lockingKey && Mints.supportsNut(w, 20)
            ? bytesToHex(getPubKeyFromPrivKey(hexToBytes(opts.lockingKey)))
            : null;
        const raw = yield* Mints.mintCall(d.mint, () =>
          pub
            ? w.createLockedMintQuote(d.amount, pub, desc)
            : w.createMintQuoteBolt11(d.amount, desc),
        );
        const q = yield* Quotes.decodeMintQuote(d.mint, raw);
        const createdAt = D.UnixSeconds.make(yield* Core.nowSeconds);
        const held = { mint: d.mint, quoteId: q.quoteId };
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            watched.hold(held);
            const p = yield* restore(
              records.create(
                mkRec(
                  {
                    ...q,
                    mint: d.mint,
                    amount: d.amount,
                    locked: pub !== null,
                  },
                  keysetId,
                  createdAt,
                ),
              ),
            ).pipe(Effect.onError(() => watched.release(held)));
            Quotes.emitQuoteState(inspector, "topup", p, q.state);
            return yield* watch(p, opts);
          }),
        );
      }).pipe(
        Core.inspectOperationWith(
          inspector,
          "topup.start",
          { mint: d.mint, amount: d.amount },
          ({ quote: q }) => ({
            quoteId: q.quoteId,
            mint: q.mint,
            amount: q.amount,
            expiresAt: q.expiresAt,
            locked: q.locked,
          }),
        ),
      ),
    adopt: (
      d: PaidQuoteDraft,
      opts: TopupLockingOptions = {},
    ): Effect.Effect<TopupReceipt, TopupAdoptError> =>
      watched
        .holding(
          d,
          Effect.gen(function* () {
            const w = yield* instances.get(d.mint, Core.sat);
            const existing = yield* records.read(d.mint, d.quoteId);
            if (existing)
              return yield* mintUnderLock(
                w,
                existing,
                yield* mintCfg(existing, opts),
              );
            const keysetId = yield* Mints.boundKeysetId(d.mint, w);
            const cfg = yield* mintCfg(d, opts);
            const rec = mkRec(
              d,
              keysetId,
              D.UnixSeconds.make(yield* Core.nowSeconds),
            );
            const q = yield* Quotes.checkMintQuote(w, rec);
            Quotes.emitQuoteState(inspector, "topup", rec, q.state);
            if (q.state === Quotes.QUOTE_ISSUED)
              return yield* new D.QuoteAlreadyIssued({
                quoteId: d.quoteId,
                mint: d.mint,
              });
            if (q.state === Quotes.QUOTE_UNPAID)
              return yield* Mints.mintRejected(
                d.mint,
                "mint reports the adopted quote as unpaid",
              );
            return yield* mintUnderLock(w, yield* records.create(rec), cfg);
          }),
          Effect.fail(
            new D.QuoteInProgress({ quoteId: d.quoteId, mint: d.mint }),
          ),
        )
        .pipe(
          Core.inspectOperationWith(
            inspector,
            "topup.adopt",
            {
              mint: d.mint,
              quoteId: d.quoteId,
              amount: d.amount,
              locked: d.locked,
            },
            Core.redactReceipt,
          ),
        ),
    resumePending: (
      opts: TopupLockingOptions = {},
    ): Effect.Effect<ReadonlyArray<TopupHandle>, never, Scope.Scope> =>
      Effect.uninterruptible(
        Effect.flatMap(watched.holdPending(records), (ps) =>
          Effect.forEach(ps, (r) => watch(r, opts)),
        ),
      ).pipe(
        Core.inspectOperationWith(
          inspector,
          "topup.resumePending",
          {},
          (hs) => ({
            resumed: hs.map((h) => h.quote.quoteId),
          }),
        ),
      ),
  } as const;
});
/** Self-recovering Lightning topup with NUT-17 subscription + polling and NUT-20 locking. */
export class Topup extends Context.Service<Topup>()("linkshu/Topup", {
  make: makeTopup,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Mints.WalletInstances.layer),
  );
}
