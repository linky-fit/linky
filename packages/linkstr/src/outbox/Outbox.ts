import {
  Cause,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Queue,
  Semaphore,
  Stream,
} from "effect";
import { AppMessages } from "../appMessages/AppMessages";
import { encodeAppMessageRumor } from "../appMessages/codec";
import { AppMessageDraft } from "../appMessages/domain";
import { Chat } from "../chat/Chat";
import {
  encodeDeletionRumor,
  encodeEditRumor,
  encodeImageMessageRumor,
  encodeTextMessageRumor,
  encodeTokenMessageRumor,
} from "../chat/codec";
import {
  DeleteMessageDraft,
  EditMessageDraft,
  ImageMessageDraft,
  TextMessageDraft,
  TokenMessageDraft,
} from "../chat/domain";
import type {
  NoRelayReachable,
  RecipientNotReached,
  WrapNotDelivered,
} from "../domain/errors";
import { EventId, RumorId } from "../domain/primitives";
import type { ClientId, Pubkey, UnixSeconds } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { OperationFailed, PlainOperationSucceeded } from "../inspector/events";
import { redactInspectorSecrets } from "../internal/redactInspectorSecrets";
import type { Rumor } from "../internal/nostrEvent";
import { freshClientId } from "../internal/operations";
import { acquireStreamQueue } from "../internal/streamQueue";
import { nowSeconds } from "../internal/time";
import { sleepUnlessWoken } from "../internal/wakeups";
import { encodeReactionRumor, encodeRetractionRumor } from "../reactions/codec";
import { ReactionDraft, RetractionDraft } from "../reactions/domain";
import { Reactions } from "../reactions/Reactions";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import {
  EnqueueReceipt,
  OutboxJobFailed,
  OutboxJobId,
  OutboxJobSucceeded,
  StoredOutboxJob,
} from "./domain";
import type {
  OutboxOperation,
  OutboxReceipt,
  OutboxRef,
  OutboxResult,
} from "./domain";
import { OutboxStore } from "./OutboxStore";

const INITIAL_BACKOFF = Duration.seconds(1);
const MAX_BACKOFF = Duration.seconds(60);
const WOKEN_BACKOFF = Duration.seconds(5);

const freshJobId = Effect.sync(() => OutboxJobId.make(crypto.randomUUID()));

const fifo = (jobs: ReadonlyArray<StoredOutboxJob>): Array<StoredOutboxJob> =>
  [...jobs].sort((a, b) => a.enqueuedAt - b.enqueuedAt);

const normalizeOperation = (
  operation: OutboxOperation,
  clientId: ClientId,
  sentAt: UnixSeconds,
): OutboxOperation => {
  switch (operation._tag) {
    case "chat.text":
      return {
        _tag: operation._tag,
        draft: new TextMessageDraft({ ...operation.draft, clientId, sentAt }),
      };
    case "chat.token":
      return {
        _tag: operation._tag,
        draft: new TokenMessageDraft({ ...operation.draft, clientId, sentAt }),
      };
    case "chat.image":
      return {
        _tag: operation._tag,
        draft: new ImageMessageDraft({ ...operation.draft, clientId, sentAt }),
      };
    case "chat.edit":
      return {
        _tag: operation._tag,
        draft: new EditMessageDraft({ ...operation.draft, clientId, sentAt }),
      };
    case "chat.delete":
      return {
        _tag: operation._tag,
        draft: new DeleteMessageDraft({ ...operation.draft, clientId, sentAt }),
      };
    case "reaction":
      return {
        _tag: operation._tag,
        draft: new ReactionDraft({ ...operation.draft, clientId, sentAt }),
      };
    case "reaction.retract":
      return {
        _tag: operation._tag,
        draft: new RetractionDraft({ ...operation.draft, clientId, sentAt }),
      };
    case "appMessage":
      return {
        _tag: operation._tag,
        draft: new AppMessageDraft({ ...operation.draft, clientId, sentAt }),
      };
  }
};

const encodeOperationRumor = (
  operation: OutboxOperation,
  author: Pubkey,
  sentAt: UnixSeconds,
  clientId: ClientId,
): Rumor => {
  switch (operation._tag) {
    case "chat.text":
      return encodeTextMessageRumor(operation.draft, author, sentAt, clientId);
    case "chat.token":
      return encodeTokenMessageRumor(operation.draft, author, sentAt, clientId);
    case "chat.image":
      return encodeImageMessageRumor(operation.draft, author, sentAt, clientId);
    case "chat.edit":
      return encodeEditRumor(operation.draft, author, sentAt, clientId);
    case "chat.delete":
      return encodeDeletionRumor(operation.draft, author, sentAt, clientId);
    case "reaction":
      return encodeReactionRumor(operation.draft, author, sentAt, clientId);
    case "reaction.retract":
      return encodeRetractionRumor(operation.draft, author, sentAt, clientId);
    case "appMessage":
      return encodeAppMessageRumor(operation.draft, author, sentAt, clientId);
  }
};

