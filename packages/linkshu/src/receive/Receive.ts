import { Context, Effect, Layer, Ref, Result, Schema, Struct } from "effect";
import type { CurrencyUnit, MintUrl, TokenText } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { inspectOperationWith, redactReceipt } from "../internal/operations";
import { WalletInstances } from "../mint/internal/WalletInstances";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import type { OperationPatch } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import { sat } from "../internal/units";
import { parseTokenText } from "../token/codec";
import { DeferredReceiveResult, ReceiveDraft, ReceiveError } from "./domain";
import type { ReceiveReceipt, ReceiveUnlockOptions } from "./domain";
import {
  closeDeferral,
  isPendingDeferral,
  parseReceivable,
  receiveDeferred,
  receiveDraft,
} from "./internal/acceptFlow";
import type { DeferredOperation, ReceiveContext } from "./internal/acceptFlow";
import {
  dropKept,
  findKept,
  keepReceive,
  loadKept,
} from "./internal/keptReceive";

const encodeStoredError = Schema.encodeSync(
  Schema.fromJsonString(ReceiveError),
);

const deferredResult = (
  deferred: DeferredOperation,
  status: DeferredReceiveResult["status"],
  receipt: ReceiveReceipt | null = null,
) =>
  new DeferredReceiveResult({
    operationId: deferred.id,
    mint: deferred.mint,
    unit: deferred.unit,
    amount: deferred.amount,
    tokenText: deferred.tokenText,
    status,
    receipt,
  });

const redactDeferredResult = (result: DeferredReceiveResult) => ({
  ...Struct.omit(result, ["tokenText"]),
  receipt: result.receipt === null ? null : redactReceipt(result.receipt),
});

/**
 * Receiving a token is one call over the shared accept flow (see
 * `internal/acceptFlow.ts`, which `Tokens.returnToWallet` re-receives
 * through): extraction, decoding, dedup by token text and proof secret,
 * deterministic re-signing with counter-collision recovery, and transfer
 * bookkeeping.
 */
