import * as C from "@cashu/cashu-ts";
import {
  Duration,
  Effect,
  Option,
  Result,
  Schedule,
  Schema as S,
  Semaphore,
} from "effect";
import * as D from "../domain";
import {
  Inspector,
  QuoteStateChanged,
  type InspectorService,
} from "../inspector/Inspector";
import * as Mints from "../mint/Mints";
import type * as P from "../ports";
import { encodeCashuProofs } from "../token/codec";
import * as Core from "./core";

const QUOTE_TTL = 86_400;
const BLOCK = 64;
export const QUOTE_UNPAID = "UNPAID";
export const QUOTE_ISSUED = "ISSUED";
export const decodeQuoteId = S.decodeUnknownOption(D.QuoteId);
const decInv = S.decodeUnknownOption(D.Bolt11Invoice);
const decExp = S.decodeUnknownOption(D.UnixSeconds);
export interface DecodedMintQuote {
  readonly quoteId: D.QuoteId;
  readonly invoice: D.Bolt11Invoice;
  readonly expiresAt: D.UnixSeconds | null;
  readonly state: string;
}
export const decodeMintQuote = (
  mint: D.MintUrl,
  raw: C.MintQuoteBolt11Response,
): Effect.Effect<DecodedMintQuote, D.MintRejected> => {
  const qid = decodeQuoteId(raw.quote);
  const inv = decInv(raw.request);
  return Option.isNone(qid) || Option.isNone(inv)
    ? Effect.fail(
        Mints.mintRejected(
          mint,
          "mint returned a mint quote without a usable invoice",
        ),
      )
    : Effect.succeed({
        quoteId: qid.value,
        invoice: inv.value,
        expiresAt: Option.getOrNull(decExp(raw.expiry)),
        state: raw.state,
      });
};
export const emitQuoteState = (
  inspector: InspectorService,
  flow: QuoteStateChanged["flow"],
  q: { readonly quoteId: D.QuoteId; readonly mint: D.MintUrl },
  state: string,
  via: NonNullable<QuoteStateChanged["via"]> = "poll",
) =>
  inspector.emit(
    () =>
      new QuoteStateChanged(
        { flow, quoteId: q.quoteId, mint: q.mint, state, via },
        { disableChecks: true },
      ),
  );
type QRec = {
  readonly id: D.OperationId;
  readonly mint: D.MintUrl;
  readonly quoteId: D.QuoteId;
  readonly createdAt: D.UnixSeconds;
  readonly expiresAt: D.UnixSeconds | null;
  readonly counter: number | null;
};
type QCtx = {
  readonly kv: P.KeyValueStoreService;
  readonly operationStore: P.OperationStoreService;
  readonly inspector: InspectorService;
};
const legDec =
  <A, I>(s: S.Codec<A, I>) =>
  (raw: string): A | null =>
    Option.getOrNull(S.decodeUnknownOption(S.fromJsonString(s))(raw));
