import {
  Context,
  Duration,
  Effect,
  Filter,
  Layer,
  Option,
  Queue,
  Result,
  Schema,
  Stream,
} from "effect";
import type { Cause, Scope } from "effect";
import { decrypt, encrypt } from "nostr-tools/nip44";
import { nip44ConversationKey, mayBeNip44Payload } from "../internal/secp256k1";
import type { PlainEventReceipt } from "../domain/delivery";
import type {
  AllRelaysUnreachable,
  NoRelayAcceptedEvent,
} from "../domain/errors";
import {
  NoReadRelaysConfigured,
  SomeRelaysUnanswered,
  SignerUnavailable,
} from "../domain/errors";
import {
  EventId,
  isPubkey,
  Pubkey,
  UnixSeconds,
  type RelayUrl,
} from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { inspectPlainOperation } from "../internal/inspectPlainOperation";
import { tagValues, type SignedPlainEvent } from "../internal/nostrEvent";
import { deliverPlainEvent } from "../internal/plainDelivery";
import { decodeVerifiedPlainEvent } from "../internal/plainEvent";
import { fetchRawEvents, toPlainEvents } from "../internal/plainFetch";
import { resubscribeForever } from "../internal/resubscribe";
import { acquireStreamQueue } from "../internal/streamQueue";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";

const MUTE_LIST_KIND = 10000;

/** Callers hold their inbox on this fetch, so a silent relay must not stall it. */
const FETCH_PER_RELAY_TIMEOUT = Duration.seconds(4);
const DEFAULT_RESUBSCRIBE_DELAY = Duration.seconds(5);

/** One block or unblock with its time, kept in the list's encrypted part. */
export class MuteListChange extends Schema.Class<MuteListChange>(
  "MuteListChange",
)({
  pubkey: Pubkey,
  muted: Schema.Boolean,
  at: UnixSeconds,
}) {}

/**
 * Your newest mute list: its public and private `p` entries, the timed changes it carries
 * privately (empty when it has none Linky can read) and when it was signed.
 */
export class FetchedMuteList extends Schema.Class<FetchedMuteList>(
  "FetchedMuteList",
)({
  eventId: EventId,
  pubkeys: Schema.Array(Pubkey),
  changes: Schema.Array(MuteListChange),
  createdAt: UnixSeconds,
}) {}

export interface PublishMuteListOptions {
  /** Keep the p tags inside the self-encrypted content. */
  readonly private?: boolean;
  /** Timed blocks and unblocks, published encrypted to yourself. */
  readonly changes?: ReadonlyArray<MuteListChange>;
  /** The `createdAt` of the newest list you know; the new one is dated after it. */
  readonly replaces?: UnixSeconds;
}

export interface MuteListWatchOptions {
  /** Base delay of the per-relay resubscribe backoff. */
  readonly resubscribeDelay?: Duration.Duration;
}

const decodeChangeTags = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Array(Schema.String))),
);

const encodeChanges = (
  changes: ReadonlyArray<MuteListChange>,
  privateKeys: ReadonlyArray<Pubkey>,
): string => {
  const times = new Map(changes.map((c) => [c.pubkey, c.at]));
  const tags = [
    ...privateKeys.map((key) => ["p", key, String(times.get(key) ?? 0)]),
    ...changes
      .filter((c) => !privateKeys.includes(c.pubkey))
      .map((c) => [c.muted ? "muted" : "unmuted", c.pubkey, String(c.at)]),
  ];
  return tags.length ? JSON.stringify(tags) : "";
};

const decryptOrNull = (
  content: string,
  conversationKey: Uint8Array,
): string | null => {
  try {
    return decrypt(content, conversationKey);
  } catch {
    return null;
  }
};

// Content another client encrypted differently, or none, holds no changes.
const decodeChanges = (plaintext: string | null) => {
  const tags =
    plaintext === null
      ? []
      : Option.getOrElse(decodeChangeTags(plaintext), () => []);
  const privateKeys = tags.flatMap(([kind, key]) =>
    kind === "p" && key && isPubkey(key) ? [key] : [],
  );
  const changes = tags.flatMap(([kind, pubkey, at]) => {
    const seconds = Number(at);
    return (kind === "p" || kind === "muted" || kind === "unmuted") &&
      pubkey !== undefined &&
      isPubkey(pubkey) &&
      Number.isSafeInteger(seconds) &&
      seconds > 0
      ? [
          new MuteListChange({
            pubkey,
            muted: kind !== "unmuted",
            at: UnixSeconds.make(seconds),
          }),
        ]
      : [];
  });
  return { privateKeys, changes };
};

