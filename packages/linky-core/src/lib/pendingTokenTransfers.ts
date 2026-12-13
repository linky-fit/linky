import type { StoredProof, TokenTransfer } from "@linky-fit/linkshu";
import type { LocalNostrMessage } from "../types/appTypes";
import { isOpenTransfer } from "./cashuTransfers";
import { extractCashuTokenFromText, tokenProofsKey } from "./tokenText";
export const pendingTokenTransfers = (
  transfers: readonly TokenTransfer[],
  proofs: readonly StoredProof[],
) => {
  const out = new Set(
    proofs
      .filter((p) => p.state === "handedOut" || p.state === "externalized")
      .map((p) => p.operationId),
  );
  return transfers
    .filter(
      (t) =>
        t.kind === "send" &&
        (isOpenTransfer(t) || (t.status === "done" && out.has(t.id))),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
};
export const tokenChatMessages = (messages: readonly LocalNostrMessage[]) => {
  const byToken = new Map<string, LocalNostrMessage[]>();
  for (const m of messages) {
    const raw =
      extractCashuTokenFromText(m.content) ??
      extractCashuTokenFromText(m.originalContent ?? "");
    const key = raw === null ? null : tokenProofsKey(raw);
    if (key === null) continue;
    const list = byToken.get(key) ?? [];
    if (
      !list.some(
        (x) => x.contactId === m.contactId && x.direction === m.direction,
      )
    )
      list.push(m);
    byToken.set(key, list);
  }
  return (tokenText: string): readonly LocalNostrMessage[] =>
    byToken.get(tokenProofsKey(tokenText) ?? "") ?? [];
};
