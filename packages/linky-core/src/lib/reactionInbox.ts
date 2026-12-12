import {
  isPubkey,
  isRumorId,
  type OwnReactionConfirmed,
  type OwnRetractionConfirmed,
  type Pubkey,
  type ReactionAdded,
  type ReactionRetracted,
  type RumorId,
} from "@linky-fit/linkstr";
import type {
  AppendLocalNostrReaction,
  LocalNostrMessage,
  LocalNostrReaction,
  UpdateLocalNostrReaction,
} from "../types/appTypes";
import { trimString } from "../utils/validation";
import { isUnknownContactId } from "./contactIdentity";
import { allWrites, FOR_NOW, NO_WRITE, type WriteOutcome } from "./storeWrite";

export type ReactionInboxEvent =
  | ReactionAdded
  | OwnReactionConfirmed
  | ReactionRetracted
  | OwnRetractionConfirmed;

type DeferrableReaction = ReactionAdded | OwnReactionConfirmed;

interface ReactionInboxSessionState {
  deferredReactions: Map<RumorId, DeferrableReaction>;
  retractedReactions: Map<RumorId, Pubkey>;
}

export const createReactionInboxSessionState =
  (): ReactionInboxSessionState => ({
    deferredReactions: new Map(),
    retractedReactions: new Map(),
  });

export const reactionKey = (reactorPubkey: Pubkey, reactionId: RumorId) =>
  `${reactorPubkey}/${reactionId}`;

export const storedReactionKey = (
  reactorPubkey: string | null,
  wrapId: string | null,
): string | null =>
  isPubkey(reactorPubkey) && isRumorId(wrapId)
    ? reactionKey(reactorPubkey, wrapId)
    : null;

export interface ReactionInboxContext {
  appendLocalNostrReaction: AppendLocalNostrReaction;
  identitySinceSec: number | null;
  isBlockedPubkey: (pubkey: string) => boolean;
  knownReactionKeys: ReadonlySet<string>;
  messages: readonly LocalNostrMessage[];
  myPubkey: Pubkey;
  reactions: readonly LocalNostrReaction[];
  softDeleteLocalNostrReactionsByWrapIds: (
    wrapIds: readonly string[],
  ) => Promise<WriteOutcome>;
  state: ReactionInboxSessionState;
  storeRetractedReaction: (
    reactionId: RumorId,
    retractor: Pubkey,
  ) => Promise<WriteOutcome>;
  updateLocalNostrReaction: UpdateLocalNostrReaction;
  visibleSinceSec: number | null;
}

const reactorOf = (e: DeferrableReaction, ctx: ReactionInboxContext): Pubkey =>
  e._tag === "ReactionAdded" ? e.from : ctx.myPubkey;

const applyOrDefer = (
  event: DeferrableReaction,
  ctx: ReactionInboxContext,
): Promise<WriteOutcome> | "deferred" => {
  const reactor = reactorOf(event, ctx);
  if (event._tag === "ReactionAdded" && ctx.isBlockedPubkey(event.from))
    return FOR_NOW;
  if (ctx.identitySinceSec !== null && event.sentAt < ctx.identitySinceSec)
    return NO_WRITE;
  if (ctx.visibleSinceSec !== null && event.sentAt < ctx.visibleSinceSec)
    return FOR_NOW;
  if (ctx.state.retractedReactions.get(event.reactionId) === reactor)
    return NO_WRITE;

  const byWrap = ctx.reactions.find(
    (r) => trimString(r.wrapId) === event.reactionId,
  );
  if (byWrap)
    return (byWrap.status ?? "sent") === "pending"
      ? ctx.updateLocalNostrReaction(byWrap.id, { status: "sent" })
      : NO_WRITE;
  if (ctx.knownReactionKeys.has(reactionKey(reactor, event.reactionId)))
    return NO_WRITE;

  const clientId =
    event._tag === "OwnReactionConfirmed" ? event.clientId : null;
  const byClient =
    clientId !== null
      ? ctx.reactions.find((r) => trimString(r.clientId) === clientId)
      : undefined;
  if (byClient)
    return ctx.updateLocalNostrReaction(byClient.id, {
      emoji: event.emoji,
      messageId: event.target,
      reactorPubkey: reactor,
      status: "sent",
      wrapId: event.reactionId,
    });

  if (
    ctx.reactions.some(
      (r) =>
        trimString(r.messageId) === event.target &&
        trimString(r.reactorPubkey) === reactor &&
        trimString(r.emoji) === event.emoji,
    )
  )
    return NO_WRITE;

  const target = ctx.messages.find(
    (m) => trimString(m.rumorId) === event.target,
  );
  if (!target || isUnknownContactId(target.contactId)) {
    ctx.state.deferredReactions.set(event.reactionId, event);
    if (ctx.state.deferredReactions.size > 1000) {
      const oldest = ctx.state.deferredReactions.keys().next().value;
      if (oldest !== undefined) ctx.state.deferredReactions.delete(oldest);
    }
    return "deferred";
  }

  return ctx.appendLocalNostrReaction({
    createdAtSec: event.sentAt,
    emoji: event.emoji,
    messageId: event.target,
    reactorPubkey: reactor,
    status: "sent",
    wrapId: event.reactionId,
    ...(clientId !== null ? { clientId } : {}),
  }).written;
};

export const processReactionInboxEvent = (
  event: ReactionInboxEvent,
  ctx: ReactionInboxContext,
): Promise<WriteOutcome> => {
  if (event._tag === "ReactionAdded" || event._tag === "OwnReactionConfirmed") {
    const res = applyOrDefer(event, ctx);
    return res === "deferred" ? FOR_NOW : res;
  }
  const retractor =
    event._tag === "ReactionRetracted" ? event.from : ctx.myPubkey;
  const ownedIds: string[] = [];
  const tombstones: Array<Promise<WriteOutcome>> = [];
  const storable =
    retractor === ctx.myPubkey || !ctx.isBlockedPubkey(retractor);
  for (const id of event.reactionIds) {
    ctx.state.retractedReactions.set(id, retractor);
    const deferred = ctx.state.deferredReactions.get(id);
    if (deferred && reactorOf(deferred, ctx) === retractor)
      ctx.state.deferredReactions.delete(id);
    const stored = ctx.reactions.filter((r) => trimString(r.wrapId) === id);
    if (stored.some((r) => trimString(r.reactorPubkey) === retractor)) {
      ownedIds.push(id);
    } else if (
      storable &&
      !stored.length &&
      !ctx.knownReactionKeys.has(reactionKey(retractor, id))
    ) {
      tombstones.push(ctx.storeRetractedReaction(id, retractor));
    }
  }
  return allWrites([
    ...tombstones,
    ownedIds.length
      ? ctx.softDeleteLocalNostrReactionsByWrapIds(ownedIds)
      : NO_WRITE,
    storable ? NO_WRITE : FOR_NOW,
  ]);
};

export const retryDeferredReactions = (
  ctx: ReactionInboxContext,
): Promise<WriteOutcome> => {
  const pending = [...ctx.state.deferredReactions.values()];
  ctx.state.deferredReactions.clear();
  return allWrites(
    pending.map((event) => {
      const res = applyOrDefer(event, ctx);
      return res === "deferred"
        ? NO_WRITE
        : res.then((o) => (o.ok ? { ok: true } : o));
    }),
  );
};
