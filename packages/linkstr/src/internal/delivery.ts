import {
  Duration,
  Effect,
  Option,
  Queue,
  Result,
  Schema as S,
  Stream,
  type Cause,
  type Scope,
} from "effect";
import {
  finalizeEvent,
  generateSecretKey,
  getEventHash,
  type Event as NostrToolsEvent,
  type Filter,
} from "nostr-tools";
import { decrypt, encrypt } from "nostr-tools/nip44";
import * as D from "../domain";
import * as Diag from "../diagnostics";
import * as Svc from "../services";
import * as I from "./plainEvent";
import { nip44ConversationKey, verifyNostrEvent } from "./secp256k1";

export interface DeliveryContext {
  readonly identity: Svc.LinkstrIdentityService;
  readonly transport: Svc.NostrTransportService;
  readonly relayPolicy: Svc.RelayPolicyService;
  readonly inspector: Diag.InspectorService;
}
export const makeDeliveryContext: Effect.Effect<
  DeliveryContext,
  never,
  Svc.LinkstrIdentity | Svc.NostrTransport | Svc.RelayPolicy
> = Effect.all({
  identity: Svc.LinkstrIdentity,
  transport: Svc.NostrTransport,
  relayPolicy: Svc.RelayPolicy,
  inspector: Diag.Inspector.orNoop,
});
export interface InspectedPlainResult<A> {
  readonly result: A;
  readonly eventIds: ReadonlyArray<D.EventId | D.WrapId>;
}
const emitSync = (ins: Diag.InspectorService, fn: () => Diag.InspectorEvent) =>
  Effect.sync(() => ins.emit(fn));
const tapInspectFailure =
  (ins: Diag.InspectorService, name: string, params: unknown) =>
  <A, E>(op: Effect.Effect<A, E>) =>
    Effect.tapError(op, (error) =>
      emitSync(
        ins,
        () =>
          new Diag.OperationFailed(
            {
              name,
              params: I.redactInspectorSecrets(params),
              error: I.redactInspectorSecrets(error),
            },
            { disableChecks: true },
          ),
      ),
    );
export const inspectPlainOperation =
  (ins: Diag.InspectorService, name: string, params: unknown) =>
  <A, E>(op: Effect.Effect<InspectedPlainResult<A>, E>): Effect.Effect<A, E> =>
    op.pipe(
      Effect.tap(({ eventIds, result }) =>
        emitSync(
          ins,
          () =>
            new Diag.PlainOperationSucceeded(
              {
                name,
                params: I.redactInspectorSecrets(params),
                eventIds,
                result: I.redactInspectorSecrets(result),
              },
              { disableChecks: true },
            ),
        ),
      ),
      Effect.map(({ result }) => result),
      tapInspectFailure(ins, name, params),
    );
export const replacementDate = (replaces?: D.UnixSeconds) =>
  Effect.map(I.nowSeconds, (now) =>
    replaces !== undefined && now <= replaces
      ? D.UnixSeconds.make(replaces + 1)
      : now,
  );
export const publishPlainEvent = (
  ctx: Pick<DeliveryContext, "identity" | "relayPolicy" | "transport">,
  template: I.PlainEventTemplate,
  sentAt: D.UnixSeconds,
): Effect.Effect<D.PlainEventReceipt, D.NoRelayAcceptedEvent> =>
  Effect.gen(function* () {
    const e = I.signPlainEvent(template, sentAt, ctx.identity.secretKey);
    const results = yield* ctx.transport.publish(
      ctx.relayPolicy.writeRelays,
      e,
    );
    const fields = { eventId: e.id, kind: e.kind, sentAt, results };
    const receipt = new D.PlainEventReceipt(fields);
    return receipt.accepted
      ? receipt
      : yield* new D.NoRelayAcceptedEvent(fields);
  });
export const deliverPlainEvent = (
  ctx: Pick<DeliveryContext, "identity" | "relayPolicy" | "transport">,
  template: I.PlainEventTemplate,
  replaces?: D.UnixSeconds,
) =>
  Effect.flatMap(replacementDate(replaces), (t) =>
    publishPlainEvent(ctx, template, t),
  );
