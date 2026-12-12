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
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Result,
  Schema as S,
  type Scope,
} from "effect";
import { generateSecretKey, type Filter } from "nostr-tools";
import { encrypt } from "nostr-tools/nip44";
import * as D from "./domain";
import { Inspector } from "./diagnostics";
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
export class NostrConnectRequest extends S.Class<NostrConnectRequest>(
  "NostrConnectRequest",
)({
  clientPubkey: D.Pubkey,
  relays: S.NonEmptyArray(D.RelayUrl),
  secret: S.NonEmptyString,
  perms: S.Array(S.String),
  name: S.NullOr(S.String),
  url: S.NullOr(S.String),
  image: S.NullOr(S.String),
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
  { results: S.Array(D.RelayPublishResult) },
) {}
export class NostrConnectRequestRefused extends S.TaggedError<NostrConnectRequestRefused>()(
  "NostrConnectRequestRefused",
  { method: S.String, reason: S.String },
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
  { method: S.String, reason: S.String },
) {}
export class NostrConnectRequestNotDelivered extends S.TaggedError<NostrConnectRequestNotDelivered>()(
  "NostrConnectRequestNotDelivered",
  { results: S.Array(D.RelayPublishResult) },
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
  readonly connected: Effect.Effect<
    D.Pubkey,
    NostrConnectSignerTimedOut | NostrConnectRelaysUnreachable
  >;
  readonly signEvent: (
    template: I.PlainEventTemplate,
  ) => Effect.Effect<I.SignedPlainEvent, NostrConnectSignError>;
}
export interface NostrConnectClientOptions {
  readonly connectTimeout?: Duration.Input;
  readonly replyTimeout?: Duration.Input;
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
  return device !== null &&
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
  const event = Result.getOrNull(I.decodeVerifiedPlainEvent(input));
  const auth = event === null ? null : authorizationOf(event);
  return event === null || auth === null
    ? null
    : new DeviceAuthorization({
        eventId: event.id,
        author: event.pubkey,
        ...auth,
        createdAt: event.created_at,
        event,
      });
};
const decodeRequest = S.decodeUnknownOption(NostrConnectRequest);
const isRelayUrl = S.is(D.RelayUrl);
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
  const param = (n: string) => uri.searchParams.get(n)?.trim() || null;
  return Option.getOrNull(
    decodeRequest({
      clientPubkey: uri.hostname.toLowerCase(),
      relays: [
        ...new Set(uri.searchParams.getAll("relay").map((r) => r.trim())),
      ]
        .filter(isRelayUrl)
        .slice(0, 5),
      secret: uri.searchParams.get("secret") ?? "",
      perms: (uri.searchParams.get("perms") ?? "")
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean),
      name: param("name"),
      url: param("url"),
      image: param("image"),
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
const RpcRequest = S.fromJsonString(
  S.Struct({
    id: S.String,
    method: S.String,
    params: S.Array(S.String).pipe(
      S.withDecodingDefaultType(Effect.succeed([])),
    ),
  }),
);
type RpcReq = typeof RpcRequest.Type;
const decodeRpcRequest = S.decodeUnknownOption(RpcRequest);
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
  const e = Result.getOrNull(I.decodeVerifiedPlainEvent(raw));
  if (
    e === null ||
    e.kind !== NOSTR_CONNECT_KIND ||
    (expectedPk !== null && e.pubkey !== expectedPk)
  )
    return null;
  const pt = I.tryDecryptNip44(e.content, convKey(e.pubkey));
  return pt === null ? null : { event: e, pt };
};
const decodeSignTemplate = S.decodeUnknownResult(
  S.fromJsonString(
    S.Struct({ kind: S.Int, content: S.String, tags: I.NostrTags }),
  ),
);
const signableTemplate = (
  req: NostrConnectRequest,
  param: string | undefined,
): Result.Result<I.PlainEventTemplate, string> => {
  const dec = decodeSignTemplate(param);
  if (Result.isFailure(dec)) return Result.fail("invalid event template");
  const t = dec.success;
  if (t.kind === DEVICE_AUTHORIZATION_KIND) {
    if (!requestsDeviceAuthorization(req))
      return Result.fail(
        `${DEVICE_AUTHORIZATION_PERMISSION} was not requested`,
      );
    if (req.name === null)
      return Result.fail("a device authorization needs the app's name");
    const auth = authorizationOf(t);
    if (auth === null) return Result.fail("invalid device authorization");
    return auth.app === req.name
      ? Result.succeed(t)
      : Result.fail("app tag does not match the approved name");
  }
  if (t.kind === LINKAUTH_KIND) {
    if (!req.perms.includes(LINKAUTH_PERMISSION))
      return Result.fail(`${LINKAUTH_PERMISSION} was not requested`);
    if (req.url === null || normalizeAudience(req.url) === null)
      return Result.fail("a login needs the site's url");
    return isCanonicalAuthTemplate(t, req.url)
      ? Result.succeed(t)
      : Result.fail("invalid login template");
  }
  return Result.fail(`kind ${t.kind} is not allowed`);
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
  rpc: RpcReq,
  now: D.UnixSeconds,
): { readonly response: RpcRes; readonly outcome: Outcome } => {
  const ok = (result: string, outcome: Outcome) => ({
    response: { id: rpc.id, result },
    outcome,
  });
  switch (rpc.method) {
    case "get_public_key":
      return ok(id.pubkey, { _tag: "PublicKeyShared" });
    case "ping":
      return ok("pong", { _tag: "Answered" });
    case "connect":
      return ok("ack", { _tag: "Answered" });
    case "sign_event":
      return Result.match(signableTemplate(req, rpc.params[0]), {
        onFailure: (reason) => ({
          response: { id: rpc.id, error: reason },
          outcome: { _tag: "Refused", reason },
        }),
        onSuccess: (tpl) => {
          const ev = I.signPlainEvent(tpl, now, id.secretKey);
          return ok(JSON.stringify(ev), {
            _tag: "Signed",
            kind: ev.kind,
            device:
              ev.kind === DEVICE_AUTHORIZATION_KIND
                ? (authorizationOf(ev)?.device ?? null)
                : null,
          });
        },
      });
    default:
      return {
        response: { id: rpc.id, error: `unsupported method ${rpc.method}` },
        outcome: { _tag: "Answered" },
      };
  }
};
// Waits until each REQ reaches EOSE (or ends) so ephemeral replies aren't dropped.
const openEphemeralSubs = (
  transport: NostrTransportService,
  relays: ReadonlyArray<D.RelayUrl>,
  filter: Filter,
  onEvent: (event: unknown) => void,
  onAllEnded: (failures: Array<D.RelayRejection>) => void,
): Effect.Effect<
  Array<D.RelayRejection>,
  NostrConnectRelaysUnreachable,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const ended: Array<D.RelayRejection> = [];
    const ready = yield* Effect.forEach(relays, (relay) =>
      Effect.gen(function* () {
        const live = yield* Deferred.make<void>();
        yield* transport
          .subscribe(relay, [filter], onEvent, {
            onEose: () => Deferred.doneUnsafe(live, Effect.void),
          })
          .pipe(
            Effect.match({ onFailure: (e) => e.detail, onSuccess: (r) => r }),
            Effect.tap((detail) =>
              Effect.sync(() => {
                ended.push(new D.RelayRejection({ relay, detail }));
                if (ended.length === relays.length) onAllEnded(ended);
              }),
            ),
            Effect.ensuring(Deferred.succeed(live, undefined)),
            Effect.forkScoped,
          );
        return live;
      }),
    );
    yield* Effect.all(ready.map(Deferred.await), {
      concurrency: "unbounded",
    }).pipe(Effect.timeoutOption(Duration.seconds(5)));
    if (ended.length === relays.length)
      return yield* new NostrConnectRelaysUnreachable({ failures: ended });
    return ended;
  });
