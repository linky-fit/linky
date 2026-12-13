import {
  Duration as Dur,
  Effect as E,
  Option as O,
  Queue as Q,
  Result as R,
  Schema as S,
  Stream,
  type Cause,
  type Scope,
} from "effect";
import {
  finalizeEvent,
  generateSecretKey,
  getEventHash,
  type Event as NTEv,
  type Filter,
} from "nostr-tools";
import { decrypt, encrypt } from "nostr-tools/nip44";
import * as Diag from "../diagnostics";
import * as D from "../domain";
import * as Svc from "../services";
import * as I from "./plainEvent";
import { nip44ConversationKey, verifyNostrEvent } from "./secp256k1";

type RUrl = D.RelayUrl;
type Tr = Svc.NostrTransportService;
type Ins = Diag.InspectorService;
type PlainEv = I.SignedPlainEvent;
type Tpl = I.PlainEventTemplate;
type PubCtx = Pick<DeliveryContext, "identity" | "relayPolicy" | "transport">;
const dc = { disableChecks: true } as const;
const red = I.redactInspectorSecrets;
export interface DeliveryContext {
  readonly identity: Svc.LinkstrIdentityService;
  readonly transport: Tr;
  readonly relayPolicy: Svc.RelayPolicyService;
  readonly inspector: Ins;
}
export const makeDeliveryContext: E.Effect<
  DeliveryContext,
  never,
  Svc.LinkstrIdentity | Svc.NostrTransport | Svc.RelayPolicy
> = E.all({
  identity: Svc.LinkstrIdentity,
  transport: Svc.NostrTransport,
  relayPolicy: Svc.RelayPolicy,
  inspector: Diag.Inspector.orNoop,
});
export interface InspectedPlainResult<A> {
  readonly result: A;
  readonly eventIds: ReadonlyArray<D.EventId | D.WrapId>;
}
const emit = (ins: Ins, fn: () => Diag.InspectorEvent) =>
  E.sync(() => ins.emit(fn));
const inspectOp =
  <A>(
    ins: Ins,
    name: string,
    params: unknown,
    onOk: (a: A) => Diag.InspectorEvent,
  ) =>
  <T extends A, Err>(op: E.Effect<T, Err>): E.Effect<T, Err> =>
    op.pipe(
      E.tap((a) => emit(ins, () => onOk(a))),
      E.tapError((e) =>
        emit(
          ins,
          () =>
            new Diag.OperationFailed(
              { name, params: red(params), error: red(e) },
              dc,
            ),
        ),
      ),
    );
export const inspectPlainOperation =
  (ins: Ins, name: string, params: unknown) =>
  <A, Err>(op: E.Effect<InspectedPlainResult<A>, Err>): E.Effect<A, Err> =>
    op.pipe(
      inspectOp<InspectedPlainResult<A>>(
        ins,
        name,
        params,
        ({ eventIds, result }) =>
          new Diag.PlainOperationSucceeded(
            { name, params: red(params), eventIds, result: red(result) },
            dc,
          ),
      ),
      E.map(({ result }) => result),
    );
export const replacementDate = (replaces?: D.UnixSeconds) =>
  E.map(I.nowSeconds, (now) =>
    replaces !== undefined && now <= replaces
      ? D.UnixSeconds.make(replaces + 1)
      : now,
  );
export const publishPlainEvent = (
  ctx: PubCtx,
  tpl: Tpl,
  sentAt: D.UnixSeconds,
): E.Effect<D.PlainEventReceipt, D.NoRelayAcceptedEvent> =>
  E.gen(function* () {
    const e = I.signPlainEvent(tpl, sentAt, ctx.identity.secretKey);
    const results = yield* ctx.transport.publish(
      ctx.relayPolicy.writeRelays,
      e,
    );
    const f = { eventId: e.id, kind: e.kind, sentAt, results };
    const receipt = new D.PlainEventReceipt(f);
    return receipt.accepted ? receipt : yield* new D.NoRelayAcceptedEvent(f);
  });
export const deliverPlainEvent = (
  ctx: PubCtx,
  tpl: Tpl,
  replaces?: D.UnixSeconds,
) =>
  E.flatMap(replacementDate(replaces), (t) => publishPlainEvent(ctx, tpl, t));