export const deliverAndInspectPlain = (
  ctx: DeliveryContext,
  name: string,
  params: unknown,
  template: I.PlainEventTemplate,
  replaces?: D.UnixSeconds,
) =>
  deliverPlainEvent(ctx, template, replaces).pipe(
    Effect.map((r) => ({ result: r, eventIds: [r.eventId] })),
    inspectPlainOperation(ctx.inspector, name, params),
  );
export const fetchRawEvents = (
  transport: Svc.NostrTransportService,
  relays: ReadonlyArray<D.RelayUrl>,
  filter: Filter,
  o?: { readonly perRelayTimeout?: Duration.Input },
): Effect.Effect<
  {
    readonly events: Array<NostrToolsEvent>;
    readonly failures: Array<D.RelayRejection>;
  },
  D.AllRelaysUnreachable
> =>
  Effect.gen(function* () {
    const outcomes = yield* Effect.forEach(
      relays,
      (relay) => {
        const req = transport.fetch(relay, filter);
        const fail = () =>
          Effect.fail(
            new D.RelayUnreachable({ relay, detail: "fetch timed out" }),
          );
        return Effect.result(
          o?.perRelayTimeout === undefined
            ? req
            : Effect.timeoutOrElse(req, {
                duration: o.perRelayTimeout,
                orElse: fail,
              }),
        );
      },
      { concurrency: "unbounded" },
    );
    const failures = outcomes
      .filter(Result.isFailure)
      .map(
        ({ failure: { relay, detail } }) =>
          new D.RelayRejection({ relay, detail }),
      );
    const ok = outcomes.filter(Result.isSuccess);
    return ok.length === 0
      ? yield* new D.AllRelaysUnreachable({ failures })
      : { events: ok.flatMap(({ success }) => success), failures };
  });
export const toPlainEvents = (
  raws: ReadonlyArray<NostrToolsEvent>,
): Array<I.SignedPlainEvent> =>
  raws
    .flatMap((raw) =>
      Option.toArray(Result.getSuccess(I.decodeVerifiedPlainEvent(raw))),
    )
    .sort((a, b) => b.created_at - a.created_at);
export const fetchPlainEvents = (
  transport: Svc.NostrTransportService,
  relays: ReadonlyArray<D.RelayUrl>,
  filter: Filter,
  o?: { readonly perRelayTimeout?: Duration.Input },
) =>
  Effect.map(fetchRawEvents(transport, relays, filter, o), ({ events }) =>
    toPlainEvents(events),
  );
export const openWatchQueue = (
  transport: Svc.NostrTransportService,
  relays: ReadonlyArray<D.RelayUrl>,
  requests: ReadonlyArray<ReadonlyArray<Filter>>,
  resubscribeDelay: Duration.Duration = Duration.seconds(5),
): Effect.Effect<Queue.Queue<unknown, Cause.Done>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const raw = yield* I.acquireStreamQueue(
      Queue.unbounded<unknown, Cause.Done>(),
    );
    yield* Effect.forEach(relays, (relay) =>
      Effect.forEach(requests, (filters) =>
        Effect.forkScoped(
          I.resubscribeForever(
            transport.subscribe(
              relay,
              filters,
              (e) => void Queue.offerUnsafe(raw, e),
            ),
            resubscribeDelay,
          ),
        ),
      ),
    );
    return raw;
  });
type BaseDropReason =
  | "malformed-event"
  | "invalid-signature"
  | "unwatched-author"
  | "stale";
