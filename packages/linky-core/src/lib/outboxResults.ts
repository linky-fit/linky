import type { OutboxRef, OutboxResult } from "@linky-fit/linkstr";
import { diag } from "../diagnostics/diagnosticsLog";
import type {
  UpdateLocalNostrMessage,
  UpdateLocalNostrReaction,
} from "../types/appTypes";

type ParsedOutboxRef =
  | { id: string; kind: "deletion" }
  | { id: string; kind: "message" }
  | { id: string; kind: "reaction" }
  | { id: string; kind: "retraction" };

const parseOutboxRef = (ref: OutboxRef): ParsedOutboxRef | null => {
  for (const kind of [
    "deletion",
    "message",
    "reaction",
    "retraction",
  ] as const) {
    const prefix = `${kind}:`;
    if (!ref.startsWith(prefix)) continue;
    const id = ref.slice(prefix.length).trim();
    return id ? { id, kind } : null;
  }
  return null;
};

const messageJobFailedListeners = new Set<(messageRowId: string) => void>();

/** Tells a sender that the outbox gave up on the job of a message row. */
export const onMessageJobFailed = (
  listener: (messageRowId: string) => void,
): (() => void) => {
  messageJobFailedListeners.add(listener);
  return () => messageJobFailedListeners.delete(listener);
};

export interface OutboxFailureLog {
  readonly detail: string;
  readonly reason: string;
  readonly ref: OutboxRef;
}

export interface OutboxResultTargets {
  readonly updateLocalNostrMessage: UpdateLocalNostrMessage;
  readonly updateLocalNostrReaction: UpdateLocalNostrReaction;
  /** Records a job the outbox gave up on, e.g. in the push debug log. */
  readonly logJobFailed?: ((failure: OutboxFailureLog) => void) | undefined;
}

/** Reconciles one outbox terminal into the local row its `ref` names. */
export const applyOutboxResult = (
  result: OutboxResult,
  {
    updateLocalNostrMessage,
    updateLocalNostrReaction,
    logJobFailed,
  }: OutboxResultTargets,
): void => {
  diag("send.outboxResult", {
    ref: result.ref,
    result: result._tag,
    receipt: result._tag === "OutboxJobSucceeded" ? result.receipt._tag : null,
    reason: result._tag === "OutboxJobFailed" ? result.reason : null,
  });
  const parsedRef = parseOutboxRef(result.ref);
  if (!parsedRef) return;

  if (result._tag === "OutboxJobFailed") {
    logJobFailed?.({
      detail: result.detail,
      reason: result.reason,
      ref: result.ref,
    });
    if (parsedRef.kind === "message") {
      for (const listener of messageJobFailedListeners) listener(parsedRef.id);
    }
    return;
  }

  const receipt = result.receipt;
  switch (receipt._tag) {
    case "ChatMessageReceipt":
    case "MessageEditReceipt":
      if (parsedRef.kind !== "message") return;
      updateLocalNostrMessage(parsedRef.id, {
        rumorId:
          receipt._tag === "MessageEditReceipt"
            ? receipt.editOf
            : receipt.rumorId,
        status: "sent",
      });
      return;
    case "MessageDeletionReceipt":
    case "RetractionReceipt":
      // The row changed when the job was enqueued.
      return;
    case "ReactionReceipt":
      if (parsedRef.kind !== "reaction") return;
      updateLocalNostrReaction(parsedRef.id, {
        status: "sent",
        wrapId: receipt.rumorId,
      });
      return;
  }
};
