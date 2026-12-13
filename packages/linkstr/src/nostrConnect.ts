import {
  isCanonicalAuthTemplate,
  LINKAUTH_KIND,
  LINKAUTH_PERMISSION,
  normalizeAudience,
} from "@linky-fit/linkauth/signer";
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import {
  Clock,
  Context,
  Deferred,
  Duration as Dur,
  Effect as E,
  Layer,
  Option as O,
  Queue as Q,
  Result as R,
  Schema as S,
  type Scope,
} from "effect";
import { generateSecretKey, type Filter } from "nostr-tools";
import { encrypt } from "nostr-tools/nip44";
import { Inspector } from "./diagnostics";
import * as D from "./domain";
import { inspectPlainOperation } from "./internal/delivery";
import * as I from "./internal/plainEvent";
import { nip44ConversationKey } from "./internal/secp256k1";
import {
  LinkstrIdentity,
  NostrTransport,
  type LinkstrIdentityService,
  type NostrTransportService,
} from "./services";

export const NOSTR_CONNECT_KIND = 24133;
export const DEVICE_AUTHORIZATION_KIND = 24138;
const DEVICE_AUTHORIZATION_VALUE = "device_authorization";
export const DEVICE_AUTHORIZATION_PERMISSION = `sign_event:${DEVICE_AUTHORIZATION_KIND}`;
const [NS, pubRes, refused] = [
  S.NullOr(S.String),
  { results: S.Array(D.RelayPublishResult) } as const,
  { method: S.String, reason: S.String } as const,
];
export class NostrConnectRequest extends S.Class<NostrConnectRequest>(
  "NostrConnectRequest",
)({
  clientPubkey: D.Pubkey,
  relays: S.NonEmptyArray(D.RelayUrl),
  secret: S.NonEmptyString,
  perms: S.Array(S.String),
  name: NS,
  url: NS,
  image: NS,
}) {}
export class NostrConnectLoginReceipt extends S.Class<NostrConnectLoginReceipt>(
  "NostrConnectLoginReceipt",
)({
  clientPubkey: D.Pubkey,
  signedKind: S.NullOr(S.Number),
  authorizedDevice: S.NullOr(D.Pubkey),
}) {}
export class DeviceAuthorization extends S.Class<DeviceAuthorization>(
  "DeviceAuthorization",
)({
  eventId: D.EventId,
  author: D.Pubkey,
  device: D.Pubkey,
  app: S.String,
  createdAt: D.UnixSeconds,
  event: I.SignedPlainEvent,
}) {}
export class NostrConnectAckNotDelivered extends S.TaggedError<NostrConnectAckNotDelivered>()(
  "NostrConnectAckNotDelivered",
  pubRes,
) {}
export class NostrConnectRequestRefused extends S.TaggedError<NostrConnectRequestRefused>()(
  "NostrConnectRequestRefused",
  refused,
) {}
export class NostrConnectTimedOut extends S.TaggedError<NostrConnectTimedOut>()(
  "NostrConnectTimedOut",
  {},
) {}
export class NostrConnectRelaysUnreachable extends S.TaggedError<NostrConnectRelaysUnreachable>()(
  "NostrConnectRelaysUnreachable",
  { failures: S.Array(D.RelayRejection) },
) {}
export class NostrConnectClientDraft extends S.Class<NostrConnectClientDraft>(
  "NostrConnectClientDraft",
)({
  relays: S.NonEmptyArray(D.RelayUrl),
  perms: S.Array(I.NonEmptyTrimmed),
  name: S.optional(I.NonEmptyTrimmed),
  url: S.optional(I.NonEmptyTrimmed),
  image: S.optional(I.NonEmptyTrimmed),
}) {}
export class NostrConnectSignRefused extends S.TaggedError<NostrConnectSignRefused>()(
  "NostrConnectSignRefused",
  refused,
) {}
export class NostrConnectRequestNotDelivered extends S.TaggedError<NostrConnectRequestNotDelivered>()(
  "NostrConnectRequestNotDelivered",
  pubRes,
) {}
export class NostrConnectSignerTimedOut extends S.TaggedError<NostrConnectSignerTimedOut>()(
  "NostrConnectSignerTimedOut",
  { waitingFor: S.Literals(["connect", "reply"]) },
) {}
export type NostrConnectSignError =
  | NostrConnectSignRefused
  | NostrConnectRequestNotDelivered
  | NostrConnectSignerTimedOut
  | NostrConnectRelaysUnreachable;
