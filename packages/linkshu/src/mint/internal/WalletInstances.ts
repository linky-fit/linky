import {
  HttpResponseError,
  Mint,
  MintInfo as CashuMintInfo,
  MintOperationError,
  NetworkError,
  Wallet,
  type AmountLike,
  type KeyChain,
  type MeltProofsConfig,
  type MeltProofsResponse,
  type MeltQuoteBolt11Response,
  type MintProofsConfig,
  type MintQuoteBolt11Response,
  type OutputConfig,
  type OutputType,
  type PostRestorePayload,
  type PostRestoreResponse,
  type Proof,
  type ProofLike,
  type ProofState,
  type ReceiveConfig,
  type RestoreConfig,
  type SendConfig,
  type SendResponse,
  type SwapPreview,
  type WSConnection,
} from "@cashu/cashu-ts";
import { Context, Effect, Exit, Layer, Schema } from "effect";
import { MintRejected, MintUnreachable } from "../../domain/errors";
import { KeysetId } from "../../domain/primitives";
import type { CurrencyUnit, MintUrl } from "../../domain/primitives";
import { CashuSeed } from "../../ports/CashuSeed";
import {
  KeyValueStore,
  type KeyValueStoreService,
} from "../../ports/KeyValueStore";
import { isOlderProof } from "../../internal/proofs";
import { ProofStore } from "../../ports/ProofStore";
import type { ProofStoreService, StoredProof } from "../../ports/ProofStore";
import { errorMessage } from "../../internal/errorMessage";
import { loadWallet } from "./loadWallet";

export const SEEN_MINTS_KEY_PREFIX = "linkshu.seenMints.";

export const seenMintKey = (mint: MintUrl): string =>
  SEEN_MINTS_KEY_PREFIX + encodeURIComponent(mint);

/**
 * The slice of a loaded cashu-ts wallet the package reads back after load.
 * The real `Wallet` satisfies it structurally; widen it as verticals need
 * more of the wallet. Raw cashu-ts wallets never cross the public boundary.
 */
export interface LoadedWallet {
  readonly keysetId: string;
  /** Local NUT-13 derivation for checking synced counters against stored proofs. */
  secretAt?(keysetId: string, counter: number): string;
  readonly keyChain: Pick<KeyChain, "getKeysets" | "ensureKeysetKeys">;
  getMintInfo(): CashuMintInfo;
  /**
   * `forceRefresh` re-fetches the mint's info and keysets in place and binds
   * the wallet to a keyset the mint still signs with.
   */
  loadMint(forceRefresh?: boolean): Promise<void>;
  prepareSwapToReceive(
    token: string,
    config?: ReceiveConfig,
    outputType?: OutputType,
  ): Promise<SwapPreview>;
  /** `privkey` signs P2PK-locked inputs first. */
  completeSwap(
    swapPreview: SwapPreview,
    privkey?: string,
  ): Promise<SendResponse>;
  /** Picks the swap's inputs and outputs offline; `completeSwap` sends it. */
  prepareSwapToSend(
    amount: AmountLike,
    proofs: ProofLike[],
    config?: SendConfig,
    outputConfig?: OutputConfig,
  ): Promise<SwapPreview>;
  /** The proofs a fee-inclusive swap of `amountToSend` would spend; offline. */
  selectProofsToSend(
    proofs: ProofLike[],
    amountToSend: AmountLike,
    includeFees?: boolean,
  ): SendResponse;
  checkProofsStates(
    proofs: Array<Pick<ProofLike, "secret" | "id">>,
  ): Promise<ProofState[]>;
  readonly mint: {
    /** Shared mint socket: observe disconnects and close it after the last subscriber. */
    readonly webSocketConnection: Pick<WSConnection, "onClose"> | undefined;
    disconnectWebSocket(): void;
    /** NUT-09 over outputs the wallet built itself. */
    restore(payload: PostRestorePayload): Promise<PostRestoreResponse>;
  };
  readonly on: {
    mintQuoteUpdates(
      quoteIds: string[],
      onUpdate: (quote: MintQuoteBolt11Response) => void,
      onError: (error: Error) => void,
    ): Promise<() => void>;
    proofStateUpdates(
      proofs: ProofLike[],
      onUpdate: (state: ProofState) => void,
      onError: (error: Error) => void,
    ): Promise<() => void>;
  };
  createMintQuoteBolt11(
    amount: AmountLike,
    description?: string,
  ): Promise<MintQuoteBolt11Response>;
  createLockedMintQuote(
    amount: AmountLike,
    pubkey: string,
    description?: string,
  ): Promise<MintQuoteBolt11Response>;
  checkMintQuoteBolt11(quote: string): Promise<MintQuoteBolt11Response>;
  mintProofsBolt11(
    amount: AmountLike,
    quote: string,
    config?: MintProofsConfig,
    outputType?: OutputType,
  ): Promise<Proof[]>;
  createMeltQuoteBolt11(
    invoice: string,
    amountMsat?: AmountLike,
  ): Promise<MeltQuoteBolt11Response>;
  checkMeltQuoteBolt11(
    quote: string | MeltQuoteBolt11Response,
  ): Promise<MeltQuoteBolt11Response>;
  meltProofsBolt11(
    meltQuote: MeltQuoteBolt11Response,
    proofsToSend: ProofLike[],
    config?: MeltProofsConfig,
    outputType?: OutputType,
  ): Promise<MeltProofsResponse<MeltQuoteBolt11Response>>;
  restore(
    start: number,
    count: number,
    config?: RestoreConfig,
  ): Promise<{ proofs: Proof[]; lastCounterWithSignature?: number }>;
  /**
   * NUT-09 probe for collision recovery: returns the highest signed counter in
   * `[start, start + count)` without unblinding any proofs.
   */
  probeLastSignedCounter?(
    start: number,
    count: number,
    keysetId: string,
  ): Promise<number | null>;
  /** `restore` in `batchSize` steps until `gapLimit` positions come back empty. */
  batchRestore(
    gapLimit?: number,
    batchSize?: number,
    counter?: number,
    keysetId?: string,
  ): Promise<{ proofs: Proof[]; lastCounterWithSignature?: number }>;
}

