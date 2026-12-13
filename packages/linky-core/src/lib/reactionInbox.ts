import * as LSTR from "@linky-fit/linkstr";
import type * as T from "../types/appTypes";
import { trimString as tr } from "../utils/validation";
import { isUnknownContactId } from "./contactIdentity";
import { allWrites, FOR_NOW, NO_WRITE, type WriteOutcome } from "./storeWrite";
export type ReactionInboxEvent =
  | LSTR.ReactionAdded
  | LSTR.OwnReactionConfirmed
  | LSTR.ReactionRetracted
  | LSTR.OwnRetractionConfirmed;
type Deferrable = LSTR.ReactionAdded | LSTR.OwnReactionConfirmed;
interface Session {
  deferredReactions: Map<LSTR.RumorId, Deferrable>;
  retractedReactions: Map<LSTR.RumorId, LSTR.Pubkey>;
}
export interface ReactionInboxContext {
  appendLocalNostrReaction: T.AppendLocalNostrReaction;
  identitySinceSec: number | null;
  isBlockedPubkey: (pubkey: string) => boolean;
  knownReactionKeys: ReadonlySet<string>;
  messages: readonly T.LocalNostrMessage[];
  myPubkey: LSTR.Pubkey;
  reactions: readonly T.LocalNostrReaction[];
  softDeleteLocalNostrReactionsByWrapIds: (
    ids: readonly string[],
  ) => Promise<WriteOutcome>;
  state: Session;
  storeRetractedReaction: (
    id: LSTR.RumorId,
    pk: LSTR.Pubkey,
  ) => Promise<WriteOutcome>;
  updateLocalNostrReaction: T.UpdateLocalNostrReaction;
  visibleSinceSec: number | null;
}
export const createReactionInboxSessionState = (): Session => ({
  deferredReactions: new Map(),
  retractedReactions: new Map(),
});
export const reactionKey = (pk: LSTR.Pubkey, id: LSTR.RumorId) => `${pk}/${id}`;
export const storedReactionKey = (
  pk: string | null,
  w: string | null,
): string | null =>
  LSTR.isPubkey(pk) && LSTR.isRumorId(w) ? reactionKey(pk, w) : null;
const reactorOf = (e: Deferrable, ctx: ReactionInboxContext) =>
  e._tag === "ReactionAdded" ? e.from : ctx.myPubkey;
const applyOrDefer = (
  ev: Deferrable,
  ctx: ReactionInboxContext,
): Promise<WriteOutcome> | "deferred" => {
  const pk = reactorOf(ev, ctx);
  if (ev._tag === "ReactionAdded" && ctx.isBlockedPubkey(ev.from))
    return FOR_NOW;
  if (ctx.identitySinceSec !== null && ev.sentAt < ctx.identitySinceSec)
    return NO_WRITE;
  if (ctx.visibleSinceSec !== null && ev.sentAt < ctx.visibleSinceSec)
    return FOR_NOW;
  if (ctx.state.retractedReactions.get(ev.reactionId) === pk) return NO_WRITE;
  const byW = ctx.reactions.find((r) => tr(r.wrapId) === ev.reactionId);
  if (byW)
    return (byW.status ?? "sent") === "pending"
      ? ctx.updateLocalNostrReaction(byW.id, { status: "sent" })
      : NO_WRITE;
  if (ctx.knownReactionKeys.has(reactionKey(pk, ev.reactionId)))
    return NO_WRITE;
  const cid = ev._tag === "OwnReactionConfirmed" ? ev.clientId : null;
  const byC =
    cid !== null
      ? ctx.reactions.find((r) => tr(r.clientId) === cid)
      : undefined;
  if (byC)
    return ctx.updateLocalNostrReaction(byC.id, {
      emoji: ev.emoji,
      messageId: ev.target,
      reactorPubkey: pk,
      status: "sent",
      wrapId: ev.reactionId,
    });
  if (
    ctx.reactions.some(
      (r) =>
        tr(r.messageId) === ev.target &&
        tr(r.reactorPubkey) === pk &&
        tr(r.emoji) === ev.emoji,
    )
  )
    return NO_WRITE;
  const tgt = ctx.messages.find((m) => tr(m.rumorId) === ev.target);
  if (!tgt || isUnknownContactId(tgt.contactId)) {
    const def = ctx.state.deferredReactions;
    def.set(ev.reactionId, ev);
    if (def.size > 1000) def.delete(def.keys().next().value!);
    return "deferred";
  }
  return ctx.appendLocalNostrReaction({
    createdAtSec: ev.sentAt,
    emoji: ev.emoji,
    messageId: ev.target,
    reactorPubkey: pk,
    status: "sent",
    wrapId: ev.reactionId,
    ...(cid !== null ? { clientId: cid } : {}),
  }).written;
};
export const processReactionInboxEvent = (
  ev: ReactionInboxEvent,
  ctx: ReactionInboxContext,
): Promise<WriteOutcome> => {
  if (ev._tag === "ReactionAdded" || ev._tag === "OwnReactionConfirmed") {
    const res = applyOrDefer(ev, ctx);
    return res === "deferred" ? FOR_NOW : res;
  }
  const pk = ev._tag === "ReactionRetracted" ? ev.from : ctx.myPubkey;
  const owned: string[] = [];
  const tombs: Promise<WriteOutcome>[] = [];
  const ok = pk === ctx.myPubkey || !ctx.isBlockedPubkey(pk);
  for (const id of ev.reactionIds) {
    ctx.state.retractedReactions.set(id, pk);
    const def = ctx.state.deferredReactions.get(id);
    if (def && reactorOf(def, ctx) === pk)
      ctx.state.deferredReactions.delete(id);
    const rows = ctx.reactions.filter((r) => tr(r.wrapId) === id);
    if (rows.some((r) => tr(r.reactorPubkey) === pk)) owned.push(id);
    else if (
      ok &&
      !rows.length &&
      !ctx.knownReactionKeys.has(reactionKey(pk, id))
    )
      tombs.push(ctx.storeRetractedReaction(id, pk));
  }
  return allWrites([
    ...tombs,
    owned.length ? ctx.softDeleteLocalNostrReactionsByWrapIds(owned) : NO_WRITE,
    ok ? NO_WRITE : FOR_NOW,
  ]);
};
export const retryDeferredReactions = (
  ctx: ReactionInboxContext,
): Promise<WriteOutcome> => {
  const pending = [...ctx.state.deferredReactions.values()];
  ctx.state.deferredReactions.clear();
  return allWrites(
    pending.map((ev) => {
      const r = applyOrDefer(ev, ctx);
      return r === "deferred"
        ? NO_WRITE
        : r.then((o) => (o.ok ? { ok: true } : o));
    }),
  );
};