export interface NostrConnectSession {
  readonly uri: string;
  readonly clientPubkey: D.Pubkey;
  readonly connected: E.Effect<
    D.Pubkey,
    NostrConnectSignerTimedOut | NostrConnectRelaysUnreachable
  >;
  readonly signEvent: (
    template: I.PlainEventTemplate,
  ) => E.Effect<I.SignedPlainEvent, NostrConnectSignError>;
}
export interface NostrConnectClientOptions {
  readonly connectTimeout?: Dur.Input;
  readonly replyTimeout?: Dur.Input;
}
export const deviceAuthorizationTemplate = (args: {
  readonly device: D.Pubkey;
  readonly app: string;
}): I.PlainEventTemplate => ({
  kind: DEVICE_AUTHORIZATION_KIND,
  tags: [
    ["linky", DEVICE_AUTHORIZATION_VALUE],
    ["p", args.device],
    ["app", args.app],
  ],
  content: "",
});
export const requestsDeviceAuthorization = (r: NostrConnectRequest) =>
  r.perms.includes(DEVICE_AUTHORIZATION_PERMISSION);
export const linkauthAudience = (r: NostrConnectRequest) =>
  r.url !== null && r.perms.includes(LINKAUTH_PERMISSION)
    ? normalizeAudience(r.url)
    : null;
const isSameTemplate = (a: I.PlainEventTemplate, b: I.PlainEventTemplate) =>
  a.kind === b.kind &&
  a.content === b.content &&
  JSON.stringify(a.tags) === JSON.stringify(b.tags);
