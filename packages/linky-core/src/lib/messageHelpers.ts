import type { LocalNostrMessage as Msg } from "../types/appTypes";
import { trimString as tr } from "../utils/validation";
import * as DM from "./deletedMessage";
type Scope = Pick<Msg, "contactId" | "direction">;
const ckey = (m: Scope, id: string | null | undefined) => {
  const v = tr(id);
  const c = tr(m.contactId);
  const d = tr(m.direction);
  return v && c && (d === "in" || d === "out") ? `${c}|${d}|${v}` : "";
};
export const getLocalNostrMessageRumorKey = (m: Scope & Pick<Msg, "rumorId">) =>
  ckey(m, m.rumorId);
export const getLocalNostrMessageClientKey = (
  m: Scope & Pick<Msg, "clientId">,
) => ckey(m, m.clientId);
const score = (m: Msg) =>
  (tr(m.wrapId) ? 4 : 0) +
  (tr(m.clientId) ? 2 : 0) +
  (getLocalNostrMessageRumorKey(m) ? 1 : 0) +
  ((m.status ?? "sent") === "sent" ? 1 : 0);
const pref = (a: string | null | undefined, b: string | null | undefined) =>
  tr(a) || tr(b) || (a === null || b === null ? null : undefined);
const mergeMeta = (p: Msg, a: Msg): Msg => {
  const cid = pref(p.clientId, a.clientId);
  const rTo = pref(p.replyToId, a.replyToId);
  const rTxt = pref(p.replyToContent, a.replyToContent);
  const root = pref(p.rootMessageId, a.rootMessageId);
  const edFrom = pref(p.editedFromId, a.editedFromId);
  const orig = pref(p.originalContent, a.originalContent);
  const isEd = p.isEdited || a.isEdited ? true : (p.isEdited ?? a.isEdited);
  const loc = p.localOnly || a.localOnly ? true : (p.localOnly ?? a.localOnly);
  return {
    ...p,
    rumorId: pref(p.rumorId, a.rumorId) ?? null,
    pubkey: pref(p.pubkey, a.pubkey) ?? p.pubkey,
    editedAtSec: p.editedAtSec ?? a.editedAtSec ?? null,
    ...(cid ? { clientId: cid } : {}),
    ...(isEd !== undefined ? { isEdited: isEd } : {}),
    ...(loc !== undefined ? { localOnly: loc } : {}),
    ...(rTo ? { replyToId: rTo } : {}),
    ...(rTxt ? { replyToContent: rTxt } : {}),
    ...(root ? { rootMessageId: root } : {}),
    ...(edFrom ? { editedFromId: edFrom } : {}),
    ...(orig ? { originalContent: orig } : {}),
  };
};
const asDel = (m: Msg, deletedAtSec: number): Msg => ({
  ...m,
  content: DM.DELETED_MESSAGE_CONTENT,
  deletedAtSec,
  originalContent: null,
  replyToContent: null,
});
export const compareMessagesByTime = (a: Msg, b: Msg): number =>
  a.createdAtSec - b.createdAtSec ||
  (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
const crKey = (m: Msg) => {
  const c = tr(m.contactId);
  const r = tr(m.rumorId);
  return c && r ? `${c}|${r}` : "";
};
const applyDeletions = (msgs: Msg[]): Msg[] => {
  const delAt = new Map<string, number>();
  for (const m of msgs) {
    const k = crKey(m);
    if (k && DM.isDeletedMessage(m)) delAt.set(k, m.deletedAtSec ?? 0);
  }
  if (!delAt.size) return msgs;
  const prot = new Set(
    msgs
      .filter(
        (m) =>
          delAt.has(crKey(m)) &&
          !DM.isDeletedMessage(m) &&
          DM.carriesPayment(m.content),
      )
      .map(crKey),
  );
  const shown = new Set<string>();
  return msgs.flatMap((m) => {
    const k = crKey(m);
    const at = delAt.get(k);
    if (at === undefined) return [m];
    if (prot.has(k)) return DM.isDeletedMessage(m) ? [] : [m];
    if (shown.has(k)) return [];
    shown.add(k);
    return [DM.isDeletedMessage(m) ? m : asDel(m, at)];
  });
};
export const dedupeNostrMessagesByPriority = (input: readonly Msg[]): Msg[] => {
  const out: Msg[] = [];
  const byW = new Map<string, number>();
  const byC = new Map<string, number>();
  const byR = new Map<string, number>();
  let mergedAny = false;
  for (const m of [...input].sort(compareMessagesByTime)) {
    const w = tr(m.wrapId);
    const ck = getLocalNostrMessageClientKey(m);
    const rk = getLocalNostrMessageRumorKey(m);
    const wi = w ? byW.get(w) : undefined;
    const ci = wi === undefined && ck ? byC.get(ck) : undefined;
    const ri =
      wi === undefined && ci === undefined && rk ? byR.get(rk) : undefined;
    const idx = wi ?? ci ?? ri;
    if (idx === undefined) {
      const i = out.push(m) - 1;
      if (w) byW.set(w, i);
      if (ck) byC.set(ck, i);
      if (rk) byR.set(rk, i);
      continue;
    }
    mergedAny = true;
    const cur = out[idx];
    const cw = tr(cur.wrapId);
    const cc = tr(cur.clientId);
    const mc = tr(m.clientId);
    const keepCur =
      (ci !== undefined && cw && w && cw !== w) ||
      (ri !== undefined && ((cw && w && cw !== w) || (cc && mc && cc !== mc)));
    const next = keepCur
      ? cur
      : score(m) !== score(cur)
        ? score(m) > score(cur)
          ? m
          : cur
        : m.createdAtSec >= cur.createdAtSec
          ? m
          : cur;
    const alt = next === cur ? m : cur;
    const merged = mergeMeta(next, alt);
    const del = DM.isDeletedMessage(cur)
      ? cur
      : DM.isDeletedMessage(m)
        ? m
        : null;
    const other = del === cur ? m : cur;
    out[idx] = del
      ? !DM.isDeletedMessage(other) && DM.carriesPayment(other.content)
        ? mergeMeta(other, del)
        : asDel(merged, del.deletedAtSec ?? 0)
      : merged;
    for (const [map, k] of [
      [byW, tr(next.wrapId)],
      [byC, getLocalNostrMessageClientKey(next)],
      [byR, getLocalNostrMessageRumorKey(next)],
      [byR, getLocalNostrMessageRumorKey(alt)],
    ] as const)
      if (k) map.set(k, idx);
  }
  if (mergedAny) out.sort(compareMessagesByTime);
  return applyDeletions(out);
};
const editKey = (m: Msg) => ckey(m, tr(m.editedFromId) || tr(m.rumorId));
export const dedupeChatMessages = (list: Msg[]): Msg[] => {
  const seenF = new Set<string>();
  const deduped = dedupeNostrMessagesByPriority(list).filter((m) => {
    if (tr(m.wrapId) || getLocalNostrMessageClientKey(m)) return true;
    const c = tr(m.content);
    if (!c || (m.createdAtSec || 0) <= 0) return true;
    const fk = `${tr(m.direction)}|${m.createdAtSec}|${c}`;
    if (seenF.has(fk)) return false;
    seenF.add(fk);
    return true;
  });
  const vis = new Map<string, Msg>();
  for (const m of deduped) {
    const k = editKey(m);
    if (!k) continue;
    const cur = vis.get(k);
    const edDiff = cur
      ? Number(Boolean(tr(m.editedFromId) || m.isEdited)) -
        Number(Boolean(tr(cur.editedFromId) || cur.isEdited))
      : 1;
    const atDiff = cur ? (m.editedAtSec ?? 0) - (cur.editedAtSec ?? 0) : 0;
    if (
      !cur ||
      edDiff > 0 ||
      (edDiff === 0 &&
        (atDiff > 0 || (atDiff === 0 && m.createdAtSec >= cur.createdAtSec)))
    )
      vis.set(k, m);
  }
  return deduped.filter((m) => {
    const k = editKey(m);
    return !k || vis.get(k)?.id === m.id;
  });
};