const quoteStore = <R extends QRec>(
  ctx: QCtx,
  c: {
    readonly kind: P.OperationKind;
    readonly toOp: (d: Omit<R, "id">) => P.NewOperation;
    readonly fromOp: (o: P.StoredOperation) => R | null;
    readonly prefix: string;
    readonly decodeLegacy: (raw: string) => Omit<R, "id"> | null;
  },
) => {
  const dec = (o: P.StoredOperation) =>
    o.kind === c.kind && o.status === "pending" ? c.fromOp(o) : null;
  const opOf = (r: R) => ({
    id: r.id,
    kind: c.kind,
    status: "pending" as const,
  });
  const create = (d: Omit<R, "id">) =>
    Effect.flatMap(
      Core.insertOperation(ctx, c.toOp(d), `${c.kind}-record`),
      (s) => {
        const r = c.fromOp(s);
        return r
          ? Effect.succeed(r)
          : Effect.die(new Error(`stored ${c.kind} record does not decode`));
      },
    );
  const carryOver = Semaphore.makeUnsafe(1).withPermit(
    Effect.gen(function* () {
      for (const k of yield* ctx.kv.listKeys(c.prefix)) {
        const raw = yield* ctx.kv.get(k);
        const d = raw === null ? null : c.decodeLegacy(raw);
        if (
          d &&
          !(yield* ctx.operationStore.loadAll).some(
            (o) =>
              o.kind === c.kind && o.mint === d.mint && o.quoteId === d.quoteId,
          )
        )
          yield* create(d);
        yield* ctx.kv.remove(k);
      }
    }),
  );
  return {
    kind: c.kind,
    create,
    withCounter: (r: R, counter: number) =>
      Effect.as(Core.patchOperation(ctx, opOf(r), { counter }, "attempt"), {
        ...r,
        counter,
      }),
    settle: (r: R, status: P.OperationStatus, error?: string) =>
      Core.patchOperation(
        ctx,
        opOf(r),
        { status, error: error ?? null },
        `${c.kind}-${status}`,
      ),
    read: (mint: D.MintUrl, quoteId: D.QuoteId) =>
      Effect.map(
        ctx.operationStore.loadAll,
        (os) =>
          os
            .flatMap((o) => dec(o) ?? [])
            .find((r) => r.mint === mint && r.quoteId === quoteId) ?? null,
      ),
    hasLegacy: (mint: D.MintUrl, quoteId: D.QuoteId) =>
      Effect.map(
        ctx.kv.get(
          c.prefix + [mint, quoteId].map(encodeURIComponent).join("."),
        ),
        (raw) => raw !== null && c.decodeLegacy(raw) !== null,
      ),
    readAll: Effect.andThen(
      carryOver,
      Effect.map(ctx.operationStore.loadAll, (os) =>
        os.flatMap((o) => dec(o) ?? []),
      ),
    ),
    deadlineOf: (r: R) => r.expiresAt ?? r.createdAt + QUOTE_TTL,
  };
};
const base = {
  quoteId: D.QuoteId,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  keysetId: D.KeysetId,
  amount: D.Amount,
  invoice: D.Bolt11Invoice,
  expiresAt: S.NullOr(D.UnixSeconds),
  createdAt: D.UnixSeconds,
};
export class PendingMelt extends S.Class<PendingMelt>("PendingMelt")({
  id: D.OperationId,
  ...base,
  feeReserve: D.NonNegativeAmount,
  inputsTotal: D.Amount,
  counter: S.NullOr(S.Int),
  envelope: S.NullOr(D.TokenText),
}) {}
const decMelt = S.decodeUnknownOption(PendingMelt);
const decLegMelt = legDec(
  S.Struct({
    ...base,
    feeReserve: D.NonNegativeAmount,
    inputsTotal: D.Amount,
    blankCounter: S.NullOr(S.Int),
  }),
);
export const meltRecords = (ctx: QCtx) =>
  quoteStore<PendingMelt>(ctx, {
    kind: "melt",
    toOp: ({ envelope, ...d }) =>
      Core.makeNewOperation({
        kind: "melt",
        status: "pending",
        ...d,
        tokenText: envelope,
      }),
    fromOp: (o) => Option.getOrNull(decMelt({ ...o, envelope: o.tokenText })),
    prefix: "linkshu.pendingMelt.",
    decodeLegacy: (raw) => {
      const l = decLegMelt(raw);
      if (!l) return null;
      const { blankCounter, ...r } = l;
      return { ...r, counter: blankCounter, envelope: null };
    },
  });
export class PendingTopup extends S.Class<PendingTopup>("PendingTopup")({
  id: D.OperationId,
  ...base,
  counter: S.NullOr(S.Int),
  locked: S.Boolean,
}) {}
const decTopup = S.decodeUnknownOption(PendingTopup);
const decLegTopup = legDec(
  S.Struct({
    ...base,
    mintCounter: S.NullOr(S.Int),
    locked: S.Boolean.pipe(S.withDecodingDefaultType(Effect.succeed(false))),
  }),
);
export const topupRecords = (ctx: QCtx) =>
  quoteStore<PendingTopup>(ctx, {
    kind: "topup",
    toOp: (d) =>
      Core.makeNewOperation({ kind: "topup", status: "pending", ...d }),
    fromOp: (o) =>
      Option.getOrNull(decTopup({ ...o, locked: o.locked ?? false })),
    prefix: "linkshu.pendingTopup.",
    decodeLegacy: (raw) => {
      const l = decLegTopup(raw);
      if (!l) return null;
      const { mintCounter, ...r } = l;
      return { ...r, counter: mintCounter };
    },
  });