export class MuteList extends Context.Service<MuteList>()("linkstr/MuteList", {
  make: Effect.gen(function* () {
    const context = {
      identity: yield* LinkstrIdentity,
      transport: yield* NostrTransport,
      relayPolicy: yield* RelayPolicy,
    };
    const inspector = yield* Inspector.orNoop;

    const { identity } = context;
    const ownKey =
      "secretKey" in identity
        ? nip44ConversationKey(identity.secretKey, identity.pubkey)
        : null;
    const encryptChanges = (text: string) =>
      !text
        ? Effect.succeed("")
        : "encrypt" in identity
          ? Effect.promise(() => identity.encrypt(identity.pubkey, text))
          : Effect.sync(() => encrypt(text, ownKey!));

    const relays: Effect.Effect<
      ReadonlyArray<RelayUrl>,
      NoReadRelaysConfigured
    > = Effect.suspend(() => {
      const all = [
        ...new Set([
          ...context.relayPolicy.readRelays,
          ...context.relayPolicy.writeRelays,
        ]),
      ];
      return all.length === 0
        ? new NoReadRelaysConfigured()
        : Effect.succeed(all);
    });

    const filter = {
      kinds: [MUTE_LIST_KIND],
      authors: [context.identity.pubkey],
    };

    const isOwnMuteList = (event: SignedPlainEvent): boolean =>
      event.pubkey === context.identity.pubkey && event.kind === MUTE_LIST_KIND;

    const decodeMuteList = (event: SignedPlainEvent) =>
      Effect.gen(function* () {
        const plaintext = !mayBeNip44Payload(event.content)
          ? null
          : "decrypt" in identity
            ? yield* Effect.tryPromise({
                try: () => identity.decrypt(identity.pubkey, event.content),
                catch: () => new SignerUnavailable({}),
              })
            : decryptOrNull(event.content, ownKey!);
        const { privateKeys, changes } = decodeChanges(plaintext);
        return new FetchedMuteList({
          eventId: event.id,
          pubkeys: [
            ...new Set([...tagValues(event.tags, "p"), ...privateKeys]),
          ].filter(isPubkey),
          changes,
          createdAt: UnixSeconds.make(event.created_at),
        });
      });

    const publishMuteList = (
      pubkeys: ReadonlyArray<Pubkey>,
      options: PublishMuteListOptions = {},
    ): Effect.Effect<PlainEventReceipt, NoRelayAcceptedEvent> =>
      Effect.gen(function* () {
        return yield* deliverPlainEvent(
          context,
          {
            kind: MUTE_LIST_KIND,
            tags: options.private
              ? []
              : pubkeys.map((pubkey): Array<string> => ["p", pubkey]),
            content: yield* encryptChanges(
              encodeChanges(
                options.changes ?? [],
                options.private ? pubkeys : [],
              ),
            ),
          },
          options.replaces,
        );
      }).pipe(
        Effect.map((receipt) => ({
          result: receipt,
          eventIds: [receipt.eventId],
        })),
        inspectPlainOperation(inspector, "muteList.publish", pubkeys),
      );

    const fetchOwnMuteList = (): Effect.Effect<
      FetchedMuteList | null,
      | AllRelaysUnreachable
      | SomeRelaysUnanswered
      | NoReadRelaysConfigured
      | SignerUnavailable
    > =>
      Effect.gen(function* () {
        const { events, failures } = yield* fetchRawEvents(
          context.transport,
          yield* relays,
          filter,
          { perRelayTimeout: FETCH_PER_RELAY_TIMEOUT },
        );
        const newest = toPlainEvents(events).find(isOwnMuteList);
        // A silent relay may hold the only list, so "none" needs every relay's answer.
        if (newest === undefined && failures.length > 0)
          return yield* new SomeRelaysUnanswered({ failures });
        if (newest === undefined) return { result: null, eventIds: [] };
        return { result: yield* decodeMuteList(newest), eventIds: [newest.id] };
      }).pipe(inspectPlainOperation(inspector, "muteList.fetchOwn", null));

    /**
     * Your stored and live mute lists on every read and write relay, each
     * newer than the last one emitted. A scoped resource: closing the scope
     * ends the subscriptions.
     */
    const watchOwnMuteList = (
      options?: MuteListWatchOptions,
    ): Effect.Effect<
      Stream.Stream<FetchedMuteList>,
      NoReadRelaysConfigured,
      Scope.Scope
    > =>
      Effect.gen(function* () {
        const raw = yield* acquireStreamQueue(
          Queue.unbounded<unknown, Cause.Done>(),
        );
        yield* Effect.forEach(yield* relays, (relay) =>
          Effect.forkScoped(
            resubscribeForever(
              context.transport,
              context.transport.subscribe(relay, [filter], (event) => {
                Queue.offerUnsafe(raw, event);
              }),
              options?.resubscribeDelay ?? DEFAULT_RESUBSCRIBE_DELAY,
            ),
          ),
        );
        let newestSeen = 0;
        return Stream.fromQueue(raw).pipe(
          Stream.filterMap(
            Filter.fromPredicateOption((event) =>
              Result.match(decodeVerifiedPlainEvent(event), {
                onFailure: () => Option.none<SignedPlainEvent>(),
                onSuccess: (verified) =>
                  isOwnMuteList(verified) && verified.created_at > newestSeen
                    ? Option.some(verified)
                    : Option.none(),
              }),
            ),
          ),
          Stream.mapEffect((event) => Effect.result(decodeMuteList(event))),
          Stream.filterMap((result) => result),
          Stream.filter((list) => {
            if (list.createdAt <= newestSeen) return false;
            newestSeen = list.createdAt;
            return true;
          }),
        );
      });

    return { publishMuteList, fetchOwnMuteList, watchOwnMuteList } as const;
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