/**
 * The rumor id `Outbox.enqueue` gives `operation` when `author` enqueues it,
 * known before enqueueing once its draft names its `clientId` and `sentAt`;
 * `null` while either is missing, because enqueue then picks it.
 */
export const outboxRumorId = (
  operation: OutboxOperation,
  author: Pubkey,
): RumorId | null => {
  const { clientId, sentAt } = operation.draft;
  if (clientId === undefined || sentAt === undefined) return null;
  return RumorId.make(
    encodeOperationRumor(
      normalizeOperation(operation, clientId, sentAt),
      author,
      sentAt,
      clientId,
    ).id,
  );
};

interface OnlineEventTarget {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

const isOnlineEventTarget = (value: unknown): value is OnlineEventTarget =>
  typeof value === "object" &&
  value !== null &&
  "addEventListener" in value &&
  typeof value.addEventListener === "function" &&
  "removeEventListener" in value &&
  typeof value.removeEventListener === "function";

/**
 * Durable send queue over the Chat, Reactions and AppMessages verticals.
 * `enqueue` persists
 * a normalized job and precomputes its rumor, so the returned `rumorId` is
 * what every delivery retry publishes; a background worker delivers jobs
 * FIFO per peer with invisible backoff retries on delivery errors. Terminal
 * outcomes surface on `results` — a single-consumer stream — and a terminal
 * job is only deleted by `ack`, so unacked terminals re-emit when the service
 * is rebuilt (at-least-once handshake). Jobs stored under a different identity
 * than the current one fail with "identity-changed" at startup; runtime
 * identity changes rebuild the whole runtime, so no live watching is needed.
 */
export class Outbox extends Context.Service<Outbox>()("linkstr/Outbox", {
  make: Effect.gen(function* () {
    const store = yield* OutboxStore;
    const chat = yield* Chat;
    const reactions = yield* Reactions;
    const appMessages = yield* AppMessages;
    const identity = yield* LinkstrIdentity;
    // Optional: the sends bring their own transport, and only a wakeup needs it here.
    const woken = Option.getOrUndefined(
      yield* Effect.serviceOption(NostrTransport),
    )?.woken;
    const inspector = yield* Inspector.orNoop;

    const terminals = yield* acquireStreamQueue(
      Queue.unbounded<OutboxResult, Cause.Done>(),
    );
    const wake = yield* Effect.acquireRelease(
      Queue.sliding<void>(1),
      Queue.shutdown,
    );

    const retries = new Set<Queue.Queue<void>>();
    const slots = Semaphore.makeUnsafe(4);
    const target: unknown = globalThis;
    if (isOnlineEventTarget(target)) {
      const flush = (): void => {
        for (const retry of retries) Queue.offerUnsafe(retry, undefined);
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => target.addEventListener("online", flush)),
        () => Effect.sync(() => target.removeEventListener("online", flush)),
      );
    }

    const dispatch = (
      operation: OutboxOperation,
    ): Effect.Effect<
      OutboxReceipt,
      RecipientNotReached | NoRelayReachable | WrapNotDelivered
    > => {
      switch (operation._tag) {
        case "chat.text":
          return chat.sendText(operation.draft);
        case "chat.token":
          return chat.sendToken(operation.draft);
        case "chat.image":
          return chat.sendImage(operation.draft);
        case "chat.edit":
          return chat.edit(operation.draft);
        case "chat.delete":
          return chat.deleteMessage(operation.draft);
        case "reaction":
          return reactions.react(operation.draft);
        case "reaction.retract":
          return reactions.retract(operation.draft);
        case "appMessage":
          return appMessages.send(operation.draft);
      }
    };

    const settle = (
      job: StoredOutboxJob,
      result: OutboxResult,
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        yield* store.update(
          new StoredOutboxJob({
            ...job,
            state: { _tag: "awaiting-ack", result },
          }),
        );
        yield* Queue.offer(terminals, result);
        inspector.emit(() =>
          result._tag === "OutboxJobSucceeded"
            ? new PlainOperationSucceeded(
                {
                  name: "outbox.job",
                  params: { jobId: job.jobId, ref: job.ref },
                  eventIds: [EventId.make(result.receipt.rumorId)],
                  result,
                },
                { disableChecks: true },
              )
            : new OperationFailed(
                {
                  name: "outbox.job",
                  params: { jobId: job.jobId, ref: job.ref },
                  error: result,
                },
                { disableChecks: true },
              ),
        );
      });

    const runToTerminal = (job: StoredOutboxJob): Effect.Effect<void> =>
      Effect.gen(function* () {
        let backoff = INITIAL_BACKOFF;
        while (true) {
          const attempt = yield* Effect.exit(
            slots.withPermits(1)(dispatch(job.operation)),
          );
          if (Exit.isSuccess(attempt)) {
            return yield* settle(
              job,
              new OutboxJobSucceeded({
                jobId: job.jobId,
                ref: job.ref,
                receipt: attempt.value,
              }),
            );
          }
          if (Cause.hasInterruptsOnly(attempt.cause)) {
            return yield* Effect.interrupt;
          }
          if (Option.isNone(Cause.findErrorOption(attempt.cause))) {
            return yield* settle(
              job,
              new OutboxJobFailed({
                jobId: job.jobId,
                ref: job.ref,
                reason: "unexpected-error",
                detail: Cause.pretty(attempt.cause),
              }),
            );
          }
          const retry = yield* Queue.sliding<void>(1);
          retries.add(retry);
          yield* Effect.race(
            sleepUnlessWoken(woken, backoff, WOKEN_BACKOFF),
            Queue.take(retry),
          ).pipe(Effect.ensuring(Effect.sync(() => retries.delete(retry))));
          backoff = Duration.min(Duration.times(backoff, 2), MAX_BACKOFF);
        }
      });

    const emitStartup = Effect.gen(function* () {
      for (const job of fifo(yield* store.loadAll)) {
        if (job.state._tag === "awaiting-ack") {
          yield* Queue.offer(terminals, job.state.result);
        } else if (job.pubkey !== identity.pubkey) {
          yield* settle(
            job,
            new OutboxJobFailed({
              jobId: job.jobId,
              ref: job.ref,
              reason: "identity-changed",
              detail: `enqueued under ${job.pubkey}, current identity is ${identity.pubkey}`,
            }),
          );
        }
      }
    });

    const active = new Set<Pubkey>();
    yield* Effect.forkScoped(
      Effect.gen(function* () {
        yield* emitStartup;
        while (true) {
          for (const job of fifo(yield* store.loadAll)) {
            const peer = job.operation.draft.to;
            if (job.state._tag !== "queued" || active.has(peer)) continue;
            active.add(peer);
            yield* Effect.forkChild(
              runToTerminal(job).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    active.delete(peer);
                    Queue.offerUnsafe(wake, undefined);
                  }),
                ),
              ),
            );
          }
          yield* Queue.take(wake);
        }
      }),
    );

    const insertJob = (
      operation: OutboxOperation,
      ref: OutboxRef,
    ): Effect.Effect<StoredOutboxJob> =>
      Effect.gen(function* () {
        const job = new StoredOutboxJob({
          jobId: yield* freshJobId,
          ref,
          operation,
          pubkey: identity.pubkey,
          enqueuedAt: yield* nowSeconds,
          state: { _tag: "queued" },
        });
        yield* store.insert(job);
        yield* Queue.offer(wake, undefined);
        return job;
      });

    const enqueue = (
      operation: OutboxOperation,
      ref: OutboxRef,
    ): Effect.Effect<EnqueueReceipt> =>
      Effect.gen(function* () {
        const clientId = operation.draft.clientId ?? (yield* freshClientId);
        const sentAt = operation.draft.sentAt ?? (yield* nowSeconds);
        const normalized = normalizeOperation(operation, clientId, sentAt);
        const rumor = encodeOperationRumor(
          normalized,
          identity.pubkey,
          sentAt,
          clientId,
        );
        const job = yield* insertJob(normalized, ref);
        const receipt = new EnqueueReceipt({
          jobId: job.jobId,
          ref,
          rumorId: RumorId.make(rumor.id),
          clientId,
          sentAt,
        });
        inspector.emit(
          () =>
            new PlainOperationSucceeded(
              {
                name: "outbox.enqueue",
                params: redactInspectorSecrets({ ref, operation: normalized }),
                eventIds: [EventId.make(rumor.id)],
                result: receipt,
              },
              { disableChecks: true },
            ),
        );
        return receipt;
      });

    const ack = (jobId: OutboxJobId): Effect.Effect<void> =>
      store.remove(jobId);

    return {
      enqueue,
      /** Terminal outcomes only; single-consumer — fan out downstream. */
      results: Stream.fromQueue(terminals),
      ack,
    } as const;
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