export const watchPlainAuthors = <Fact, DropReason extends string>(p: {
  readonly transport: Svc.NostrTransportService;
  readonly relayPolicy: Svc.RelayPolicyService;
  readonly inspector: Diag.InspectorService;
  readonly pubkeys: ReadonlyArray<D.Pubkey>;
  readonly filters: (authors: ReadonlyArray<D.Pubkey>) => Array<Filter>;
  readonly resubscribeDelay?: Duration.Duration | undefined;
  readonly slotKey: (event: I.SignedPlainEvent) => string;
  readonly knownUpdatedAt?: (event: I.SignedPlainEvent) => number | undefined;
  readonly preCheck?: (event: I.SignedPlainEvent) => DropReason | null;
  readonly decode: (
    event: I.SignedPlainEvent,
  ) => Effect.Effect<Result.Result<Fact, DropReason>>;
  readonly makeDrop: (
    eventId: D.EventId | null,
    reason: DropReason | BaseDropReason,
  ) => unknown;
  readonly redactFact?: boolean;
}): Effect.Effect<Stream.Stream<Fact>, D.NoReadRelaysConfigured, Scope.Scope> =>
  Effect.gen(function* () {
    const relays = p.relayPolicy.readRelays;
    if (relays.length === 0) return yield* new D.NoReadRelaysConfigured();
    if (p.pubkeys.length === 0) return Stream.empty;
    const watched = new Set<D.Pubkey>(p.pubkeys);
    const rawEvents = yield* openWatchQueue(
      p.transport,
      relays,
      I.subscriptionRequests(p.filters([...watched])),
      p.resubscribeDelay,
    );
    const newestSeen = new Map<string, number>();
    const yieldWhenBusy = I.makeTimeSlicedYield();
    const drop = (
      e: I.SignedPlainEvent | null,
      reason: DropReason | BaseDropReason,
    ): Option.Option<Fact> => {
      const eventId = e?.id ?? null;
      p.inspector.emit(
        () =>
          new Diag.ProfileWatchRouted(
            {
              eventId,
              kind: e?.kind ?? null,
              event: p.makeDrop(eventId, reason),
            },
            { disableChecks: true },
          ),
      );
      return Option.none();
    };
    return Stream.fromQueue(rawEvents).pipe(
      Stream.mapEffect((raw) =>
        Effect.gen(function* () {
          const d = I.decodeUnverifiedPlainEvent(raw);
          if (Result.isFailure(d)) return drop(null, d.failure);
          const e = d.success;
          if (!watched.has(e.pubkey)) return drop(e, "unwatched-author");
          const pre = p.preCheck?.(e) ?? null;
          if (pre !== null) return drop(e, pre);
          const key = p.slotKey(e);
          const best = Math.max(
            newestSeen.get(key) ?? -1,
            p.knownUpdatedAt?.(e) ?? -1,
          );
          if (e.created_at <= best) return drop(e, "stale");
          const valid = verifyNostrEvent(e);
          yield* yieldWhenBusy;
          if (!valid) return drop(null, "invalid-signature");
          const routed = yield* p.decode(e);
          if (Result.isFailure(routed)) return drop(e, routed.failure);
          const fact = routed.success;
          newestSeen.set(key, e.created_at);
          p.inspector.emit(
            () =>
              new Diag.ProfileWatchRouted(
                {
                  eventId: e.id,
                  kind: e.kind,
                  event: p.redactFact ? I.redactInspectorSecrets(fact) : fact,
                },
                { disableChecks: true },
              ),
          );
          return Option.some(fact);
        }),
      ),
      Stream.filter(Option.isSome),
      Stream.map(({ value }) => value),
    );
  });

// --- NIP-59 gift wraps ---
export type UnwrapFailure =
  | "invalid-wrap"
  | "invalid-rumor-timestamp"
  | "unwrap-failed"
  | "invalid-seal"
  | "sender-forged"
  | "malformed-rumor"
  | "forged-rumor-id";
export const LINKY_PUSH_MARKER_TAG = "linky";
export const LINKY_PUSH_MARKER_VALUE = "push";
const decodeWrap = S.decodeUnknownSync(I.SignedWrapEvent);
const decodeSealResult = S.decodeUnknownResult(I.SignedSealEvent);
const decodeRumorResult = S.decodeUnknownResult(I.Rumor);
const randTs = () =>
  Math.round(Math.round(Date.now() / 1000) - Math.random() * 172_800);