export const deliverAndInspectPlain = (
  ctx: DeliveryContext,
  name: string,
  params: unknown,
  tpl: Tpl,
  replaces?: D.UnixSeconds,
) =>
  deliverPlainEvent(ctx, tpl, replaces).pipe(
    E.map((r) => ({ result: r, eventIds: [r.eventId] })),
    inspectPlainOperation(ctx.inspector, name, params),
  );
export const fetchRawEvents = (
  transport: Tr,
  relays: ReadonlyArray<RUrl>,
  filter: Filter,
  o?: { readonly perRelayTimeout?: Dur.Input },
): E.Effect<
  { readonly events: Array<NTEv>; readonly failures: Array<D.RelayRejection> },
  D.AllRelaysUnreachable
> =>
  E.gen(function* () {
    const to = o?.perRelayTimeout;
    const req = (relay: RUrl) => {
      const r = transport.fetch(relay, filter);
      const err = () =>
        E.fail(new D.RelayUnreachable({ relay, detail: "fetch timed out" }));
      return E.result(
        to === undefined
          ? r
          : E.timeoutOrElse(r, { duration: to, orElse: err }),
      );
    };
    const outs = yield* E.forEach(relays, req, { concurrency: "unbounded" });
    const failures = outs
      .filter(R.isFailure)
      .map(
        ({ failure: f }) =>
          new D.RelayRejection({ relay: f.relay, detail: f.detail }),
      );
    const ok = outs.filter(R.isSuccess);
    return ok.length === 0
      ? yield* new D.AllRelaysUnreachable({ failures })
      : { events: ok.flatMap(({ success }) => success), failures };
  });
export const toPlainEvents = (raws: ReadonlyArray<NTEv>): Array<PlainEv> =>
  raws
    .flatMap((raw) => O.toArray(R.getSuccess(I.decodeVerifiedPlainEvent(raw))))
    .sort((a, b) => b.created_at - a.created_at);
export const fetchPlainEvents = (
  transport: Tr,
  relays: ReadonlyArray<RUrl>,
  filter: Filter,
  o?: { readonly perRelayTimeout?: Dur.Input },
) =>
  E.map(fetchRawEvents(transport, relays, filter, o), ({ events }) =>
    toPlainEvents(events),
  );
export const openWatchQueue = (
  transport: Tr,
  relays: ReadonlyArray<RUrl>,
  requests: ReadonlyArray<ReadonlyArray<Filter>>,
  delay: Dur.Duration = Dur.seconds(5),
): E.Effect<Q.Queue<unknown, Cause.Done>, never, Scope.Scope> =>
  E.gen(function* () {
    const raw = yield* I.acquireStreamQueue(Q.unbounded<unknown, Cause.Done>());
    for (const relay of relays)
      for (const fs of requests)
        yield* E.forkScoped(
          I.resubscribeForever(
            transport.subscribe(relay, fs, (e) => Q.offerUnsafe(raw, e)),
            delay,
          ),
        );
    return raw;
  });
type BaseDrop =
  | "malformed-event"
  | "invalid-signature"
  | "unwatched-author"
  | "stale";
