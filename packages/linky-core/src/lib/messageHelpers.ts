import type { LocalNostrMessage } from "../types/appTypes";
import { trimString } from "../utils/validation";
import {
  carriesPayment,
  DELETED_MESSAGE_CONTENT,
  isDeletedMessage,
} from "./deletedMessage";

type Scope = Pick<LocalNostrMessage, "contactId" | "direction">;

const convKey = (m: Scope, id: string | null | undefined): string => {
  const v = trimString(id);
  const cid = trimString(m.contactId);
  const dir = trimString(m.direction);
  return v && cid && (dir === "in" || dir === "out")
    ? `${cid}|${dir}|${v}`
    : "";
};

export const getLocalNostrMessageRumorKey = (
  m: Scope & Pick<LocalNostrMessage, "rumorId">,
): string => convKey(m, m.rumorId);

export const getLocalNostrMessageClientKey = (
  m: Scope & Pick<LocalNostrMessage, "clientId">,
): string => convKey(m, m.clientId);

const score = (m: LocalNostrMessage): number =>
  (trimString(m.wrapId) ? 4 : 0) +
  (trimString(m.clientId) ? 2 : 0) +
  (getLocalNostrMessageRumorKey(m) ? 1 : 0) +
  ((m.status ?? "sent") === "sent" ? 1 : 0);

const pickPreferred = (
  a: LocalNostrMessage,
  b: LocalNostrMessage,
): LocalNostrMessage => {
  const diff = score(b) - score(a);
  if (diff !== 0) return diff > 0 ? b : a;
  return b.createdAtSec >= a.createdAtSec ? b : a;
};

const preferText = (
  a: string | null | undefined,
  b: string | null | undefined,
): string | null | undefined =>
  trimString(a) ||
  trimString(b) ||
  (a === null || b === null ? null : undefined);

const mergeMeta = (
  p: LocalNostrMessage,
  a: LocalNostrMessage,
): LocalNostrMessage => {
  const clientId = preferText(p.clientId, a.clientId);
  const replyToId = preferText(p.replyToId, a.replyToId);
  const replyToContent = preferText(p.replyToContent, a.replyToContent);
  const rootMessageId = preferText(p.rootMessageId, a.rootMessageId);
  const editedFromId = preferText(p.editedFromId, a.editedFromId);
  const originalContent = preferText(p.originalContent, a.originalContent);
  const isEdited = p.isEdited || a.isEdited ? true : (p.isEdited ?? a.isEdited);
  const localOnly =
    p.localOnly || a.localOnly ? true : (p.localOnly ?? a.localOnly);
  return {
    ...p,
    rumorId: preferText(p.rumorId, a.rumorId) ?? null,
    pubkey: preferText(p.pubkey, a.pubkey) ?? p.pubkey,
    editedAtSec: p.editedAtSec ?? a.editedAtSec ?? null,
    ...(clientId ? { clientId } : {}),
    ...(isEdited !== undefined ? { isEdited } : {}),
    ...(localOnly !== undefined ? { localOnly } : {}),
    ...(replyToId ? { replyToId } : {}),
    ...(replyToContent ? { replyToContent } : {}),
    ...(rootMessageId ? { rootMessageId } : {}),
    ...(editedFromId ? { editedFromId } : {}),
    ...(originalContent ? { originalContent } : {}),
  };
};

const asDeleted = (
  m: LocalNostrMessage,
  deletedAtSec: number,
): LocalNostrMessage => ({
  ...m,
  content: DELETED_MESSAGE_CONTENT,
  deletedAtSec,
  originalContent: null,
  replyToContent: null,
});

const mergeDeletion = (
  merged: LocalNostrMessage,
  a: LocalNostrMessage,
  b: LocalNostrMessage,
): LocalNostrMessage => {
  const del = isDeletedMessage(a) ? a : isDeletedMessage(b) ? b : null;
  if (!del) return merged;
  const other = del === a ? b : a;
  return !isDeletedMessage(other) && carriesPayment(other.content)
    ? mergeMeta(other, del)
    : asDeleted(merged, del.deletedAtSec ?? 0);
};

export const compareMessagesByTime = (
  a: LocalNostrMessage,
  b: LocalNostrMessage,
): number => {
  const diff = a.createdAtSec - b.createdAtSec;
  if (diff !== 0) return diff;
  const aAt = a.createdAt ?? "";
  const bAt = b.createdAt ?? "";
  return aAt < bAt ? -1 : aAt > bAt ? 1 : 0;
};

const convRumorKey = (m: LocalNostrMessage): string => {
  const cid = trimString(m.contactId);
  const rid = trimString(m.rumorId);
  return cid && rid ? `${cid}|${rid}` : "";
};

