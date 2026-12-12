import type { OutboxRef, OutboxResult } from "@linky-fit/linkstr";
import { diag } from "../diagnostics/diagnosticsLog";
import type * as T from "../types/appTypes";
const parseRef = (ref: OutboxRef) => {
  for (const kind of ["deletion", "message", "reaction"] as const) {
    if (ref.startsWith(`${kind}:`)) {
      const id = ref.slice(kind.length + 1).trim();
      return id ? { id, kind } : null;
    }
  }
  return null;
};
const listeners = new Set<(id: string) => void>();
export const onMessageJobFailed = (fn: (id: string) => void): (() => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const applyOutboxResult = (
  res: OutboxResult,
  deps: {
    readonly updateLocalNostrMessage: T.UpdateLocalNostrMessage;
    readonly updateLocalNostrReaction: T.UpdateLocalNostrReaction;
    readonly logJobFailed?:
      | ((f: {
          readonly detail: string;
          readonly reason: string;
          readonly ref: OutboxRef;
        }) => void)
      | undefined;
  },
): void => {
  diag("send.outboxResult", {
    ref: res.ref,
    result: res._tag,
    receipt: res._tag === "OutboxJobSucceeded" ? res.receipt._tag : null,
    reason: res._tag === "OutboxJobFailed" ? res.reason : null,
  });
  const p = parseRef(res.ref);
  if (!p) return;
  if (res._tag === "OutboxJobFailed") {
    deps.logJobFailed?.({
      detail: res.detail,
      reason: res.reason,
      ref: res.ref,
    });
    if (p.kind === "message") for (const l of listeners) l(p.id);
    return;
  }
  const r = res.receipt;
  if (
    (r._tag === "ChatMessageReceipt" || r._tag === "MessageEditReceipt") &&
    p.kind === "message"
  )
    deps.updateLocalNostrMessage(p.id, {
      rumorId: r._tag === "MessageEditReceipt" ? r.editOf : r.rumorId,
      status: "sent",
    });
  else if (r._tag === "ReactionReceipt" && p.kind === "reaction")
    deps.updateLocalNostrReaction(p.id, { status: "sent", wrapId: r.rumorId });
};