export class Receive extends Context.Service<Receive>()("linkshu/Receive", {
  make: Effect.gen(function* () {
    const ctx: ReceiveContext = {
      kv: yield* KeyValueStore,
      proofStore: yield* ProofStore,
      operationStore: yield* OperationStore,
      instances: yield* WalletInstances,
      inspector: yield* Inspector.orNoop,
    };
    const keyed = (options: ReceiveUnlockOptions): ReceiveContext => ({
      ...ctx,
      unlockingKey: options.unlockingKey ?? null,
    });

    const receive = (
      draft: ReceiveDraft,
      options: ReceiveUnlockOptions = {},
    ): Effect.Effect<ReceiveReceipt, ReceiveError> =>
      receiveDraft(keyed(options), draft).pipe(
        // Params stay empty: the only input is token text (proof secrets).
        inspectOperationWith(
          ctx.inspector,
          "receive.receive",
          {},
          redactReceipt,
        ),
      );

    /**
     * Keeps the text's token on this device until a receive of it settles,
     * so a caller that queues the receive loses nothing to a crash before it
     * starts; `resumeDeferred` receives it otherwise. Text without a token is
     * left to `receive`, which says what is wrong with it.
     */
    const keep = (text: string): Effect.Effect<void> =>
      parseReceivable(text).pipe(
        Effect.flatMap(({ tokenText }) => keepReceive(ctx.kv, tokenText)),
        Effect.ignore,
        inspectOperationWith(ctx.inspector, "receive.keep", {}, () => null),
      );

    /** Resumes a kept token; null unless it was received. */
    const resumeKept = (
      keyedCtx: ReceiveContext,
      tokenText: TokenText,
    ): Effect.Effect<DeferredReceiveResult | "unusable" | null> =>
      Effect.gen(function* () {
        const parsed = yield* Effect.result(parseReceivable(tokenText));
        if (Result.isFailure(parsed)) {
          yield* dropKept(ctx.kv, tokenText);
          return null;
        }
        const { mint, unit, amount } = parsed.success;
        const outcome = yield* Effect.result(
          receiveDraft(keyedCtx, new ReceiveDraft({ text: tokenText })).pipe(
            inspectOperationWith(
              ctx.inspector,
              "receive.resumeKept",
              { mint },
              redactReceipt,
            ),
          ),
        );
        if (Result.isFailure(outcome))
          return outcome.failure._tag === "MintUnreachable" ||
            outcome.failure._tag === "ReceiveDeferred"
            ? "unusable"
            : null;
        return new DeferredReceiveResult({
          operationId: outcome.success.operationId,
          mint,
          unit,
          amount,
          tokenText,
          status: "received",
          receipt: outcome.success,
        });
      });

    const closeAs = (
      deferred: DeferredOperation,
      patch: OperationPatch,
    ): Effect.Effect<DeferredReceiveResult> =>
      closeDeferral(ctx, deferred, patch).pipe(
        Effect.as(deferredResult(deferred, "closed")),
        // Another context holds the mint's receive lease; a later pass closes it.
        Effect.catchTag("CounterLockTimeout", () =>
          Effect.succeed(deferredResult(deferred, "pending")),
        ),
      );

    const resumeOne = (
      keyedCtx: ReceiveContext,
      deferred: DeferredOperation,
    ): Effect.Effect<DeferredReceiveResult> =>
      Effect.gen(function* () {
        const recorded = yield* Ref.make(false);
        const outcome = yield* Effect.result(
          receiveDeferred(keyedCtx, deferred, recorded).pipe(
            Effect.map((receipt) =>
              deferredResult(deferred, "received", receipt),
            ),
            // A mint still unusable is the expected wait, not a failure.
            Effect.catchTag("ReceiveDeferred", () =>
              Effect.succeed(deferredResult(deferred, "pending")),
            ),
            inspectOperationWith(
              ctx.inspector,
              "receive.resume",
              { mint: deferred.mint, operationId: deferred.id },
              redactDeferredResult,
            ),
          ),
        );
        if (Result.isSuccess(outcome)) return outcome.success;
        if (yield* Ref.get(recorded)) return deferredResult(deferred, "failed");
        const error = outcome.failure;
        const closeFailed = closeAs(deferred, {
          status: "failed",
          error: encodeStoredError(error),
        });
        switch (error._tag) {
          case "TokenAlreadyKnown":
            return yield* closeAs(deferred, { status: "done" });
          case "TokenAlreadySpent":
          case "AmountConsumedByFee":
          case "TokenParseFailed":
            return yield* closeFailed;
          case "MintRejected":
            return error.keysetOwner === undefined
              ? deferredResult(deferred, "pending")
              : yield* closeFailed;
          case "MintUnreachable":
          case "CounterLockTimeout":
          case "TokenLocked": // only a pass or receive with its key finishes it
            return deferredResult(deferred, "pending");
        }
      });

    /**
     * Retries every pending `deferredReceive`, then every receive this
     * device started and could not finish. A mint still unusable keeps the
     * rest of its tokens for the next pass instead of waiting out its timeout
     * once per token.
     */
    const resumeDeferred = (
      options: ReceiveUnlockOptions & {
        readonly allowMint?: (mint: MintUrl) => boolean;
        /** Runs after each deferral, before the next; a defect in it does not end the pass. */
        readonly onResult?: (
          result: DeferredReceiveResult,
        ) => Effect.Effect<void>;
      } = {},
    ): Effect.Effect<ReadonlyArray<DeferredReceiveResult>> =>
      Effect.gen(function* () {
        const keyedCtx = keyed(options);
        const deferrals = (yield* ctx.operationStore.loadAll).filter(
          isPendingDeferral,
        );
        // Read before the first wait: a token kept meanwhile has its own receive queued.
        const kept = yield* loadKept(ctx.kv);
        const unusable = new Set<string>();
        const walletOf = (token: {
          readonly mint: MintUrl;
          readonly unit: CurrencyUnit;
        }) => `${token.mint}|${token.unit}`;
        const report = (result: DeferredReceiveResult) => {
          results.push(result);
          return Effect.suspend(
            () => options.onResult?.(result) ?? Effect.void,
          ).pipe(Effect.ignoreCause);
        };
        const results: DeferredReceiveResult[] = [];
        for (const deferred of deferrals) {
          if (options.allowMint && !options.allowMint(deferred.mint)) continue;
          const result = unusable.has(walletOf(deferred))
            ? deferredResult(deferred, "pending")
            : yield* resumeOne(keyedCtx, deferred);
          if (result.status === "pending") unusable.add(walletOf(deferred));
          yield* report(result);
        }
        for (const { tokenText } of kept) {
          const token = parseTokenText(tokenText);
          const wallet =
            token?.mint == null
              ? null
              : walletOf({ mint: token.mint, unit: token.unit ?? sat });
          if (token?.mint != null && options.allowMint?.(token.mint) === false)
            continue;
          if (wallet !== null && unusable.has(wallet)) continue;
          // Settled since by the caller's own receive or by another tab.
          if ((yield* findKept(ctx.kv, tokenText)) === null) continue;
          // Finished or forgotten: dropped here, as its mint may never answer again.
          const closed = (yield* ctx.operationStore.loadAll).some(
            (operation) =>
              operation.kind === "receive" &&
              operation.status === "done" &&
              operation.tokenText === tokenText,
          );
          if (closed) {
            yield* dropKept(ctx.kv, tokenText);
            continue;
          }
          const result = yield* resumeKept(keyedCtx, tokenText);
          if (result === "unusable") {
            if (wallet !== null) unusable.add(wallet);
          } else if (result !== null) yield* report(result);
        }
        return results;
      }).pipe(
        inspectOperationWith(
          ctx.inspector,
          "receive.resumeDeferred",
          {},
          (results) => results.map(redactDeferredResult),
        ),
      );

    return { receive, keep, resumeDeferred } as const;
  }),
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(WalletInstances.layer),
  );
}
