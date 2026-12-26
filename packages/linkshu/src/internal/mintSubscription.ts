import type { MintQuoteBolt11Response, ProofLike } from "@cashu/cashu-ts";
import { NetworkError } from "@cashu/cashu-ts";
import { Duration, Effect, Schedule } from "effect";
import type { MintRejected, MintUnreachable } from "../domain/errors";
import type {
  CurrencyUnit,
  MintUrl,
  OperationId,
  QuoteId,
} from "../domain/primitives";
import { classifyMintError } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { QUOTE_UNPAID } from "./quoteClaim";
import { Inspector } from "../inspector/Inspector";
import { inspectFailureWith, inspectOperation } from "./operations";

type MintSocket = NonNullable<LoadedWallet["mint"]["webSocketConnection"]>;
type CloseListener = (error: NetworkError) => void;

// cashu-ts has no offClose; keep one dispatcher per connection and remove
// each subscriber from its set on settlement, failure, or interruption.
const closeListeners = new WeakMap<MintSocket, Set<CloseListener>>();

const registerCloseDispatcher = (socket: MintSocket): Set<CloseListener> => {
  const listeners = new Set<CloseListener>();
  closeListeners.set(socket, listeners);
  socket.onClose((event) => {
    const error = new NetworkError(`WebSocket closed (code ${event.code})`);
    for (const listener of [...listeners]) listener(error);
  });
  return listeners;
};

const onSocketClose = (
  socket: MintSocket,
  fail: CloseListener,
): (() => void) => {
  const listeners =
    closeListeners.get(socket) ?? registerCloseDispatcher(socket);
  listeners.add(fail);
  return () => {
    listeners.delete(fail);
  };
};

/**
 * cashu-ts opens one websocket per mint and shares it across subscriptions,
 * so the socket may only be torn down once the last subscriber is gone —
 * several pending topups on one mint run at the same time. Leaving it open
 * instead is not an option: it keeps a plain-Node process from ever exiting.
 */
const openSubscriptions = new WeakMap<LoadedWallet, number>();

const retainSocket = (wallet: LoadedWallet): void => {
  openSubscriptions.set(wallet, (openSubscriptions.get(wallet) ?? 0) + 1);
};

const releaseSocket = (wallet: LoadedWallet): void => {
  const open = (openSubscriptions.get(wallet) ?? 1) - 1;
  openSubscriptions.set(wallet, Math.max(0, open));
  if (open > 0) return;
  try {
    wallet.mint.disconnectWebSocket();
  } catch {
    // A socket that cannot be closed is already gone.
  }
};

const BOLT11_METHOD = "bolt11";

/**
 * A socket the OS tears down while the app is backgrounded takes the pending
 * subscription with it and the mint pushes each state only once, so the
 * settlement is missed unless we subscribe again. Backoff caps out because
 * a poll is watching meanwhile; this only restores the shortcut.
 */
const RESUBSCRIBE_SCHEDULE = Schedule.min([
  Schedule.exponential(Duration.seconds(1)),
  Schedule.spaced(Duration.seconds(30)),
]);

/**
 * Websocket support is per method and unit, so a mint may push bolt11/sat
 * quotes and nothing else. An unloaded mint info throws rather than answering,
 * and an unknown answer means the same as "no": keep polling.
 */
export const supportsSubscription = (
  wallet: LoadedWallet,
  unit: CurrencyUnit,
  command: "bolt11_mint_quote" | "proof_state",
): boolean => {
  try {
    const support = wallet.getMintInfo().isSupported(17);
    if (!support.supported) return false;
    return (support.params ?? []).some(
      (entry) =>
        entry.method === BOLT11_METHOD &&
        entry.unit === unit &&
        entry.commands.includes(command),
    );
  } catch {
    return false;
  }
};

/**
 * One subscription's lifetime: `open` subscribes and calls `settle` with the
 * update it waited for; fails when the socket does.
 */