const decodeKeysetId = Schema.decodeUnknownOption(KeysetId);

/** The wallet's bound keyset id as the branded type counter scopes require. */
export const boundKeysetId = (
  mint: MintUrl,
  wallet: LoadedWallet,
): Effect.Effect<KeysetId, MintRejected> => {
  const decoded = decodeKeysetId(wallet.keysetId);
  return decoded._tag === "Some"
    ? Effect.succeed(decoded.value)
    : Effect.fail(
        new MintRejected({
          mint,
          code: null,
          detail: `wallet bound to non-hex keyset id "${wallet.keysetId}"`,
        }),
      );
};

/**
 * The package's error-classification rule (see `domain/errors.ts`): raw
 * cashu-ts/mint failures never cross the boundary. Transient network-shaped
 * failures map to `MintUnreachable`; everything else is a definitive
 * `MintRejected`, carrying the NUT error code when cashu-ts exposes one.
 */
export const classifyMintError = (
  mint: MintUrl,
  error: unknown,
): MintUnreachable | MintRejected => {
  const detail = errorMessage(error, "unknown mint error");
  if (error instanceof MintOperationError) {
    return new MintRejected({ mint, code: error.code, detail });
  }
  if (error instanceof HttpResponseError) {
    return error.status >= 500
      ? new MintUnreachable({ mint, detail })
      : new MintRejected({ mint, code: null, detail });
  }
  // NetworkError is cashu-ts's fetch-failure wrapper; a bare TypeError is
  // what fetch itself throws when the request never reached the server.
  if (error instanceof NetworkError || error instanceof TypeError) {
    return new MintUnreachable({ mint, detail });
  }
  if (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  ) {
    return new MintUnreachable({ mint, detail });
  }
  return new MintRejected({ mint, code: null, detail });
};

/** Statuses with which a mint itself refuses a request it understood or does not serve. */
const REFUSING_STATUSES = new Set([400, 404, 405, 410, 413, 422, 501]);

/**
 * `classifyMintError` for a request whose loss would strand funds. An HTTP
 * answer without a NUT code comes from the mint's proxy (429, 403), or is a
 * 200 whose body broke off after the mint may have signed: neither is the
 * mint's verdict, so both stay `MintUnreachable` and are retried.
 */
export const classifyUnlessVerdict = (
  mint: MintUrl,
  error: unknown,
): MintUnreachable | MintRejected =>
  error instanceof HttpResponseError &&
  !(error instanceof MintOperationError) &&
  !REFUSING_STATUSES.has(error.status)
    ? new MintUnreachable({
        mint,
        detail: errorMessage(error, "unknown mint error"),
      })
    : classifyMintError(mint, error);

/**
 * NUT-13 derives secrets from the seed, keyset id and counter but not the
 * mint, so a mint listing another mint's keyset id would re-derive proofs the
 * wallet already holds there. A keyset belongs to the mint of its oldest
 * stored proof; returns that proof when it names a different mint.
 */
export const foreignKeysetProof = (
  mint: MintUrl,
  wallet: LoadedWallet,
  proofs: ReadonlyArray<StoredProof>,
): StoredProof | undefined => {
  const listed = new Set(wallet.keyChain.getKeysets().map(({ id }) => id));
  const oldest = new Map<string, StoredProof>();
  for (const proof of proofs) {
    const current = oldest.get(proof.keysetId);
    if (
      listed.has(proof.keysetId) &&
      (current === undefined || isOlderProof(proof, current))
    )
      oldest.set(proof.keysetId, proof);
  }
  return [...oldest.values()].find((proof) => proof.mint !== mint);
};