export class PendingAutoswapClaim extends S.Class<PendingAutoswapClaim>(
  "PendingAutoswapClaim",
)({
  id: D.OperationId,
  ...base,
  sourceMint: D.MintUrl,
  counter: S.NullOr(S.Int),
}) {}
const decClaim = S.decodeUnknownOption(PendingAutoswapClaim);
const decLegClaim = legDec(
  S.Struct({
    quoteId: D.QuoteId,
    mint: D.MintUrl,
    unit: D.CurrencyUnit,
    keysetId: D.KeysetId,
    amount: D.Amount,
    invoice: D.Bolt11Invoice,
    sourceMint: D.MintUrl,
    createdAt: D.UnixSeconds,
    mintCounter: S.NullOr(S.Int),
  }),
);
export const autoswapRecords = (ctx: QCtx) =>
  quoteStore<PendingAutoswapClaim>(ctx, {
    kind: "autoswap",
    toOp: (d) =>
      Core.makeNewOperation({ kind: "autoswap", status: "pending", ...d }),
    fromOp: (o) => Option.getOrNull(decClaim(o)),
    prefix: "linkshu.pendingAutoswapClaim.",
    decodeLegacy: (raw) => {
      const l = decLegClaim(raw);
      if (!l) return null;
      const { mintCounter, ...r } = l;
      return { ...r, expiresAt: null, counter: mintCounter };
    },
  });
type QKey = Pick<QRec, "mint" | "quoteId">;
const qKey = (q: QKey) => JSON.stringify([q.mint, q.quoteId]);
export const makeHeldQuotes = () => {
  const held = new Set<string>();
  const hold = (q: QKey) => {
    const k = qKey(q);
    if (held.has(k)) return false;
    held.add(k);
    return true;
  };
  const release = (q: QKey) => Effect.sync(() => void held.delete(qKey(q)));
  return {
    hold,
    release,
    holding: <A, E1, E2, R1, R2>(
      q: QKey,
      work: Effect.Effect<A, E1, R1>,
      whenHeld: Effect.Effect<A, E2, R2>,
    ): Effect.Effect<A, E1 | E2, R1 | R2> =>
      Effect.uninterruptibleMask(
        (restore): Effect.Effect<A, E1 | E2, R1 | R2> =>
          hold(q)
            ? Effect.ensuring(restore(work), release(q))
            : restore(whenHeld),
      ),
    holdPending: <R extends QRec>(records: {
      readonly readAll: Effect.Effect<ReadonlyArray<R>>;
    }) =>
      Effect.gen(function* () {
        const taken = (yield* records.readAll).filter(hold);
        if (taken.length === 0) return [];
        const reread = yield* records.readAll.pipe(
          Effect.onError(() =>
            Effect.forEach(taken, release, { discard: true }),
          ),
        );
        const map = new Map(reread.map((r) => [qKey(r), r]));
        const out: R[] = [];
        for (const r of taken) {
          const cur = map.get(qKey(r));
          if (cur) out.push(cur);
          else yield* release(r);
        }
        return out;
      }),
  };
};
export class UnpaidMintQuote extends D.MintRejected {
  constructor(mint: D.MintUrl) {
    super({
      mint,
      code: null,
      detail: "mint reported the settled quote as unpaid",
    });
  }
}
export class QuoteIssuedElsewhere extends D.MintRejected {}
type Claimable = QRec & {
  readonly unit: D.CurrencyUnit;
  readonly keysetId: D.KeysetId;
  readonly amount: D.Amount;
};
export interface ClaimedQuote {
  readonly operationId: D.OperationId;
  readonly tokenText: D.TokenText;
  readonly amount: D.Amount;
}
type QuoteClaimError =
  | D.MintUnreachable
  | D.MintRejected
  | D.CounterLockTimeout;