const signEncrypted = (
  kind: number,
  payload: unknown,
  sk: Uint8Array,
  recipient: D.Pubkey,
  tags: Array<Array<string>>,
) =>
  finalizeEvent(
    {
      kind,
      content: encrypt(
        JSON.stringify(payload),
        nip44ConversationKey(sk, recipient),
      ),
      created_at: randTs(),
      tags,
    },
    sk,
  );
export const wrapRumorFor = (
  rumor: I.Rumor,
  senderSk: D.NostrSecretKey,
  recipient: D.Pubkey,
  o?: { readonly pushMarker?: boolean },
): I.SignedWrapEvent =>
  decodeWrap(
    signEncrypted(
      1059,
      signEncrypted(13, rumor, senderSk, recipient, []),
      generateSecretKey(),
      recipient,
      o?.pushMarker === true
        ? [
            ["p", recipient],
            [LINKY_PUSH_MARKER_TAG, LINKY_PUSH_MARKER_VALUE],
          ]
        : [["p", recipient]],
    ),
  );
export type SealKey = (sender: D.Pubkey) => Uint8Array;
export const makeSealKeys = (recipientSk: D.NostrSecretKey): SealKey => {
  const keys = new Map<D.Pubkey, Uint8Array>();
  return (sender) => {
    const known = keys.get(sender);
    if (known !== undefined) return known;
    const key = nip44ConversationKey(recipientSk, sender);
    if (keys.size >= 1_000) keys.clear();
    keys.set(sender, key);
    return key;
  };
};
const decryptJson = (
  payload: string,
  ck: () => Uint8Array,
): Result.Result<unknown, UnwrapFailure> => {
  try {
    return Result.succeed(JSON.parse(decrypt(payload, ck())));
  } catch {
    return Result.fail("unwrap-failed");
  }
};
export const unwrapToRumor = (
  wrap: I.SignedWrapEvent,
  recipientSk: D.NostrSecretKey,
  sealKey: SealKey = (s) => nip44ConversationKey(recipientSk, s),
): Result.Result<I.Rumor, UnwrapFailure> => {
  if (!verifyNostrEvent(wrap)) return Result.fail("invalid-wrap");
  const sealJson = decryptJson(wrap.content, () =>
    nip44ConversationKey(recipientSk, wrap.pubkey),
  );
  if (Result.isFailure(sealJson)) return Result.fail(sealJson.failure);
  const sealRes = decodeSealResult(sealJson.success);
  if (Result.isFailure(sealRes) || !verifyNostrEvent(sealRes.success))
    return Result.fail("invalid-seal");
  const seal = sealRes.success;
  const rumorJson = decryptJson(seal.content, () => sealKey(seal.pubkey));
  if (Result.isFailure(rumorJson)) return Result.fail(rumorJson.failure);
  const rumorRes = decodeRumorResult(rumorJson.success);
  if (Result.isFailure(rumorRes)) return Result.fail("malformed-rumor");
  const rumor = rumorRes.success;
  if (rumor.created_at > Effect.runSync(I.nowSeconds) + 300)
    return Result.fail("invalid-rumor-timestamp");
  if (rumor.pubkey !== seal.pubkey || rumor.pubkey === wrap.pubkey)
    return Result.fail("sender-forged");
  return rumor.id === getEventHash(rumor)
    ? Result.succeed(rumor)
    : Result.fail("forged-rumor-id");
};