const applyDeletions = (msgs: LocalNostrMessage[]): LocalNostrMessage[] => {
  const deletedAt = new Map<string, number>();
  for (const m of msgs) {
    const k = convRumorKey(m);
    if (k && isDeletedMessage(m)) deletedAt.set(k, m.deletedAtSec ?? 0);
  }
  if (!deletedAt.size) return msgs;
  const protectedKeys = new Set<string>();
  for (const m of msgs) {
    const k = convRumorKey(m);
    if (deletedAt.has(k) && !isDeletedMessage(m) && carriesPayment(m.content))
      protectedKeys.add(k);
  }
  const shown = new Set<string>();
  return msgs.flatMap((m) => {
    const k = convRumorKey(m);
    const delAt = deletedAt.get(k);
    if (delAt === undefined) return [m];
    if (protectedKeys.has(k)) return isDeletedMessage(m) ? [] : [m];
    if (shown.has(k)) return [];
    shown.add(k);
    return [isDeletedMessage(m) ? m : asDeleted(m, delAt)];
  });
};

export const dedupeNostrMessagesByPriority = (
  input: readonly LocalNostrMessage[],
): LocalNostrMessage[] => {
  const rows = [...input].sort(compareMessagesByTime);
  const out: LocalNostrMessage[] = [];
  const byWrap = new Map<string, number>();
  const byClient = new Map<string, number>();
  const byRumor = new Map<string, number>();
  let mergedAny = false;

  for (const msg of rows) {
    const w = trimString(msg.wrapId);
    const ck = getLocalNostrMessageClientKey(msg);
    const rk = getLocalNostrMessageRumorKey(msg);
    const wi = w ? byWrap.get(w) : undefined;
    const ci = wi === undefined && ck ? byClient.get(ck) : undefined;
    const ri =
      wi === undefined && ci === undefined && rk ? byRumor.get(rk) : undefined;
    const idx = wi ?? ci ?? ri;

    if (idx === undefined) {
      const i = out.push(msg) - 1;
      if (w) byWrap.set(w, i);
      if (ck) byClient.set(ck, i);
      if (rk) byRumor.set(rk, i);
      continue;
    }

    mergedAny = true;
    const cur = out[idx];
    const cw = trimString(cur.wrapId);
    const cc = trimString(cur.clientId);
    const mc = trimString(msg.clientId);
    const keepCur =
      (ci !== undefined && cw && w && cw !== w) ||
      (ri !== undefined && ((cw && w && cw !== w) || (cc && mc && cc !== mc)));
    const next = keepCur ? cur : pickPreferred(cur, msg);
    const alt = next === cur ? msg : cur;
    out[idx] = mergeDeletion(mergeMeta(next, alt), cur, msg);

    const nw = trimString(next.wrapId);
    const nck = getLocalNostrMessageClientKey(next);
    const nrk = getLocalNostrMessageRumorKey(next);
    const ark = getLocalNostrMessageRumorKey(alt);
    if (nw) byWrap.set(nw, idx);
    if (nck) byClient.set(nck, idx);
    if (nrk) byRumor.set(nrk, idx);
    if (ark) byRumor.set(ark, idx);
  }
  if (mergedAny) out.sort(compareMessagesByTime);
  return applyDeletions(out);
};

const baseEditKey = (m: LocalNostrMessage): string =>
  convKey(m, trimString(m.editedFromId) || trimString(m.rumorId));

export const dedupeChatMessages = (
  list: LocalNostrMessage[],
): LocalNostrMessage[] => {
  const seenW = new Set<string>();
  const seenC = new Set<string>();
  const seenR = new Set<string>();
  const seenF = new Set<string>();
  const deduped: LocalNostrMessage[] = [];

  for (const m of dedupeNostrMessagesByPriority(list)) {
    const w = trimString(m.wrapId);
    const ck = getLocalNostrMessageClientKey(m);
    const rk = getLocalNostrMessageRumorKey(m);
    if ((w && seenW.has(w)) || (ck && seenC.has(ck)) || (rk && seenR.has(rk)))
      continue;
    if (!w && !ck) {
      const c = trimString(m.content);
      const fk = `${trimString(m.direction)}|${m.createdAtSec || 0}|${c}`;
      if (c && (m.createdAtSec || 0) > 0) {
        if (seenF.has(fk)) continue;
        seenF.add(fk);
      }
    }
    if (w) seenW.add(w);
    if (ck) seenC.add(ck);
    if (rk) seenR.add(rk);
    deduped.push(m);
  }

  const visible = new Map<string, LocalNostrMessage>();
  for (const m of deduped) {
    const k = baseEditKey(m);
    if (!k) continue;
    const cur = visible.get(k);
    if (!cur) {
      visible.set(k, m);
      continue;
    }
    const edDiff =
      (trimString(m.editedFromId) || m.isEdited ? 1 : 0) -
      (trimString(cur.editedFromId) || cur.isEdited ? 1 : 0);
    const atDiff = (m.editedAtSec ?? 0) - (cur.editedAtSec ?? 0);
    if (
      edDiff > 0 ||
      (edDiff === 0 &&
        (atDiff > 0 || (atDiff === 0 && m.createdAtSec >= cur.createdAtSec)))
    )
      visible.set(k, m);
  }

  return deduped.filter((m) => {
    const k = baseEditKey(m);
    return !k || visible.get(k)?.id === m.id;
  });
};