export interface QuoteClaimContext<R extends Claimable> {
  readonly kv: P.KeyValueStoreService;
  readonly inspector: InspectorService;
  readonly proofStore: P.ProofStoreService;
  readonly wallet: Mints.LoadedWallet;
  readonly reason: string;
  readonly mintConfig?: C.MintProofsConfig | undefined;
  readonly records: ReturnType<typeof quoteStore<R>>;
}
export const checkMintQuote = (
  w: Mints.LoadedWallet,
  r: Pick<Claimable, "mint" | "quoteId">,
) => Mints.mintCall(r.mint, () => w.checkMintQuoteBolt11(r.quoteId));
const persistMinted = <R extends Claimable>(
  ctx: QuoteClaimContext<R>,
  r: R,
  proofs: ReadonlyArray<C.Proof>,
  store = true,
): Effect.Effect<ClaimedQuote, D.MintRejected> =>
  Effect.gen(function* () {
    const enc = encodeCashuProofs({
      mint: r.mint,
      unit: r.unit,
      memo: null,
      proofs,
    });
    const fresh = store
      ? Core.toNewProofs(proofs, r.mint, r.unit, "available", null)
      : [];
    if (!enc || !fresh)
      return yield* Mints.mintRejected(
        r.mint,
        "mint returned malformed proofs from the mint quote",
      );
    if (store) yield* Core.insertProofs(ctx, fresh, ctx.reason);
    yield* ctx.records.settle(r, "done");
    return { operationId: r.id, tokenText: enc.tokenText, amount: enc.amount };
  });
const reclaimIssued = <R extends Claimable>(
  ctx: QuoteClaimContext<R>,
  r: R,
): Effect.Effect<ClaimedQuote, QuoteClaimError> =>
  Effect.gen(function* () {
    if (r.counter === null)
      return yield* new QuoteIssuedElsewhere({
        mint: r.mint,
        code: null,
        detail: "quote already issued before this wallet reserved outputs",
      });
    const { raw, proofs: ps } = yield* Core.restoreRange(
      ctx.wallet,
      r.mint,
      r.counter,
      BLOCK,
      r.keysetId,
      "mint returned malformed proofs from the reclaim scan",
    );
    const unstored = yield* Core.filterUnknown(ctx.proofStore, ps);
    if (unstored.length < ps.length)
      return yield* persistMinted(ctx, r, raw, false);
    const st = yield* Core.checkProofStates(ctx.wallet, r.mint, unstored);
    const spendable = Core.unspentProofs(unstored, st);
    if (spendable.length === 0)
      return yield* unstored.every((_, i) => Core.answerAt(st, i) === "spent")
        ? new QuoteIssuedElsewhere({
            mint: r.mint,
            code: null,
            detail: "quote already issued and no reserved output is unspent",
          })
        : Mints.mintRejected(
            r.mint,
            "quote already issued and the mint has not confirmed its reserved outputs spent",
          );
    const keep = new Set(spendable.map((p) => p.secret));
    return yield* persistMinted(
      ctx,
      r,
      raw.filter((p) => keep.has(p.secret)),
    );
  });
export const claimMintQuote = <R extends Claimable>(
  ctx: QuoteClaimContext<R>,
  pending: R,
): Effect.Effect<ClaimedQuote, QuoteClaimError> => {
  const scope: Core.CounterScope = {
    mint: pending.mint,
    unit: pending.unit,
    keysetId: pending.keysetId,
  };
  return Core.withCounterLock(
    ctx.kv,
    scope,
  )(
    Effect.gen(function* () {
      let rec = pending;
      let lastCol: unknown = null;
      for (let i = 0; i < 5; i += 1) {
        const q = yield* checkMintQuote(ctx.wallet, rec);
        if (q.state === QUOTE_ISSUED) return yield* reclaimIssued(ctx, rec);
        if (q.state === QUOTE_UNPAID)
          return yield* new UnpaidMintQuote(rec.mint);
        const c = rec.counter ?? (yield* Core.readCounter(ctx.kv, scope));
        // Persist slot before deriving outputs so crash resumes onto same slots.
        rec = yield* ctx.records.withCounter(rec, c);
        yield* Core.advanceCounterTo(
          ctx.kv,
          ctx.inspector,
          scope,
          c + BLOCK,
          "used",
        );
        const res = yield* Effect.result(
          Core.tryRaw(() =>
            ctx.wallet.mintProofsBolt11(
              rec.amount,
              rec.quoteId,
              ctx.mintConfig,
              { type: "deterministic", counter: c },
            ),
          ),
        );
        if (Result.isSuccess(res))
          return yield* persistMinted(ctx, rec, res.success);
        const raw = res.failure;
        if (!Core.isRecoverableOutputCollision(raw))
          return yield* Effect.fail(Mints.classifyMintError(rec.mint, raw));
        lastCol = raw;
        rec = yield* ctx.records.withCounter(
          rec,
          yield* Core.recoverFromCollision(
            {
              kv: ctx.kv,
              inspector: ctx.inspector,
              wallet: ctx.wallet,
              scope,
              fallbackBump: BLOCK,
            },
            c,
            raw,
          ),
        );
      }
      return yield* Effect.fail(Mints.classifyMintError(rec.mint, lastCol));
    }),
  );
};
type MintSocket = NonNullable<
  Mints.LoadedWallet["mint"]["webSocketConnection"]