const listedKeysets = (wallet: LoadedWallet): ReadonlyArray<KeysetId> =>
  wallet.keyChain.getKeysets().flatMap(({ id }) => {
    const decoded = decodeKeysetId(id);
    return decoded._tag === "Some" ? [decoded.value] : [];
  });

export type WalletLoader = (
  mint: MintUrl,
  unit: CurrencyUnit,
) => Promise<LoadedWallet>;

/**
 * Single-flight per mint+unit: the in-flight Promise is stored before the
 * first await, so concurrent callers share one load and the same mint/unit
 * is never loaded twice concurrently. Successful loads stay cached for the
 * runtime's lifetime; a failure, or a caller giving up (interrupted, e.g. by
 * its timeout), evicts the load so the next call starts a fresh one instead
 * of awaiting a stalled request.
 */
export const makeWalletInstances = (
  kv: KeyValueStoreService,
  load: WalletLoader,
  oldestByKeysets: ProofStoreService["findOldestByKeysets"],
) => {
  const inFlight = new Map<string, Promise<LoadedWallet>>();

  /** cashu-ts throws when the mint serves no keyset of the wallet's unit. */
  const requireKeysets = (mint: MintUrl, wallet: LoadedWallet) =>
    Effect.try({
      try: () => listedKeysets(wallet),
      catch: (error) => classifyMintError(mint, error),
    });

  const rejectForeignKeysets = (
    mint: MintUrl,
    wallet: LoadedWallet,
    listed: ReadonlyArray<KeysetId>,
  ) =>
    Effect.flatMap(oldestByKeysets(listed), (proofs) => {
      const foreign = foreignKeysetProof(mint, wallet, proofs);
      return foreign === undefined
        ? Effect.void
        : Effect.fail(
            new MintRejected({
              mint,
              code: null,
              detail: `its keyset belongs to ${foreign.mint}`,
              keysetOwner: foreign.mint,
            }),
          );
    });

  const awaitLoad = (
    mint: MintUrl,
    key: string,
    loading: Promise<LoadedWallet>,
  ) =>
    Effect.tryPromise({
      try: () => loading,
      catch: (error) => classifyMintError(mint, error),
    }).pipe(
      Effect.flatMap((wallet) =>
        Effect.map(requireKeysets(mint, wallet), (listed) => ({
          wallet,
          listed,
        })),
      ),
      Effect.onExit((exit) =>
        Exit.isSuccess(exit)
          ? Effect.void
          : Effect.sync(() => {
              // Evict only our own promise: a retry may already have
              // installed a fresh in-flight load under the same key.
              if (inFlight.get(key) === loading) inFlight.delete(key);
            }),
      ),
    );

  const get = (
    mint: MintUrl,
    unit: CurrencyUnit,
  ): Effect.Effect<LoadedWallet, MintUnreachable | MintRejected> =>
    Effect.suspend(() => {
      const key = `${mint}|${unit}`;
      const cached = inFlight.get(key);
      const loading = cached ?? load(mint, unit);
      if (cached === undefined) inFlight.set(key, loading);
      // Checked on cached loads too: proofs synced since may now own a keyset.
      return awaitLoad(mint, key, loading).pipe(
        Effect.tap(({ wallet, listed }) =>
          rejectForeignKeysets(mint, wallet, listed),
        ),
        Effect.map(({ wallet }) => wallet),
        Effect.tap(() =>
          cached === undefined ? kv.set(seenMintKey(mint), mint) : Effect.void,
        ),
      );
    });

  /**
   * One load past the cache: neither cached nor recorded as seen, and not
   * checked for foreign keysets, so it must never derive outputs.
   */
  const loadFresh = (
    mint: MintUrl,
    unit: CurrencyUnit,
  ): Effect.Effect<LoadedWallet, MintUnreachable | MintRejected> =>
    Effect.tryPromise({
      try: () => load(mint, unit),
      catch: (error) => classifyMintError(mint, error),
    });

  return { get, loadFresh } as const;
};

/**
 * The single unified wallet-instance cache (one loaded cashu-ts wallet per
 * mint+unit) shared by every vertical through layer memoization of
 * `WalletInstances.layer`. Internal: not exported from the package index.
 */
export class WalletInstances extends Context.Service<WalletInstances>()(
  "linkshu/internal/WalletInstances",
  {
    make: Effect.gen(function* () {
      const { bip39Seed } = yield* CashuSeed;
      const kv = yield* KeyValueStore;
      const proofStore = yield* ProofStore;
      return makeWalletInstances(
        kv,
        (mint, unit) =>
          loadWallet({
            Mint,
            Wallet,
            mintUrl: mint,
            unit,
            bip39seed: bip39Seed,
          }),
        proofStore.findOldestByKeysets,
      );
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
