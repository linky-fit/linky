import * as L from "@linky-fit/linkshu";
import { Effect, Result, Schema, Scope } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { storedMintSpelling } from "../../lib/mintSpelling";
import { normalizeMintUrl } from "../../utils/mint";
import {
  linkshuRuntimeAtom,
  NostrKeyOptions,
  WalletScope,
  type LinkshuEnv,
} from "./runtime";
export interface MeltCashuInvoiceArgs {
  readonly invoice: string;
  readonly mint: string;
  readonly amountSat?: number | undefined;
  readonly confirmed?:
    | { readonly quoteId: L.QuoteId; readonly maxTotal: L.Amount }
    | undefined;
}
export interface CashuEnvelopeRef {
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
    ({ perMint }) => storedMintSpelling(perMint, mint),
  );
type Run = <A, E>(op: Effect.Effect<A, E, LinkshuEnv>) => Promise<A>;
const makeLinkshuCommands = (run: Run) => {
  const runRes = <A, E>(e: Effect.Effect<A, E, LinkshuEnv>) =>
    run(Effect.result(e));
  const svc = <S, A, E>(
    tag: Effect.Effect<S, never, LinkshuEnv>,
    fn: (s: S) => Effect.Effect<A, E>,
  ) => run(Effect.flatMap(tag, fn));
  const res = <S, A, E>(
    tag: Effect.Effect<S, never, LinkshuEnv>,
    fn: (s: S) => Effect.Effect<A, E>,
  ) => runRes(Effect.suspend(() => Effect.flatMap(tag, fn)));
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
      ...(a.amountSat === undefined ? {} : { amount: a.amountSat }),
      ...a.confirmed,
    });
  const swapDraft = (a: SwapArgs) =>
    dec(L.AutoswapDraft)({
      sourceMint: a.sourceMint,
      targetMint: a.targetMint,
      ...(a.amountSat === undefined ? {} : { amount: a.amountSat }),
      ...(a.maxFromSourceSat === undefined
        ? {}
        : { maxFromSource: a.maxFromSourceSat }),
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
    sendCashuToken: (
      a: Readonly<{
        amountSat: number;
        memo?: string | null;
        mint: string;
        produceAs: "issued" | "pending";
        lockTo?: L.P2pkPubkey | null;
        includeRecipientFee?: boolean;
      }>,
    ) =>
      res(L.Send, (s) =>
        s.send(
          dec(L.SendDraft)({
            amount: a.amountSat,
            mint: a.mint,
            produceAs: a.produceAs,
            ...(a.memo ? { memo: a.memo } : {}),
            ...(a.lockTo ? { lockTo: a.lockTo } : {}),
            ...(a.includeRecipientFee ? { includeRecipientFee: true } : {}),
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
    startCashuTopup: (
      a: Readonly<{
        amountSat: number;
        description?: string | null;
        mint: string;
      }>,
    ) =>
      runRes(
        Effect.suspend(() => {
          const d = dec(L.TopupDraft)({
            mint: a.mint,
            amount: a.amountSat,
            ...(a.description ? { description: a.description } : {}),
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
    adoptPaidCashuQuote: (
      a: Readonly<{
        mint: string;
        quoteId: string;
        amountSat: number;
        invoice: string;
        expiresAt: number | null;
        locked: boolean;
      }>,
    ) =>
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
    probeLightningFee: (a: Readonly<{ mint: string; probeMint: string }>) =>
      res(L.FeeProbe, (f) => f.probeLightningFee(dec(L.FeeProbeDraft)(a))),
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
        .then((o) => {
          if (Result.isSuccess(o)) warmed.add(url.value);
        })
        .catch(() => {})
        .finally(() => warming.delete(url.value));
      warming.set(url.value, p);
      return p;
    },
    readWalletBalances: () => svc(L.Tokens, (t) => t.balances),
    readCashuMeltOperations: (inv: string) => {
      const low = inv.trim().toLowerCase();
      return svc(L.Tokens, (t) =>
        Effect.map(t.operations, (ops) =>
          ops.filter(
            (o) => o.kind === "melt" && o.invoice?.trim().toLowerCase() === low,
          ),
        ),
      );
    },
    readCashuTopupOperation: (mint: string, quoteId: string) => {
      const norm = normalizeMintUrl(mint);
      return svc(L.Tokens, (t) =>
        Effect.map(
          t.operations,
          (ops) =>
            ops.find(
              (o) =>
                o.kind === "topup" &&
                o.quoteId === quoteId &&
                normalizeMintUrl(o.mint) === norm,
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
              : yield* Effect.flatMap(L.Restore, (s) =>
                  s.restore(dec(L.RestoreDraft)({ mints })),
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
      open: (a: CashuEnvelopeRef & { readonly amountSat: number }) =>
        res(L.Envelope, (e) =>
          e.open(dec(L.EnvelopeOpenDraft)({ ...a, amount: a.amountSat })),
        ),
      state: (ref: CashuEnvelopeRef) =>
        res(L.Envelope, (e) => e.state(dec(L.EnvelopeRef)(ref))),
      send: (a: CashuEnvelopeRef & { readonly memo: string | null }) =>
        res(L.Envelope, (e) =>
          e.send(
            dec(L.EnvelopeSendDraft)({
              mint: a.mint,
              key: a.key,
              ...(a.memo === null ? {} : { memo: a.memo }),
            }),
          ),
        ),
      melt: (a: CashuEnvelopeRef & { readonly invoice: string }) =>
        res(L.Melt, (m) => m.meltEnvelope(dec(L.EnvelopeMeltDraft)(a))),
      release: (ref: CashuEnvelopeRef) =>
        res(L.Envelope, (e) => e.release(dec(L.EnvelopeRef)(ref))),
    },
    cashuTransferLifecycle: {
      reclaim: (id: string) =>
        svc(L.Tokens, (t) =>
          Effect.flatMap(t.proofsOf(opId(id)), (ps) =>
            t.reclaim(ps.filter(isHanded).map((p) => p.id)),
          ),
        ),
      checkIssuedClaims: () => svc(L.Validation, (v) => v.checkIssued),
      forget: (id: string) => res(L.Tokens, (t) => t.forget(opId(id))),
      importProofs: (d: readonly L.ImportProofDraft[]) =>
        svc(L.Tokens, (t) => t.importProofs(d)),
      importOperation: (d: L.NewOperation) =>
        svc(L.Tokens, (t) => t.importOperation(d)),
      importLegacyRows: (r: readonly L.LegacyTokenRow[]) =>
        svc(L.Tokens, (t) => t.ingestLegacyRows(r)),
      markExternalized: (id: string) =>
        res(L.Tokens, (t) => t.markExternalized(opId(id))),
      markIssued: (id: string) => res(L.Tokens, (t) => t.markIssued(opId(id))),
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