const ALL_SUBS_ENDED = Symbol("allSubsEnded");
const randId = () => bytesToHex(randomBytes(16));
const makeNostrConnect = Effect.gen(function* () {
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
      Effect.gen(function* () {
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
    return Effect.gen(function* () {
      let [waitUntil, pkShared] = [
        (yield* Clock.currentTimeMillis) + 60_000,
        false,
      ];
      const seen = new Set<D.EventId>();
      const incoming = yield* Effect.acquireRelease(
        Queue.unbounded<unknown>(),
        Queue.shutdown,
      );
      const ended = yield* openEphemeralSubs(
        transport,
        req.relays,
        {
          kinds: [NOSTR_CONNECT_KIND],
          authors: [req.clientPubkey],
          "#p": [identity.pubkey],
          since: (yield* I.nowSeconds) - 60,
        },
        (e) => Queue.offerUnsafe(incoming, e),
        () => Queue.offerUnsafe(incoming, ALL_SUBS_ENDED),
      );
      yield* reply({ id: randId(), result: req.secret }, yield* I.nowSeconds);
      for (;;) {
        const rem = waitUntil - (yield* Clock.currentTimeMillis);
        const raw = yield* Queue.take(incoming).pipe(
          Effect.timeoutOption(Duration.millis(Math.max(0, rem))),
        );
        if (Option.isNone(raw))
          return pkShared ? receipt(null) : yield* new NostrConnectTimedOut();
        if (raw.value === ALL_SUBS_ENDED)
          return yield* new NostrConnectRelaysUnreachable({ failures: ended });
        const d = decryptNip46(raw.value, req.clientPubkey, () => ck);
        const rpc = d ? Option.getOrNull(decodeRpcRequest(d.pt)) : null;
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
      Effect.scoped,
      Effect.map((result) => ({ result, eventIds: published })),
      inspectPlainOperation(inspector, "nostrConnect.login", {
        clientPubkey: req.clientPubkey,
        relays: req.relays,
        perms: req.perms,
        name: req.name,
        url: req.url,
      }),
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
const decodeReply = S.decodeUnknownOption(
  S.fromJsonString(
    S.Struct({
      id: S.String,
      result: S.optional(S.String),
      error: S.optional(S.String),
    }),
  ),
);
const decodeSignedEvent = S.decodeUnknownOption(
  S.fromJsonString(I.SignedPlainEvent),
);
const makeNostrConnectClient = Effect.gen(function* () {
  const transport = yield* NostrTransport;
  const inspector = yield* Inspector.orNoop;
  const open = (
    draft: NostrConnectClientDraft,
    o: NostrConnectClientOptions = {},
  ): Effect.Effect<
    NostrConnectSession,
    NostrConnectRelaysUnreachable,
    Scope.Scope
  > =>
    Effect.gen(function* () {
      const clientKey = D.NostrSecretKey.make(generateSecretKey());
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => void clientKey.fill(0)),
      );
      const clientPubkey = D.derivePubkey(clientKey);
      const secret = randId();
      const signer = yield* Deferred.make<
        D.Pubkey,
        NostrConnectRelaysUnreachable
      >();
      const pending = new Map<
        string,
        Deferred.Deferred<
          string,
          NostrConnectSignRefused | NostrConnectRelaysUnreachable
        >
      >();
      let signerPk: D.Pubkey | null = null;
      const filter = {
        kinds: [NOSTR_CONNECT_KIND],
        "#p": [clientPubkey],
        since: (yield* I.nowSeconds) - 60,
      };
      yield* openEphemeralSubs(
        transport,
        draft.relays,
        filter,
        (raw) => {
          const d = decryptNip46(raw, signerPk, (pk) =>
            nip44ConversationKey(clientKey, pk),
          );
          const r = d ? Option.getOrNull(decodeReply(d.pt)) : null;
          if (!d || !r) return;
          if (signerPk === null) {
            if (r.result !== secret) return;
            signerPk = d.event.pubkey;
            Deferred.doneUnsafe(signer, Effect.succeed(d.event.pubkey));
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
            r.result === undefined
              ? Effect.fail(refused)
              : Effect.succeed(r.result),
          );
        },
        (failures) => {
          const f = new NostrConnectRelaysUnreachable({
            failures: [...failures],
          });
          Deferred.doneUnsafe(signer, Effect.fail(f));
          pending.forEach((w) => Deferred.doneUnsafe(w, Effect.fail(f)));
        },
      );
      const timeoutErr = (waitingFor: "connect" | "reply") =>
        Effect.fail(new NostrConnectSignerTimedOut({ waitingFor }));
      const connected = Effect.timeoutOrElse(Deferred.await(signer), {
        duration: o.connectTimeout ?? Duration.minutes(5),
        orElse: () => timeoutErr("connect"),
      });
      const signEvent = (
        tpl: I.PlainEventTemplate,
      ): Effect.Effect<I.SignedPlainEvent, NostrConnectSignError> =>
        Effect.gen(function* () {
          const remote = yield* connected;
          const id = randId();
          const result = yield* Effect.gen(function* () {
            const reply = yield* Deferred.make<
              string,
              NostrConnectSignRefused | NostrConnectRelaysUnreachable
            >();
            pending.set(id, reply);
            const now = yield* I.nowSeconds;
            const ev = signNip46(
              clientKey,
              remote,
              nip44ConversationKey(clientKey, remote),
              {
                id,
                method: "sign_event",
                params: [JSON.stringify({ ...tpl, created_at: now })],
              },
              now,
            );
            const results = yield* transport.publish(draft.relays, ev);
            if (!results.some((r) => r.accepted))
              return yield* new NostrConnectRequestNotDelivered({ results });
            return yield* Effect.timeoutOrElse(Deferred.await(reply), {
              duration: o.replyTimeout ?? Duration.seconds(60),
              orElse: () => timeoutErr("reply"),
            });
          }).pipe(Effect.ensuring(Effect.sync(() => void pending.delete(id))));
          const signed = Option.getOrNull(decodeSignedEvent(result));
          const verified = signed
            ? Result.getOrNull(I.decodeVerifiedPlainEvent(signed))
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