const subscribeOnce = <A>(
  wallet: LoadedWallet,
  mint: MintUrl,
  open: (
    settle: (answer: A) => void,
    fail: (error: unknown) => void,
  ) => Promise<() => void>,
): Effect.Effect<A, MintUnreachable | MintRejected> =>
  Effect.callback<A, MintUnreachable | MintRejected>((resume) => {
    let cancel: (() => void) | null = null;
    let removeCloseListener: (() => void) | null = null;
    let settled = false;
    retainSocket(wallet);

    const stop = (): void => {
      if (settled) return;
      settled = true;
      removeCloseListener?.();
      removeCloseListener = null;
      cancel?.();
      cancel = null;
      releaseSocket(wallet);
    };

    const fail = (error: unknown): void => {
      if (settled) return;
      stop();
      resume(Effect.fail(classifyMintError(mint, error)));
    };

    const settle = (answer: A): void => {
      if (settled) return;
      stop();
      resume(Effect.succeed(answer));
    };

    open(settle, fail)
      .then((canceller) => {
        // The subscription may land after the effect was interrupted or its
        // answer already came; either way it must not stay open.
        if (settled) {
          canceller();
          return;
        }
        cancel = canceller;
        const socket = wallet.mint.webSocketConnection;
        if (socket === undefined) {
          fail(new NetworkError("Mint websocket unavailable"));
          return;
        }
        removeCloseListener = onSocketClose(socket, fail);
      })
      .catch(fail);

    return Effect.sync(stop);
  });

/**
 * Resolves with the quote the mint reports as settled, re-subscribing for as
 * long as it takes. Interrupting cancels whatever subscription is open.
 * `mintQuoteUpdates` rather than `mintQuotePaid`, because the latter reports
 * nothing for a quote that is already ISSUED — the state a resume after a
 * lost mint response must see.
 */
export const awaitMintQuoteSettled = (
  wallet: LoadedWallet,
  quote: { readonly quoteId: QuoteId; readonly mint: MintUrl },
): Effect.Effect<MintQuoteBolt11Response, MintUnreachable | MintRejected> =>
  Effect.gen(function* () {
    const inspector = yield* Inspector.orNoop;
    return yield* subscribeOnce<MintQuoteBolt11Response>(
      wallet,
      quote.mint,
      (settle, fail) =>
        wallet.on.mintQuoteUpdates(
          [quote.quoteId],
          (update) => {
            // The state replayed on subscribe is usually still UNPAID; keep
            // the subscription open until the mint reports the settlement.
            if (update.state !== QUOTE_UNPAID) settle(update);
          },
          fail,
        ),
    ).pipe(
      inspectFailureWith(inspector, "topup.subscribe", {
        mint: quote.mint,
        quoteId: quote.quoteId,
      }),
      Effect.retry(RESUBSCRIBE_SCHEDULE),
    );
  });

/**
 * Resolves once the mint reported every proof spent; the states it replays on
 * subscribe count too. Never resolves at a mint that does not push them.
 */
export const awaitProofsSpent = (
  loadWallet: Effect.Effect<LoadedWallet, MintUnreachable | MintRejected>,
  send: {
    readonly operationId: OperationId;
    readonly mint: MintUrl;
    readonly unit: CurrencyUnit;
    readonly proofs: ReadonlyArray<ProofLike>;
  },
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const inspector = yield* Inspector.orNoop;
    return yield* Effect.gen(function* () {
      const wallet = yield* loadWallet;
      if (!supportsSubscription(wallet, send.unit, "proof_state"))
        return yield* Effect.never;
      const spent = new Set<string>();
      return yield* subscribeOnce<void>(wallet, send.mint, (settle, fail) =>
        wallet.on.proofStateUpdates(
          [...send.proofs],
          ({ Y, state }) => {
            if (state === "SPENT") spent.add(Y);
            if (spent.size === send.proofs.length) settle();
          },
          fail,
        ),
      );
    }).pipe(
      inspectOperation(inspector, "validation.awaitSpent", {
        mint: send.mint,
        operationId: send.operationId,
      }),
      Effect.retry(RESUBSCRIBE_SCHEDULE),
      Effect.orDie,
    );
  });
