# Outbox

`Outbox` is a durable FIFO send queue for `OutboxOperation` (`chat.text`, `chat.token`, `chat.image`, `chat.edit`, `chat.delete`, `reaction`, `appMessage`) backed by `OutboxStore` (`OutboxStore.fromStringStorage(storage, key)` or `.inMemory`).

- `enqueue(operation, ref)` normalizes `clientId`/`sentAt`, persists the job, and returns `EnqueueReceipt` with the deterministic `rumorId` (also computable upfront via `outboxRumorId(operation, author)`).
- A background worker retries delivery errors with exponential backoff (1s–60s) and wakes on `globalThis` `"online"` events.

## Results

`outbox.results` (single-consumer stream) emits `OutboxJobSucceeded` or `OutboxJobFailed` (`"identity-changed" | "unexpected-error"`). Persist the terminal outcome before calling `outbox.ack(jobId)`; unacked terminals replay on rebuild without re-sending.
