import { Context, Duration, Effect, Layer, Schema as S } from "effect";
import * as D from "../domain";
import { Inspector, LightningFeeProbed } from "../inspector/Inspector";
import * as Core from "../internal/core";
import { decodeMintQuote, decodeQuoteId } from "../internal/quotes";
import * as Mints from "../mint/Mints";
import { KeyValueStore } from "../ports";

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
export const FEE_PROBE_CACHE_KEY_PREFIX = "linkshu.feeProbe.";
export const FEE_PROBE_CACHE_TTL_SECONDS = 86_400;
export const feeProbeCacheKey = (mint: D.MintUrl) =>
  FEE_PROBE_CACHE_KEY_PREFIX + encodeURIComponent(mint);
const CachedJson = S.fromJsonString(
  S.Struct({ result: LightningFeeProbeResult, at: D.UnixSeconds }),
);
const encCached = S.encodeSync(CachedJson);
const decCached = S.decodeUnknownOption(CachedJson);
const decAmt = S.decodeUnknownOption(D.Amount);
const decRes = S.decodeUnknownOption(D.NonNegativeAmount);
const makeFeeProbe = Effect.gen(function* () {
  const kv = yield* KeyValueStore;
  const instances = yield* Mints.WalletInstances;
  const inspector = yield* Inspector.orNoop;
  const runProbe = (
    d: FeeProbeDraft,
  ): Effect.Effect<LightningFeeProbeResult, FeeProbeError> =>
    Effect.gen(function* () {
      const req = d.amount ?? 10_000;
      const pw = yield* instances.get(d.probeMint, Core.sat);
      const probe = yield* Effect.flatMap(
        Mints.mintCall(d.probeMint, () => pw.createMintQuoteBolt11(req)),
        (r) => decodeMintQuote(d.probeMint, r),
      );
      const w = yield* instances.get(d.mint, Core.sat);
      const raw = yield* Mints.mintCall(d.mint, () =>
        w.createMeltQuoteBolt11(probe.invoice),
      );
      const res = decRes(Core.cashuAmountToNumber(raw.fee_reserve));
      const qid = decodeQuoteId(raw.quote);
      if (res._tag === "None" || qid._tag === "None")
        return yield* Mints.mintRejected(
          d.mint,
          "mint returned a melt quote without a usable fee reserve",
        );
      const q = decAmt(Core.cashuAmountToNumber(raw.amount));
      const amount = q._tag === "Some" ? q.value : D.Amount.make(req);
      const result = new LightningFeeProbeResult({
        mint: d.mint,
        probeMint: d.probeMint,
        amount,
        feeReserve: res.value,
        percent: (res.value / amount) * 100,
      });
      const at = D.UnixSeconds.make(yield* Core.nowSeconds);
      yield* kv.set(feeProbeCacheKey(result.mint), encCached({ result, at }));
      inspector.emit(
        () =>
          new LightningFeeProbed(
            { ...result, meltQuoteId: qid.value, mintQuoteId: probe.quoteId },
            { disableChecks: true },
          ),
      );
      return result;
    }).pipe(
      Mints.boundedMintCall(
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
        const c = decCached(yield* kv.get(feeProbeCacheKey(d.mint)));
        return c._tag === "Some" &&
          now - c.value.at < FEE_PROBE_CACHE_TTL_SECONDS
          ? c.value.result
          : yield* runProbe(d);
      }).pipe(
        Core.inspectOperation(inspector, "feeProbe.probeLightningFee", {
          mint: d.mint,
          probeMint: d.probeMint,
        }),
      ),
  } as const;
});
/** Estimates a mint's Lightning melt fee reserve using a throwaway mint quote. */
export class FeeProbe extends Context.Service<FeeProbe>()("linkshu/FeeProbe", {
  make: makeFeeProbe,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Mints.WalletInstances.layer),
  );
}