// --- Wrap delivery & send skeletons ---
export type WrapDeliveryOrder = "parallel" | "recipientFirst" | "selfFirst";
export interface DeliveredCopies {
  readonly selfCopy: D.WrapDelivery;
  readonly recipientCopy: D.WrapDelivery;
}
export interface RecipientSendOutcome {
  readonly rumorId: D.RumorId;
  readonly clientId: D.ClientId;
  readonly sentAt: D.UnixSeconds;
  readonly recipientCopy: D.WrapDelivery;
}
export interface PeerSendOutcome extends RecipientSendOutcome {
  readonly selfCopy: D.WrapDelivery;
}
const toWrapDelivery = (
  wrapId: D.WrapDelivery["wrapId"],
  results: ReadonlyArray<D.RelayPublishResult>,
) =>
  new D.WrapDelivery({
    wrapId,
    acceptedBy: results.filter((r) => r.accepted).map((r) => r.relay),
    rejectedBy: results
      .filter((r) => !r.accepted)
      .map((r) => new D.RelayRejection({ relay: r.relay, detail: r.detail })),
  });
export const deliverRumorToPeer = (
  {
    identity,
    relayPolicy,
    transport,
  }: Pick<DeliveryContext, "identity" | "relayPolicy" | "transport">,
  p: {
    readonly rumor: I.Rumor;
    readonly peer: D.Pubkey;
    readonly clientId: D.ClientId;
    readonly sentAt: D.UnixSeconds;
    readonly pushMarkRecipientCopy?: boolean;
    readonly order?: WrapDeliveryOrder;
    readonly recipientRelays?: ReadonlyArray<D.RelayUrl> | undefined;
  },
): Effect.Effect<DeliveredCopies, D.RecipientNotReached | D.NoRelayReachable> =>
  Effect.gen(function* () {
    const relays = relayPolicy.writeRelays;
    const peerRelays = [...new Set([...relays, ...(p.recipientRelays ?? [])])];
    const selfWrap = wrapRumorFor(p.rumor, identity.secretKey, identity.pubkey);
    const peerWrap = wrapRumorFor(
      p.rumor,
      identity.secretKey,
      p.peer,
      p.pushMarkRecipientCopy === true ? { pushMarker: true } : undefined,
    );
    const pub = (w: I.SignedWrapEvent) =>
      Effect.map(
        transport.publish(w === peerWrap ? peerRelays : relays, w),
        (r) => toWrapDelivery(w.id, r),
      );
    const empty = (w: I.SignedWrapEvent) =>
      new D.WrapDelivery({ wrapId: w.id, acceptedBy: [], rejectedBy: [] });
    const check = (c: DeliveredCopies) => {
      if (c.recipientCopy.accepted) return Effect.succeed(c);
      const f = {
        rumorId: D.RumorId.make(p.rumor.id),
        clientId: p.clientId,
        sentAt: p.sentAt,
        ...c,
      };
      return Effect.fail(
        c.selfCopy.accepted
          ? new D.RecipientNotReached(f)
          : new D.NoRelayReachable(f),
      );
    };
    if (p.order === "recipientFirst") {
      const recipientCopy = yield* pub(peerWrap);
      return recipientCopy.accepted
        ? { selfCopy: yield* pub(selfWrap), recipientCopy }
        : yield* check({ selfCopy: empty(selfWrap), recipientCopy });
    }
    if (p.order === "selfFirst") {
      const selfCopy = yield* pub(selfWrap);
      return yield* check({
        selfCopy,
        recipientCopy: selfCopy.accepted
          ? yield* pub(peerWrap)
          : empty(peerWrap),
      });
    }
    const [selfCopy, recipientCopy] = yield* Effect.all(
      [pub(selfWrap), pub(peerWrap)],
      { concurrency: "unbounded" },
    );
    return yield* check({ selfCopy, recipientCopy });
  });
const inspectWrap =
  <A>(
    ins: Diag.InspectorService,
    name: string,
    params: unknown,
    summarize: (
      receipt: A,
    ) => PeerSendOutcome | (RecipientSendOutcome & { readonly selfCopy: null }),
  ) =>
  <T extends A, E>(op: Effect.Effect<T, E>): Effect.Effect<T, E> =>
    op.pipe(
      Effect.tap((r) =>
        emitSync(
          ins,
          () =>
            new Diag.OperationSucceeded(
              {
                name,
                params: I.redactInspectorSecrets(params),
                ...summarize(r),
              },
              { disableChecks: true },
            ),
        ),
      ),
      tapInspectFailure(ins, name, params),
    );
