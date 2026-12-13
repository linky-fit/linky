import type { ContactId, ConversationsRepository } from "@linky-fit/linksync";
import { Effect } from "effect";
import { useEffect, useRef } from "react";
import * as U from "../../lib/chatUnread";
import { readCursorUpTo } from "../../lib/observedReadState";
import { runWrite } from "../../lib/storeWrite";
import type * as AT from "../../types/appTypes";

const adv = U.resolveChatLastSeenAdvance;
const sum = U.summarizeConversationReadTimes;
export const useChatReadCursorSync = (p: {
  chatMessages: readonly AT.LocalNostrMessage[];
  conversations: Pick<ConversationsRepository, "ensureDirect" | "markSeen">;
  documentVisible: boolean;
  hydrated: boolean;
  route: AT.RouteWithOptionalId;
  selectedContact: { chatLastSeenAtSec?: number | null; id: ContactId } | null;
  observedIds?: ReadonlySet<string> | undefined;
}): void => {
  const wRef = useRef(new Map<string, number>());
  const { chatMessages: msgs, conversations: c, documentVisible: vis } = p;
  const { hydrated: hyd, observedIds: obs, route, selectedContact: ct } = p;
  useEffect(() => {
    if (!vis || !hyd || route.kind !== "chat" || !ct) return;
    const cid = ct.id.trim();
    if (!cid || cid !== (route.id ?? "").trim()) return;
    const st = ct.chatLastSeenAtSec ?? 0;
    const s0 = Number.isFinite(st) && st > 0 ? st : 0;
    const last = Math.max(s0, wRef.current.get(cid) ?? 0);
    const target =
      obs === undefined
        ? adv(sum(msgs), last || null)
        : readCursorUpTo(msgs, obs, last);
    if (target === null || !Number.isSafeInteger(target) || target <= 0) return;
    const map = wRef.current;
    map.set(cid, target);
    const mark = (x: { id: Parameters<typeof c.markSeen>[0] }) =>
      c.markSeen(x.id, target);
    const warn = "[linky][conversations] read cursor write failed";
    void runWrite(Effect.flatMap(c.ensureDirect(ct.id), mark)).then(
      (r) => !r.ok && (map.delete(cid), console.warn(warn, r)),
    );
  }, [c, ct, hyd, msgs, obs, route, vis]);
};
