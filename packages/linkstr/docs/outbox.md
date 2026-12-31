# Outbox

`Outbox` is the send queue: enqueue a job, get a deterministic rumor id back immediately, and let a background worker deliver it with retries until a relay accepts it. Use it for sends that must survive offline periods and restarts; send directly for everything else.

## Storage and lifetime

Two things decide whether the queue is actually durable:

- **The store.** The job list lives behind the `OutboxStore` port. The default, `OutboxStore.inMemory`, is lost on restart; pass `OutboxStore.fromStringStorage(storage, key)` (one JSON array under `key`, `storage` is any `{ getItem, setItem }`) through `linkstrServices({ outboxStore })`, `runLinkstr` or `LinkstrConfig.outboxStore`. An unreadable stored value decodes as an empty list; individual corrupt entries in a stored array are skipped.
- **The runtime.** The delivery worker is scoped to the `Outbox` service. When the runtime that built it closes, the worker stops; queued jobs stay in the store and resume when the next runtime builds the service. A `runLinkstr` call that enqueues and returns therefore delivers nothing by itself.

## Enqueue, deliver, observe

Keep one long-lived runtime, mount the results consumer once, and enqueue through the same runtime:

```ts
import { Effect, ManagedRuntime, Stream } from "effect";
import {
  linkstrServices,
  MessageText,
  NostrTransportSimplePool,
  Outbox,
  OutboxRef,
  OutboxStore,
  TextMessageDraft,
  type NostrSecretKey,
  type OutboxResult,
  type Pubkey,
  type RelayUrl,
  type StringStorage,
} from "@linky-fit/linkstr";

/** Placeholder: write the outcome to the row named by `result.ref`. */
declare const persistResult: (result: OutboxResult) => Promise<void>;

export const startOutbox = (
  secretKey: NostrSecretKey,
  relays: ReadonlyArray<RelayUrl>,
  storage: StringStorage,
) => {
  const runtime = ManagedRuntime.make(
    linkstrServices({
      secretKey,
      readRelays: relays,
      writeRelays: relays,
      transport: NostrTransportSimplePool,
      outboxStore: OutboxStore.fromStringStorage(storage, "myapp.outbox"),
    }),
  );

  // Persist each completed result, then ack it. Mount exactly once per runtime.
  runtime.runFork(
    Effect.flatMap(Outbox, (outbox) =>
      Stream.runForEach(outbox.results, (result) =>
        Effect.promise(() => persistResult(result)).pipe(
          Effect.andThen(outbox.ack(result.jobId)),
        ),
      ),
    ),
  );

  const queueText = (to: Pubkey, text: string, rowId: string) =>
    runtime.runPromise(
      Effect.flatMap(Outbox, (outbox) =>
        outbox.enqueue(
          {
            _tag: "chat.text",
            draft: new TextMessageDraft({
              to,
              content: MessageText.make(text),
            }),
          },
          OutboxRef.make(`message:${rowId}`),
        ),
      ),
    );

  return { queueText, stop: () => runtime.dispose() };
};
```

In React the runtime is `linkstrRuntimeAtom`, the consumer is `useOutboxResults`, and enqueueing is the `enqueueOutbox` command ([react.md](./react.md#outbox)).

`enqueue(operation, ref)` returns an `EnqueueReceipt` at once. The rumor is encoded at enqueue time, so its `rumorId` is the exact id every retry publishes; write it to your local row now. A draft that names its `clientId` and `sentAt` fixes that id before enqueueing: `outboxRumorId(operation, author)` returns it (or `null` while either is missing), so the row can be stored with its rumor id in one write before you enqueue; compare it with the receipt's when the enqueueing identity could differ from `author`. Enqueue success means the job is stored, not that any relay accepted it.

| Operation `_tag`   | `draft`              | Delivered by         |
| ------------------ | -------------------- | -------------------- |
| `chat.text`        | `TextMessageDraft`   | `Chat.sendText`      |
| `chat.token`       | `TokenMessageDraft`  | `Chat.sendToken`     |
| `chat.image`       | `ImageMessageDraft`  | `Chat.sendImage`     |
| `chat.edit`        | `EditMessageDraft`   | `Chat.edit`          |
| `chat.delete`      | `DeleteMessageDraft` | `Chat.deleteMessage` |
| `reaction`         | `ReactionDraft`      | `Reactions.react`    |
| `reaction.retract` | `RetractionDraft`    | `Reactions.retract`  |
| `appMessage`       | `AppMessageDraft`    | `AppMessages.send`   |

`ref` is an opaque `OutboxRef` you choose (for example `message:<rowId>`). It comes back unchanged on the result and is the only link between a completed result and your row.

Everything else (seen receipts, payment notices, bank offers, plain events) is sent directly and fails at once with the error its guide names; a queued send never fails on a delivery error, it retries. Seen receipts in particular must stay direct: a retried stale cursor would move the peer's marker backwards.

## Retry and ordering

- Delivery is FIFO per recipient: the next job starts once a relay accepted the last one’s recipient copy, without waiting for the other relays. An `appMessage` job waits for all of them. Up to four recipients can send concurrently, and at most 16 jobs wait for relays at a time. A retry sleeps without taking a slot, so a missing inbox only holds up that recipient’s later messages.
- Delivery errors (`SignerUnavailable`, `RecipientNotReached`, `NoRelayReachable`, `WrapNotDelivered`) are retried automatically: sleep 1 s, doubling to a 60 s cap, forever. You never retry a queued job yourself.
- A browser `online` event wakes sleeping retries, and so does a [wakeup](./concepts.md#dead-connections-and-wakeups) of the transport. Enqueueing work for another peer leaves their backoff intact.
- Only two things end a job without success: an unexpected defect (`OutboxJobFailed` with `reason: "unexpected-error"`) and a job enqueued under another pubkey found at startup (`reason: "identity-changed"`). Jobs are never sent under a different key than they were enqueued with.
- A job completes, and its result comes, when every relay answered or timed out, so results can come in another order than the jobs. A restart before the result is stored sends the same rumor again to every relay. If the store recorded a relay's acceptance, the replay omits the push mark. Otherwise the recipient may get a second notification.
- When the storage refuses to record a finished job, for example because it is full, the write is tried again after 1 s, doubling to 60 s, and the result comes once it is stored. The retry only writes the result. It does not publish the message again within that session.
- A completed job stays stored as `awaiting-ack` until you `ack(jobId)`. Rebuilding the service re-emits every unacked result (at-least-once), so result handlers must be idempotent.

## Results

`outbox.results` is a single-consumer `Stream<OutboxResult>` of completed jobs only: `OutboxJobSucceeded` with the vertical's receipt, or `OutboxJobFailed` with `reason` and `detail`; both carry `jobId` and your `ref`.

In React, use `useOutboxResults(handler)`, or set `outboxResultsHandlerAtom` to `{ onResult }` and mount `outboxResultsAtom` once. Both ack only after the async handler resolves; a rejection leaves the result for the next runtime build. Clear a manually registered handler to `null` on cleanup.

Persist the outcome, then ack. `OutboxJobSucceeded` means a relay accepted the recipient copy ([honest delivery](./concepts.md#honest-delivery)); the peer's own inbox still has to receive it. Match the row by `ref`, mark it sent with `receipt.rumorId` (or `receipt.editOf` for edits; a deletion's `receipt.deleteOf` names a row you already removed, and a retraction leaves nothing to update) and, if you track wraps, `receipt.selfCopy.wrapId`.