type BaseDraft = {
  readonly to: D.Pubkey;
  readonly clientId?: D.ClientId | undefined;
  readonly sentAt?: D.UnixSeconds | undefined;
};
type EncodeRumor<Draft> = (
  d: Draft,
  a: D.Pubkey,
  at: D.UnixSeconds,
  cid: D.ClientId,
) => I.Rumor;
const buildDraftRumor = <Draft extends BaseDraft>(
  author: D.Pubkey,
  draft: Draft,
  encode: EncodeRumor<Draft>,
) =>
  Effect.gen(function* () {
    const clientId = draft.clientId ?? (yield* I.freshClientId);
    const sentAt = draft.sentAt ?? (yield* I.nowSeconds);
    const rumor = encode(draft, author, sentAt, clientId);
    return { clientId, sentAt, rumor, rumorId: D.RumorId.make(rumor.id) };
  });
export const sendToPeer = <
  Draft extends BaseDraft & {
    readonly recipientRelays?: ReadonlyArray<D.RelayUrl> | undefined;
  },
  Receipt,
>(
  ctx: DeliveryContext,
  name: string,
  draft: Draft,
  spec: {
    readonly encode: EncodeRumor<Draft>;
    readonly receipt: (outcome: PeerSendOutcome, rumor: I.Rumor) => Receipt;
    readonly pushMarkRecipientCopy?: boolean;
    readonly order?: WrapDeliveryOrder;
  },
): Effect.Effect<Receipt, D.RecipientNotReached | D.NoRelayReachable> =>
  Effect.gen(function* () {
    const { clientId, sentAt, rumor, rumorId } = yield* buildDraftRumor(
      ctx.identity.pubkey,
      draft,
      spec.encode,
    );
    const copies = yield* deliverRumorToPeer(ctx, {
      rumor,
      peer: draft.to,
      clientId,
      sentAt,
      pushMarkRecipientCopy: spec.pushMarkRecipientCopy ?? false,
      order: spec.order ?? "parallel",
      recipientRelays: draft.recipientRelays,
    });
    return { outcome: { rumorId, clientId, sentAt, ...copies }, rumor };
  }).pipe(
    inspectWrap(
      ctx.inspector,
      name,
      draft,
      (s: { readonly outcome: PeerSendOutcome }) => s.outcome,
    ),
    Effect.map(({ outcome, rumor }) => spec.receipt(outcome, rumor)),
  );
export const sendToRecipient = <Draft extends BaseDraft, Receipt>(
  ctx: DeliveryContext,
  name: string,
  draft: Draft,
  spec: {
    readonly params?: unknown;
    readonly encode: EncodeRumor<Draft>;
    readonly pushMark?: boolean;
    readonly receipt: (outcome: RecipientSendOutcome) => Receipt;
  },
): Effect.Effect<Receipt, D.WrapNotDelivered> =>
  Effect.gen(function* () {
    const { clientId, sentAt, rumor, rumorId } = yield* buildDraftRumor(
      ctx.identity.pubkey,
      draft,
      spec.encode,
    );
    const wrap = wrapRumorFor(
      rumor,
      ctx.identity.secretKey,
      draft.to,
      spec.pushMark === true ? { pushMarker: true } : undefined,
    );
    const recipientCopy = toWrapDelivery(
      wrap.id,
      yield* ctx.transport.publish(ctx.relayPolicy.writeRelays, wrap),
    );
    const outcome: RecipientSendOutcome = {
      rumorId,
      clientId,
      sentAt,
      recipientCopy,
    };
    return recipientCopy.accepted
      ? outcome
      : yield* new D.WrapNotDelivered(outcome);
  }).pipe(
    inspectWrap(
      ctx.inspector,
      name,
      spec.params ?? draft,
      (o: RecipientSendOutcome) => ({ ...o, selfCopy: null }),
    ),
    Effect.map(spec.receipt),
  );
