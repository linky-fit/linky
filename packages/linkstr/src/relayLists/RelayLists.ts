import { Context, Duration, Effect, Layer, Result, Schema } from "effect";
import type {
  AllRelaysUnreachable,
  NoRelayAcceptedEvent,
} from "../domain/errors";
import { NoReadRelaysConfigured } from "../domain/errors";
import { RelayUrl } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { inspectPlainOperation } from "../internal/inspectPlainOperation";
import type { NostrTags, SignedPlainEvent } from "../internal/nostrEvent";
import { deliverPlainEvent } from "../internal/plainDelivery";
import { fetchPlainEvents } from "../internal/plainFetch";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { decodeDmRelays, DM_RELAY_LIST_KIND } from "./dmRelays";
import { FetchedRelayLists, RelayListEntry, RelayListsReceipt } from "./domain";
import type { RelayListsDraft } from "./domain";

import type { Pubkey } from "../domain/primitives";
import {
  additionalWriteRelays,
  newest,
  fetchPeerPreferences,
  RELAY_LIST_KIND,
} from "./peer";

/**
 * The fetched lists gate the app's relay configuration, so one slow relay
 * must not hold the fan-out for the transport's full ~11s worst case.
 */
const FETCH_PER_RELAY_TIMEOUT = Duration.seconds(8);

const isRelayUrl = Schema.is(RelayUrl);
const isMarker = (value: string): value is "read" | "write" =>
  value === "read" || value === "write";

const encodeRelayListTags = (
  entries: ReadonlyArray<RelayListEntry>,
): NostrTags =>
  entries.map((entry) =>
    entry.marker === null
      ? ["r", entry.relay]
      : ["r", entry.relay, entry.marker],
  );

const encodeDmRelayTags = (relays: ReadonlyArray<RelayUrl>): NostrTags =>
  relays.map((relay) => ["relay", relay]);

/** Tolerant per-entry decode: entries that are not relay urls are dropped. */
const decodeRelayListEntries = (
  event: SignedPlainEvent,
): Array<RelayListEntry> =>
  event.tags.flatMap((tag) => {
    if (tag[0] !== "r" || tag[1] === undefined || !isRelayUrl(tag[1])) {
      return [];
    }
    const marker = tag[2];
    return [
      new RelayListEntry({
        relay: tag[1],
        marker: marker !== undefined && isMarker(marker) ? marker : null,
      }),
    ];
  });

export class RelayLists extends Context.Service<RelayLists>()(
  "linkstr/RelayLists",
  {
    make: Effect.gen(function* () {
      const context = {
        identity: yield* LinkstrIdentity,
        transport: yield* NostrTransport,
        relayPolicy: yield* RelayPolicy,
      };
      const inspector = yield* Inspector.orNoop;

      const publishRelayLists = (
        draft: RelayListsDraft,
      ): Effect.Effect<RelayListsReceipt, NoRelayAcceptedEvent> =>
        Effect.gen(function* () {
          // Both publishes always run to completion; failing fast on one would
          // interrupt the other mid-publish.
          const [relayList, dmRelayList] = yield* Effect.all(
            [
              Effect.result(
                deliverPlainEvent(context, {
                  kind: RELAY_LIST_KIND,
                  tags: encodeRelayListTags(draft.relays),
                  content: "",
                }),
              ),
              Effect.result(
                deliverPlainEvent(context, {
                  kind: DM_RELAY_LIST_KIND,
                  tags: encodeDmRelayTags(draft.dmRelays),
                  content: "",
                }),
              ),
            ],
            { concurrency: "unbounded" },
          );
          if (Result.isFailure(relayList)) return yield* relayList.failure;
          if (Result.isFailure(dmRelayList)) return yield* dmRelayList.failure;
          const receipt = new RelayListsReceipt({
            relayList: relayList.success,
            dmRelayList: dmRelayList.success,
          });
          return {
            result: receipt,
            eventIds: [receipt.relayList.eventId, receipt.dmRelayList.eventId],
          };
        }).pipe(inspectPlainOperation(inspector, "relayLists.publish", draft));

      const fetchOwnRelayLists = ({ generalOnly = false } = {}): Effect.Effect<
        FetchedRelayLists,
        AllRelaysUnreachable | NoReadRelaysConfigured
      > =>
        Effect.gen(function* () {
          const relays = [
            ...new Set([
              ...context.relayPolicy.readRelays,
              ...context.relayPolicy.writeRelays,
            ]),
          ];
          if (relays.length === 0) return yield* new NoReadRelaysConfigured();
          const events = yield* fetchPlainEvents(
            context.transport,
            relays,
            {
              kinds: generalOnly
                ? [RELAY_LIST_KIND]
                : [RELAY_LIST_KIND, DM_RELAY_LIST_KIND],
              authors: [context.identity.pubkey],
            },
            { perRelayTimeout: FETCH_PER_RELAY_TIMEOUT },
          );
          const own = events.filter(
            (event) => event.pubkey === context.identity.pubkey,
          );
          const relayList = newest(own, RELAY_LIST_KIND) ?? null;
          const writes = additionalWriteRelays(relayList ?? undefined, relays);
          if (!generalOnly && writes.length) {
            const more = yield* fetchPlainEvents(
              context.transport,
              writes,
              {
                authors: [context.identity.pubkey],
                kinds: [DM_RELAY_LIST_KIND],
                limit: 1,
              },
              { perRelayTimeout: "2 seconds" },
            ).pipe(
              Effect.catch((error) =>
                newest(own, DM_RELAY_LIST_KIND)
                  ? Effect.succeed([])
                  : Effect.fail(error),
              ),
            );
            own.push(
              ...more.filter(
                (event) => event.pubkey === context.identity.pubkey,
              ),
            );
          }
          const dmRelayList = generalOnly
            ? null
            : (newest(own, DM_RELAY_LIST_KIND) ?? null);
          return {
            result: new FetchedRelayLists({
              relays:
                relayList === null ? null : decodeRelayListEntries(relayList),
              relaysUpdatedAt: relayList?.created_at ?? null,
              dmRelays:
                dmRelayList === null ? null : decodeDmRelays(dmRelayList),
              dmRelaysUpdatedAt: dmRelayList?.created_at ?? null,
            }),
            eventIds: [relayList, dmRelayList].flatMap((event) =>
              event === null ? [] : [event.id],
            ),
          };
        }).pipe(inspectPlainOperation(inspector, "relayLists.fetchOwn", null));

      const ensureDmInbox = (relays: readonly RelayUrl[]) =>
        Effect.gen(function* () {
          const own = yield* fetchOwnRelayLists();
          if (own.dmRelays !== null) return { result: false, eventIds: [] };
          const receipt = yield* deliverPlainEvent(context, {
            kind: DM_RELAY_LIST_KIND,
            tags: encodeDmRelayTags(relays),
            content: "",
          });
          return { result: true, eventIds: [receipt.eventId] };
        }).pipe(
          inspectPlainOperation(inspector, "relayLists.ensureDmInbox", {
            relays,
          }),
        );
      return {
        ensureDmInbox,
        publishRelayLists,
        fetchOwnRelayLists,
        fetchPeerPreferences: (peer: Pubkey, hints?: readonly RelayUrl[]) =>
          fetchPeerPreferences({ ...context, inspector }, peer, hints),
      } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