interface WatchSpec<Fact, Drop extends string> {
  readonly transport: Tr;
  readonly relayPolicy: Svc.RelayPolicyService;
  readonly inspector: Ins;
  readonly pubkeys: ReadonlyArray<D.Pubkey>;
  readonly filters: (authors: ReadonlyArray<D.Pubkey>) => Array<Filter>;
  readonly resubscribeDelay?: Dur.Duration | undefined;
  readonly slotKey: (event: PlainEv) => string;
  readonly knownUpdatedAt?: (event: PlainEv) => number | undefined;
  readonly preCheck?: (event: PlainEv) => Drop | null;
  readonly decode: (event: PlainEv) => E.Effect<R.Result<Fact, Drop>>;
  readonly makeDrop: (
    eventId: D.EventId | null,
    reason: Drop | BaseDrop,
  ) => unknown;
  readonly redactFact?: boolean;
}
export const watchPlainAuthors = <Fact, Drop extends string>(
  p: WatchSpec<Fact, Drop>,
): E.Effect<Stream.Stream<Fact>, D.NoReadRelaysConfigured, Scope.Scope> =>
  E.gen(function* () {
    const relays = p.relayPolicy.readRelays;
    if (relays.length === 0) return yield* new D.NoReadRelaysConfigured();
    if (p.pubkeys.length === 0) return Stream.empty;
    const watched = new Set(p.pubkeys);
    const reqs = I.subscriptionRequests(p.filters([...watched]));
    const raw = yield* openWatchQueue(
      p.transport,
      relays,
      reqs,
      p.resubscribeDelay,
    );
    const newest = new Map<string, number>();
    const yieldBusy = I.makeTimeSlicedYield();
    const routed = (
      eventId: D.EventId | null,
      kind: number | null,
      event: unknown,
    ) =>
      p.inspector.emit(
        () =>
          new Diag.ProfileWatchRouted(
            { eventId, kind, event },
            { disableChecks: true },
          ),
      );
    const drop = (
      e: PlainEv | null,
      reason: Drop | BaseDrop,
    ): O.Option<Fact> => (
      routed(e?.id ?? null, e?.kind ?? null, p.makeDrop(e?.id ?? null, reason)),
      O.none()
    );
    return I.compactMapEffect(Stream.fromQueue(raw), (ev) =>
      E.gen(function* () {
        const d = I.decodeUnverifiedPlainEvent(ev);
        if (R.isFailure(d)) return drop(null, d.failure);
        const e = d.success;
        if (!watched.has(e.pubkey)) return drop(e, "unwatched-author");
        const pre = p.preCheck?.(e) ?? null;
        if (pre !== null) return drop(e, pre);
        const key = p.slotKey(e);
        if (
          e.created_at <=
          Math.max(newest.get(key) ?? -1, p.knownUpdatedAt?.(e) ?? -1)
        )
          return drop(e, "stale");
        const valid = verifyNostrEvent(e);
        yield* yieldBusy;
        if (!valid) return drop(null, "invalid-signature");
        const res = yield* p.decode(e);
        if (R.isFailure(res)) return drop(e, res.failure);
        const fact = res.success;
        newest.set(key, e.created_at);
        routed(e.id, e.kind, p.redactFact ? red(fact) : fact);
        return O.some(fact);
      }),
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
const decodeSeal = S.decodeUnknownResult(I.SignedSealEvent);
const decodeRumor = S.decodeUnknownResult(I.Rumor);
const signEnc = (
  kind: number,
  payload: unknown,
  sk: Uint8Array,
  to: D.Pubkey,
  tags: Array<Array<string>>,
) => {
  const content = encrypt(
    JSON.stringify(payload),
    nip44ConversationKey(sk, to),
  );
  const created_at = Math.round(Date.now() / 1000 - Math.random() * 172_800);
  return finalizeEvent({ kind, content, created_at, tags }, sk);
};
export const wrapRumorFor = (
  rumor: I.Rumor,
  senderSk: D.NostrSecretKey,
  to: D.Pubkey,
  o?: { readonly pushMarker?: boolean },
): I.SignedWrapEvent => {
  const tags = o?.pushMarker
    ? [
        ["p", to],
        [LINKY_PUSH_MARKER_TAG, LINKY_PUSH_MARKER_VALUE],
      ]
    : [["p", to]];
  return decodeWrap(
    signEnc(
      1059,
      signEnc(13, rumor, senderSk, to, []),
      generateSecretKey(),
      to,
      tags,
    ),
  );
};
export type SealKey = (sender: D.Pubkey) => Uint8Array;
export const makeSealKeys = (recipientSk: D.NostrSecretKey): SealKey => {
  const keys = new Map<D.Pubkey, Uint8Array>();
  return (sender) => {
    let key = keys.get(sender);
    if (!key) {
      key = nip44ConversationKey(recipientSk, sender);
      if (keys.size >= 1_000) keys.clear();
      keys.set(sender, key);
    }
    return key;
  };
};
const decryptJson = (
  payload: string,
  ck: () => Uint8Array,
): R.Result<unknown, UnwrapFailure> => {
  try {
    return R.succeed(JSON.parse(decrypt(payload, ck())));
  } catch {
    return R.fail("unwrap-failed");
  }
};
export const unwrapToRumor = (
  wrap: I.SignedWrapEvent,
  sk: D.NostrSecretKey,
  sealKey: SealKey = (s) => nip44ConversationKey(sk, s),
): R.Result<I.Rumor, UnwrapFailure> => {
  if (!verifyNostrEvent(wrap)) return R.fail("invalid-wrap");
  const sealJson = decryptJson(wrap.content, () =>
    nip44ConversationKey(sk, wrap.pubkey),
  );
  if (R.isFailure(sealJson)) return R.fail(sealJson.failure);
  const sealRes = decodeSeal(sealJson.success);
  if (R.isFailure(sealRes) || !verifyNostrEvent(sealRes.success))
    return R.fail("invalid-seal");
  const seal = sealRes.success;
  const rumorJson = decryptJson(seal.content, () => sealKey(seal.pubkey));
  if (R.isFailure(rumorJson)) return R.fail(rumorJson.failure);
  const rumorRes = decodeRumor(rumorJson.success);
  if (R.isFailure(rumorRes)) return R.fail("malformed-rumor");
  const rumor = rumorRes.success;
  if (rumor.created_at > E.runSync(I.nowSeconds) + 300)
    return R.fail("invalid-rumor-timestamp");
  if (rumor.pubkey !== seal.pubkey || rumor.pubkey === wrap.pubkey)
    return R.fail("sender-forged");
  return rumor.id === getEventHash(rumor)
    ? R.succeed(rumor)
    : R.fail("forged-rumor-id");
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
  wrapId: D.WrapId,
  rs: ReadonlyArray<D.RelayPublishResult>,
) => {
  const acceptedBy = rs.filter((r) => r.accepted).map((r) => r.relay);
  const rejectedBy = rs
    .filter((r) => !r.accepted)
    .map((r) => new D.RelayRejection({ relay: r.relay, detail: r.detail }));
  return new D.WrapDelivery({ wrapId, acceptedBy, rejectedBy });
};
interface PeerDelivery {
  readonly rumor: I.Rumor;
  readonly peer: D.Pubkey;
  readonly clientId: D.ClientId;
  readonly sentAt: D.UnixSeconds;
  readonly pushMarkRecipientCopy?: boolean;
  readonly order?: WrapDeliveryOrder;
  readonly recipientRelays?: ReadonlyArray<RUrl> | undefined;
}
export const deliverRumorToPeer = (
  { identity, relayPolicy, transport }: PubCtx,
  p: PeerDelivery,
): E.Effect<DeliveredCopies, D.RecipientNotReached | D.NoRelayReachable> =>
  E.gen(function* () {
    const relays = relayPolicy.writeRelays;
    const peerRelays = [...new Set([...relays, ...(p.recipientRelays ?? [])])];
    const selfW = wrapRumorFor(p.rumor, identity.secretKey, identity.pubkey);
    const peerW = wrapRumorFor(
      p.rumor,
      identity.secretKey,
      p.peer,
      p.pushMarkRecipientCopy ? { pushMarker: true } : undefined,
    );
    const pub = (w: I.SignedWrapEvent) =>
      E.map(transport.publish(w === peerW ? peerRelays : relays, w), (r) =>
        toWrapDelivery(w.id, r),
      );
    const empty = (w: I.SignedWrapEvent) =>
      new D.WrapDelivery({ wrapId: w.id, acceptedBy: [], rejectedBy: [] });
    let copies: DeliveredCopies;
    if (p.order === "recipientFirst") {
      const recipientCopy = yield* pub(peerW);
      copies = {
        recipientCopy,
        selfCopy: recipientCopy.accepted ? yield* pub(selfW) : empty(selfW),
      };
    } else if (p.order === "selfFirst") {
      const selfCopy = yield* pub(selfW);
      copies = {
        selfCopy,
        recipientCopy: selfCopy.accepted ? yield* pub(peerW) : empty(peerW),
      };
    } else {
      const [selfCopy, recipientCopy] = yield* E.all([pub(selfW), pub(peerW)], {
        concurrency: "unbounded",
      });
      copies = { selfCopy, recipientCopy };
    }
    if (copies.recipientCopy.accepted) return copies;
    const f = {
      rumorId: D.RumorId.make(p.rumor.id),
      clientId: p.clientId,
      sentAt: p.sentAt,
      ...copies,
    };
    return yield* copies.selfCopy.accepted
      ? new D.RecipientNotReached(f)
      : new D.NoRelayReachable(f);
  });
type BaseDraft = {
  readonly to: D.Pubkey;
  readonly clientId?: D.ClientId | undefined;
  readonly sentAt?: D.UnixSeconds | undefined;
};
type PeerDraft = BaseDraft & {
  readonly recipientRelays?: ReadonlyArray<RUrl> | undefined;
};
export type EncodeRumor<Draft> = (d: Draft, m: I.RumorMeta) => I.Rumor;
const buildRumor = <Dr extends BaseDraft>(
  author: D.Pubkey,
  d: Dr,
  encode: EncodeRumor<Dr>,
) =>
  E.gen(function* () {
    const clientId = d.clientId ?? (yield* I.freshClientId);
    const sentAt = d.sentAt ?? (yield* I.nowSeconds);
    const rumor = encode(d, I.makeRumorMeta(author, d.to, sentAt, clientId));
    return { clientId, sentAt, rumor, rumorId: D.RumorId.make(rumor.id) };
  });
type WrapSum<A> = (
  a: A,
) => PeerSendOutcome | (RecipientSendOutcome & { readonly selfCopy: null });
const inspectWrap = <A>(
  ins: Ins,
  name: string,
  params: unknown,
  sum: WrapSum<A>,
) =>
  inspectOp<A>(
    ins,
    name,
    params,
    (r) =>
      new Diag.OperationSucceeded({ name, params: red(params), ...sum(r) }, dc),
  );
type PeerOpts<Dr> = {
  readonly push?: boolean | ((d: Dr) => boolean);
  readonly order?: WrapDeliveryOrder | ((d: Dr) => WrapDeliveryOrder);
};
export const sendToPeer =
  <Dr extends PeerDraft, Rcpt>(
    ctx: DeliveryContext,
    name: string,
    encode: EncodeRumor<Dr>,
    receipt: (o: PeerSendOutcome, r: I.Rumor, d: Dr) => Rcpt,
    opts?: PeerOpts<Dr>,
  ) =>
  (d: Dr): E.Effect<Rcpt, D.RecipientNotReached | D.NoRelayReachable> =>
    E.gen(function* () {
      const { clientId, sentAt, rumor, rumorId } = yield* buildRumor(
        ctx.identity.pubkey,
        d,
        encode,
      );
      const push =
        typeof opts?.push === "function" ? opts.push(d) : (opts?.push ?? false);
      const order =
        typeof opts?.order === "function"
          ? opts.order(d)
          : (opts?.order ?? "parallel");
      const copies = yield* deliverRumorToPeer(ctx, {
        rumor,
        peer: d.to,
        clientId,
        sentAt,
        pushMarkRecipientCopy: push,
        order,
        recipientRelays: d.recipientRelays,
      });
      return { outcome: { rumorId, clientId, sentAt, ...copies }, rumor };
    }).pipe(
      inspectWrap(
        ctx.inspector,
        name,
        d,
        (s: { readonly outcome: PeerSendOutcome }) => s.outcome,
      ),
      E.map(({ outcome, rumor }) => receipt(outcome, rumor, d)),
    );
type RecipOpts<Dr> = {
  readonly push?: boolean;
  readonly params?: (d: Dr) => unknown;
};
export const sendToRecipient =
  <Dr extends BaseDraft, Rcpt>(
    ctx: DeliveryContext,
    name: string,
    encode: EncodeRumor<Dr>,
    receipt: (o: RecipientSendOutcome) => Rcpt,
    opts?: RecipOpts<Dr>,
  ) =>
  (d: Dr): E.Effect<Rcpt, D.WrapNotDelivered> =>
    E.gen(function* () {
      const { clientId, sentAt, rumor, rumorId } = yield* buildRumor(
        ctx.identity.pubkey,
        d,
        encode,
      );
      const wrap = wrapRumorFor(
        rumor,
        ctx.identity.secretKey,
        d.to,
        opts?.push ? { pushMarker: true } : undefined,
      );
      const recipientCopy = toWrapDelivery(
        wrap.id,
        yield* ctx.transport.publish(ctx.relayPolicy.writeRelays, wrap),
      );
      const outcome = { rumorId, clientId, sentAt, recipientCopy };
      return recipientCopy.accepted
        ? outcome
        : yield* new D.WrapNotDelivered(outcome);
    }).pipe(
      inspectWrap(
        ctx.inspector,
        name,
        opts?.params ? opts.params(d) : d,
        (o: RecipientSendOutcome) => ({ ...o, selfCopy: null }),
      ),
      E.map(receipt),
    );