const authorizationOf = (t: I.PlainEventTemplate) => {
  const [device, app] = [
    I.firstTagValue(t.tags, "p"),
    I.firstTagValue(t.tags, "app"),
  ];
  return device &&
    D.isPubkey(device) &&
    app !== null &&
    isSameTemplate(t, deviceAuthorizationTemplate({ device, app }))
    ? { device, app }
    : null;
};
export const verifyDeviceAuthorization = (
  raw: unknown,
): DeviceAuthorization | null => {
  let input = raw;
  if (typeof raw === "string") {
    try {
      input = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const event = R.getOrNull(I.decodeVerifiedPlainEvent(input));
  const auth = event ? authorizationOf(event) : null;
  return event && auth
    ? new DeviceAuthorization({
        eventId: event.id,
        author: event.pubkey,
        ...auth,
        createdAt: event.created_at,
        event,
      })
    : null;
};
const [decodeRequest, isRelayUrl] = [
  S.decodeUnknownOption(NostrConnectRequest),
  S.is(D.RelayUrl),
];
export const parseNostrConnectUri = (
  text: string,
): NostrConnectRequest | null => {
  let uri: URL;
  try {
    uri = new URL(text.trim());
  } catch {
    return null;
  }
  if (uri.protocol !== "nostrconnect:") return null;
  const p = (n: string) => uri.searchParams.get(n)?.trim() || null;
  const relays = [
    ...new Set(uri.searchParams.getAll("relay").map((r) => r.trim())),
  ]
    .filter(isRelayUrl)
    .slice(0, 5);
  const perms = (uri.searchParams.get("perms") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return O.getOrNull(
    decodeRequest({
      clientPubkey: uri.hostname.toLowerCase(),
      relays,
      secret: uri.searchParams.get("secret") ?? "",
      perms,
      name: p("name"),
      url: p("url"),
      image: p("image"),
    }),
  );
};
export const encodeNostrConnectUri = (
  clientPubkey: D.Pubkey,
  secret: string,
  d: NostrConnectClientDraft,
): string => {
  const p = new URLSearchParams(
    d.relays.map((r): [string, string] => ["relay", r]),
  );
  p.set("secret", secret);
  if (d.perms.length > 0) p.set("perms", d.perms.join(","));
  for (const k of ["name", "url", "image"] as const)
    if (d[k] !== undefined) p.set(k, d[k]);
  return `nostrconnect://${clientPubkey}?${p}`;
};
const RpcRequest = S.Struct({
  id: S.String,
  method: S.String,
  params: S.Array(S.String).pipe(S.withDecodingDefaultType(E.succeed([]))),
});
const [decodeRpcRequest, decodeReply, decodeSignedEvent] = [
  I.jsonDecoder(RpcRequest),
  I.jsonDecoder(
    S.Struct({
      id: S.String,
      result: S.optional(S.String),
      error: S.optional(S.String),
    }),
  ),
  I.jsonDecoder(I.SignedPlainEvent),
];
const decodeSignTemplate = S.decodeUnknownResult(
  S.fromJsonString(
    S.Struct({ kind: S.Int, content: S.String, tags: I.NostrTags }),
  ),
);
type RpcRes =
  | { readonly id: string; readonly result: string }
  | { readonly id: string; readonly error: string };
const signNip46 = (
  sk: D.NostrSecretKey,
  peer: D.Pubkey,
  ck: Uint8Array,
  payload: object,
  now: D.UnixSeconds,
) =>
  I.signPlainEvent(
    {
      kind: NOSTR_CONNECT_KIND,
      tags: [["p", peer]],
      content: encrypt(JSON.stringify(payload), ck),
    },
    now,
    sk,
  );
const decryptNip46 = (
  raw: unknown,
  expectedPk: D.Pubkey | null,
  convKey: (pk: D.Pubkey) => Uint8Array,
) => {
  const e = R.getOrNull(I.decodeVerifiedPlainEvent(raw));
  if (
    !e ||
    e.kind !== NOSTR_CONNECT_KIND ||
    (expectedPk !== null && e.pubkey !== expectedPk)
  )
    return null;
  const pt = I.tryDecryptNip44(e.content, convKey(e.pubkey));
  return pt === null ? null : { event: e, pt };
};
const signableTemplate = (
  req: NostrConnectRequest,
  param: string | undefined,
): R.Result<I.PlainEventTemplate, string> => {
  const dec = decodeSignTemplate(param);
  if (R.isFailure(dec)) return R.fail("invalid event template");
  const t = dec.success;
  if (t.kind === DEVICE_AUTHORIZATION_KIND) {
    if (!requestsDeviceAuthorization(req))
      return R.fail(`${DEVICE_AUTHORIZATION_PERMISSION} was not requested`);
    if (req.name === null)
      return R.fail("a device authorization needs the app's name");
    const auth = authorizationOf(t);
    return !auth
      ? R.fail("invalid device authorization")
      : auth.app === req.name
        ? R.succeed(t)
        : R.fail("app tag does not match the approved name");
  }
  if (t.kind === LINKAUTH_KIND) {
    if (!req.perms.includes(LINKAUTH_PERMISSION))
      return R.fail(`${LINKAUTH_PERMISSION} was not requested`);
    if (req.url === null || normalizeAudience(req.url) === null)
      return R.fail("a login needs the site's url");
    return isCanonicalAuthTemplate(t, req.url)
      ? R.succeed(t)
      : R.fail("invalid login template");
  }
  return R.fail(`kind ${t.kind} is not allowed`);
};
type Outcome =
  | { readonly _tag: "Answered" | "PublicKeyShared" }
  | {
      readonly _tag: "Signed";
      readonly kind: number;
      readonly device: D.Pubkey | null;
    }
  | { readonly _tag: "Refused"; readonly reason: string };
const answerRpc = (
  req: NostrConnectRequest,
  id: LinkstrIdentityService,
  rpc: typeof RpcRequest.Type,
  now: D.UnixSeconds,
): { readonly response: RpcRes; readonly outcome: Outcome } => {
  const ok = (result: string, outcome: Outcome) => ({
    response: { id: rpc.id, result },
    outcome,
  });
  if (rpc.method === "get_public_key")
    return ok(id.pubkey, { _tag: "PublicKeyShared" });
  if (rpc.method === "ping") return ok("pong", { _tag: "Answered" });
  if (rpc.method === "connect") return ok("ack", { _tag: "Answered" });
  if (rpc.method !== "sign_event")
    return {
      response: { id: rpc.id, error: `unsupported method ${rpc.method}` },
      outcome: { _tag: "Answered" },
    };
  const tpl = signableTemplate(req, rpc.params[0]);
  if (R.isFailure(tpl))
    return {
      response: { id: rpc.id, error: tpl.failure },
      outcome: { _tag: "Refused", reason: tpl.failure },
    };
  const ev = I.signPlainEvent(tpl.success, now, id.secretKey);
  const device =
    ev.kind === DEVICE_AUTHORIZATION_KIND
      ? (authorizationOf(ev)?.device ?? null)
      : null;
  return ok(JSON.stringify(ev), { _tag: "Signed", kind: ev.kind, device });
};
// Waits until each REQ reaches EOSE (or ends) so ephemeral replies aren't dropped.
const openEphemeralSubs = (
  transport: NostrTransportService,
  relays: ReadonlyArray<D.RelayUrl>,
  filter: Filter,
  onEvent: (event: unknown) => void,
  onAllEnded: (failures: Array<D.RelayRejection>) => void,
): E.Effect<
  Array<D.RelayRejection>,
  NostrConnectRelaysUnreachable,
  Scope.Scope
> =>
  E.gen(function* () {
    const ended: Array<D.RelayRejection> = [];
    const ready = yield* E.forEach(relays, (relay) =>
      E.gen(function* () {
        const live = yield* Deferred.make<void>();
        const onEose = () => Deferred.doneUnsafe(live, E.void);
        const onEnd = (detail: string | null) =>
          E.sync(() => {
            ended.push(new D.RelayRejection({ relay, detail }));
            if (ended.length === relays.length) onAllEnded(ended);
          });
        yield* transport
          .subscribe(relay, [filter], onEvent, { onEose })
          .pipe(
            E.match({ onFailure: (e) => e.detail, onSuccess: (r) => r }),
            E.tap(onEnd),
            E.ensuring(Deferred.succeed(live, undefined)),
            E.forkScoped,
          );
        return live;
      }),
    );
    yield* E.all(ready.map(Deferred.await), {
      concurrency: "unbounded",
    }).pipe(E.timeoutOption(Dur.seconds(5)));
    if (ended.length === relays.length)
      return yield* new NostrConnectRelaysUnreachable({ failures: ended });
    return ended;
  });
const ALL_SUBS_ENDED = Symbol("allSubsEnded");
const randId = () => bytesToHex(randomBytes(16));
const makeNostrConnect = E.gen(function* () {
  const [identity, transport, inspector] = [
    yield* LinkstrIdentity,
    yield* NostrTransport,
    yield* Inspector.orNoop,
  ];
  const login = (req: NostrConnectRequest) => {
    const ck = nip44ConversationKey(identity.secretKey, req.clientPubkey);
    const published: Array<D.EventId> = [];
    const receipt = (
      signedKind: number | null,
      authorizedDevice: D.Pubkey | null = null,
    ) =>
      new NostrConnectLoginReceipt({
        clientPubkey: req.clientPubkey,
        signedKind,
        authorizedDevice,
      });
    const reply = (res: RpcRes, now: D.UnixSeconds) =>
      E.gen(function* () {
        const ev = signNip46(
          identity.secretKey,
          req.clientPubkey,
          ck,
          res,
          now,
        );
        published.push(ev.id);
        const results = yield* transport.publish(req.relays, ev);
        if (!results.some((r) => r.accepted))
          return yield* new NostrConnectAckNotDelivered({ results });
      });
    const params = {
      clientPubkey: req.clientPubkey,
      relays: req.relays,
      perms: req.perms,
      name: req.name,
      url: req.url,
    };
    return E.gen(function* () {
      let [waitUntil, pkShared] = [
        (yield* Clock.currentTimeMillis) + 60_000,
        false,
      ];
      const seen = new Set<D.EventId>();
      const incoming = yield* E.acquireRelease(
        Q.unbounded<unknown>(),
        Q.shutdown,
      );
      const filter = {
        kinds: [NOSTR_CONNECT_KIND],
        authors: [req.clientPubkey],
        "#p": [identity.pubkey],
        since: (yield* I.nowSeconds) - 60,
      };
      const ended = yield* openEphemeralSubs(
        transport,
        req.relays,
        filter,
        (e) => Q.offerUnsafe(incoming, e),
        () => Q.offerUnsafe(incoming, ALL_SUBS_ENDED),
      );
      yield* reply({ id: randId(), result: req.secret }, yield* I.nowSeconds);
      for (;;) {
        const rem = waitUntil - (yield* Clock.currentTimeMillis);
        const raw = yield* Q.take(incoming).pipe(
          E.timeoutOption(Dur.millis(Math.max(0, rem))),
        );
        if (O.isNone(raw))
          return pkShared ? receipt(null) : yield* new NostrConnectTimedOut();
        if (raw.value === ALL_SUBS_ENDED)
          return yield* new NostrConnectRelaysUnreachable({ failures: ended });
        const d = decryptNip46(raw.value, req.clientPubkey, () => ck);
        const rpc = d ? O.getOrNull(decodeRpcRequest(d.pt)) : null;
        if (!d || !rpc || seen.has(d.event.id)) continue;
        seen.add(d.event.id);
        const now = yield* I.nowSeconds;
        const { response, outcome } = answerRpc(req, identity, rpc, now);
        yield* reply(response, now);
        if (outcome._tag === "Signed")
          return receipt(outcome.kind, outcome.device);
        if (outcome._tag === "Refused")
          return yield* new NostrConnectRequestRefused({
            method: rpc.method,
            reason: outcome.reason,
          });
        if (outcome._tag === "PublicKeyShared") pkShared = true;
        if (pkShared) waitUntil = (yield* Clock.currentTimeMillis) + 10_000;
      }
    }).pipe(
      E.scoped,
      E.map((result) => ({ result, eventIds: published })),
      inspectPlainOperation(inspector, "nostrConnect.login", params),
    );
  };
  return { login } as const;
});
export class NostrConnect extends Context.Service<NostrConnect>()(
  "linkstr/NostrConnect",
  { make: makeNostrConnect },
) {
  static readonly layer = Layer.effect(this, this.make);
}
const makeNostrConnectClient = E.gen(function* () {
  const [transport, inspector] = [
    yield* NostrTransport,
    yield* Inspector.orNoop,
  ];
  const open = (
    draft: NostrConnectClientDraft,
    o: NostrConnectClientOptions = {},
  ): E.Effect<
    NostrConnectSession,
    NostrConnectRelaysUnreachable,
    Scope.Scope
  > =>
    E.gen(function* () {
      const clientKey = D.NostrSecretKey.make(generateSecretKey());
      yield* E.addFinalizer(() => E.sync(() => void clientKey.fill(0)));
      const [clientPubkey, secret] = [D.derivePubkey(clientKey), randId()];
      type ReplyErr = NostrConnectSignRefused | NostrConnectRelaysUnreachable;
      const signer = yield* Deferred.make<
        D.Pubkey,
        NostrConnectRelaysUnreachable
      >();
      const pending = new Map<string, Deferred.Deferred<string, ReplyErr>>();
      let signerPk: D.Pubkey | null = null;
      const filter = {
        kinds: [NOSTR_CONNECT_KIND],
        "#p": [clientPubkey],
        since: (yield* I.nowSeconds) - 60,
      };
      const onEv = (raw: unknown) => {
        const d = decryptNip46(raw, signerPk, (pk) =>
          nip44ConversationKey(clientKey, pk),
        );
        const r = d ? O.getOrNull(decodeReply(d.pt)) : null;
        if (!d || !r) return;
        if (signerPk === null) {
          if (r.result !== secret) return;
          signerPk = d.event.pubkey;
          Deferred.doneUnsafe(signer, E.succeed(d.event.pubkey));
          return;
        }
        const w = pending.get(r.id);
        if (!w) return;
        const refused = new NostrConnectSignRefused({
          method: "sign_event",
          reason: r.error ?? "no result",
        });
        Deferred.doneUnsafe(
          w,
          r.result === undefined ? E.fail(refused) : E.succeed(r.result),
        );
      };
      const onEnded = (failures: Array<D.RelayRejection>) => {
        const f = new NostrConnectRelaysUnreachable({
          failures: [...failures],
        });
        Deferred.doneUnsafe(signer, E.fail(f));
        pending.forEach((w) => Deferred.doneUnsafe(w, E.fail(f)));
      };
      yield* openEphemeralSubs(transport, draft.relays, filter, onEv, onEnded);
      const timeout = (waitingFor: "connect" | "reply") =>
        E.fail(new NostrConnectSignerTimedOut({ waitingFor }));
      const connected = E.timeoutOrElse(Deferred.await(signer), {
        duration: o.connectTimeout ?? Dur.minutes(5),
        orElse: () => timeout("connect"),
      });
      const signEvent = (
        tpl: I.PlainEventTemplate,
      ): E.Effect<I.SignedPlainEvent, NostrConnectSignError> =>
        E.gen(function* () {
          const [remote, id] = [yield* connected, randId()];
          const result = yield* E.gen(function* () {
            const reply = yield* Deferred.make<string, ReplyErr>();
            pending.set(id, reply);
            const now = yield* I.nowSeconds;
            const req = {
              id,
              method: "sign_event",
              params: [JSON.stringify({ ...tpl, created_at: now })],
            };
            const ck = nip44ConversationKey(clientKey, remote);
            const ev = signNip46(clientKey, remote, ck, req, now);
            const results = yield* transport.publish(draft.relays, ev);
            if (!results.some((r) => r.accepted))
              return yield* new NostrConnectRequestNotDelivered({ results });
            return yield* E.timeoutOrElse(Deferred.await(reply), {
              duration: o.replyTimeout ?? Dur.seconds(60),
              orElse: () => timeout("reply"),
            });
          }).pipe(E.ensuring(E.sync(() => void pending.delete(id))));
          const signed = O.getOrNull(decodeSignedEvent(result));
          const verified = signed
            ? R.getOrNull(I.decodeVerifiedPlainEvent(signed))
            : null;
          if (!verified || !isSameTemplate(verified, tpl))
            return yield* new NostrConnectSignRefused({
              method: "sign_event",
              reason: "the signer returned a different event",
            });
          return { result: verified, eventIds: [verified.id] };
        }).pipe(
          inspectPlainOperation(inspector, "nostrConnectClient.signEvent", {
            clientPubkey,
            kind: tpl.kind,
          }),
        );
      return {
        uri: encodeNostrConnectUri(clientPubkey, secret, draft),
        clientPubkey,
        connected,
        signEvent,
      };
    });
  return { open } as const;
});
export class NostrConnectClient extends Context.Service<NostrConnectClient>()(
  "linkstr/NostrConnectClient",
  { make: makeNostrConnectClient },
) {
  static readonly layer = Layer.effect(this, this.make);
}