>;
const closeLs = new WeakMap<MintSocket, Set<(e: C.NetworkError) => void>>();
const openSubs = new WeakMap<Mints.LoadedWallet, number>();
const onSocketClose = (sock: MintSocket, fail: (e: C.NetworkError) => void) => {
  let ls = closeLs.get(sock);
  if (!ls) {
    ls = new Set();
    closeLs.set(sock, ls);
    const active = ls;
    sock.onClose((ev) => {
      const err = new C.NetworkError(`WebSocket closed (code ${ev.code})`);
      for (const l of [...active]) l(err);
    });
  }
  ls.add(fail);
  return () => void ls.delete(fail);
};
export const supportsMintQuoteSubscription = (
  w: Mints.LoadedWallet,
  unit: D.CurrencyUnit,
) => {
  try {
    const s = w.getMintInfo().isSupported(17);
    return (
      s.supported &&
      (s.params ?? []).some(
        (e) =>
          e.method === "bolt11" &&
          e.unit === unit &&
          e.commands.includes("bolt11_mint_quote"),
      )
    );
  } catch {
    return false;
  }
};
const RESUBSCRIBE = Schedule.min([
  Schedule.exponential(Duration.seconds(1)),
  Schedule.spaced(Duration.seconds(30)),
]);
export const awaitMintQuoteSettled = (
  w: Mints.LoadedWallet,
  q: { readonly quoteId: D.QuoteId; readonly mint: D.MintUrl },
) =>
  Effect.flatMap(Inspector.orNoop, (inspector) =>
    Effect.callback<
      C.MintQuoteBolt11Response,
      D.MintUnreachable | D.MintRejected
    >((resume) => {
      let cancel: (() => void) | null = null;
      let rmClose: (() => void) | null = null;
      let done = false;
      openSubs.set(w, (openSubs.get(w) ?? 0) + 1);
      const stop = () => {
        if (done) return;
        done = true;
        rmClose?.();
        cancel?.();
        rmClose = cancel = null;
        const open = Math.max(0, (openSubs.get(w) ?? 1) - 1);
        openSubs.set(w, open);
        if (open === 0) {
          try {
            w.mint.disconnectWebSocket();
          } catch {
            // Already closed.
          }
        }
      };
      const fail = (e: unknown) => {
        if (done) return;
        stop();
        resume(Effect.fail(Mints.classifyMintError(q.mint, e)));
      };
      w.on
        .mintQuoteUpdates(
          [q.quoteId],
          (u) => {
            if (done || u.state === QUOTE_UNPAID) return;
            stop();
            resume(Effect.succeed(u));
          },
          fail,
        )
        .then((c) => {
          if (done) return c();
          cancel = c;
          const sock = w.mint.webSocketConnection;
          if (!sock)
            return fail(new C.NetworkError("Mint websocket unavailable"));
          rmClose = onSocketClose(sock, fail);
        })
        .catch(fail);
      return Effect.sync(stop);
    }).pipe(
      Core.inspectFailureWith(inspector, "topup.subscribe", {
        mint: q.mint,
        quoteId: q.quoteId,
      }),
      Effect.retry(RESUBSCRIBE),
    ),
  );
