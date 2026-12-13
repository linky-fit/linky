import type * as LSH from "@linky-fit/linkshu";
import { isStoredCashuErrorTransient } from "./cashuStoredError";
import { tokenProofsKey as pkey } from "./tokenText";
export const isOpenTransfer = (t: LSH.TokenTransfer): boolean =>
  t.kind === "send"
    ? t.status === "issued" ||
      t.status === "pending" ||
      t.status === "externalized"
    : t.status === "pending" || t.status === "failed";
export const canReturnTransfer = isOpenTransfer;
export const isIssuedTransfer = (t: LSH.TokenTransfer): boolean =>
  t.kind === "send" && t.status === "issued";
export const isPendingDeferredReceive = (op: LSH.StoredOperation): boolean =>
  op.kind === "deferredReceive" && op.status === "pending";
export const isShownDeferredReceive = (op: LSH.StoredOperation): boolean =>
  isPendingDeferredReceive(op) && op.unit === "sat";
export const isInterruptedReceive = (t: LSH.TokenTransfer): boolean =>
  t.kind === "receive" &&
  (t.status === "pending" ||
    (t.status === "failed" && isStoredCashuErrorTransient(t.error)));
export const takenTokenProofs = (
  ts: ReadonlyArray<LSH.TokenTransfer>,
  ops: ReadonlyArray<LSH.StoredOperation>,
): ReadonlySet<string> => {
  const resumable = new Set(
    ts.filter(isInterruptedReceive).map((t) => pkey(t.tokenText)),
  );
  const texts = [
    ...ts.map((t) => t.tokenText),
    ...ops.flatMap((o) =>
      o.kind === "deferredReceive" && o.tokenText ? [o.tokenText] : [],
    ),
  ];
  return new Set(
    texts.flatMap((t) => {
      const k = pkey(t);
      return k === null || resumable.has(k) ? [] : [k];
    }),
  );
};
export const receivedTokenProofs = (
  ts: ReadonlyArray<LSH.TokenTransfer>,
): ReadonlySet<string> =>
  new Set(
    ts.flatMap((t) => {
      const k =
        t.kind === "receive" && t.status === "done" ? pkey(t.tokenText) : null;
      return k === null ? [] : [k];
    }),
  );
export const sentTokenClaims = (
  ts: ReadonlyArray<LSH.TokenTransfer>,
  proofs: ReadonlyArray<LSH.StoredProof>,
): ReadonlyMap<string, boolean> => {
  const out = new Set(
    proofs.flatMap((p) => (p.operationId ? [p.operationId] : [])),
  );
  const m = new Map<string, boolean>();
  for (const t of ts) {
    if (t.kind !== "send") continue;
    const k = pkey(t.tokenText);
    if (k !== null) m.set(k, t.status === "done" && !out.has(t.id));
  }
  return m;
};
