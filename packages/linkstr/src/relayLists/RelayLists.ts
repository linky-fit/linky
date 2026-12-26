import { Context, Duration, Effect, Layer, Result, Schema } from "effect";
import type { NoRelayAcceptedEvent } from "../domain/errors";
import { NoReadRelaysConfigured, SomeRelaysUnanswered } from "../domain/errors";
import { RelayUrl } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { inspectPlainOperation } from "../internal/inspectPlainOperation";
import type { NostrTags, SignedPlainEvent } from "../internal/nostrEvent";
import { deliverPlainEvent } from "../internal/plainDelivery";
import { fetchRawEvents, toPlainEvents } from "../internal/plainFetch";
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

      const fetchOwnRelayLists = ({
        generalOnly = false,
        requireCompleteInbox = false,
      } = {}) =>
        Effect.gen(function* () {
          const relays = [
            ...new Set([
              ...context.relayPolicy.readRelays,
              ...context.relayPolicy.writeRelays,
            ]),
          ];
          if (relays.length === 0) return yield* new NoReadRelaysConfigured();
          const { events, failures } = yield* fetchRawEvents(
            context.transport,
            relays,
            {
              // A partial answer carrying only kind 10002 must not count as an empty inbox.
              kinds:
                generalOnly || requireCompleteInbox
                  ? [RELAY_LIST_KIND]
                  : [RELAY_LIST_KIND, DM_RELAY_LIST_KIND],
              authors: [context.identity.pubkey],
            },
            { perRelayTimeout: FETCH_PER_RELAY_TIMEOUT },
          );
          const own = toPlainEvents(events).filter(
            (event) => event.pubkey === context.identity.pubkey,
          );
          const relayList = newest(own, RELAY_LIST_KIND) ?? null;
          const writes = additionalWriteRelays(relayList ?? undefined, relays);
          const inboxRelays = requireCompleteInbox
            ? [...relays, ...writes]
            : writes;
          if (!generalOnly && inboxRelays.length) {
            const more = yield* fetchRawEvents(
              context.transport,
              inboxRelays,
              {
                authors: [context.identity.pubkey],
                kinds: [DM_RELAY_LIST_KIND],
                limit: 1,
              },
              {
                perRelayTimeout: requireCompleteInbox
                  ? FETCH_PER_RELAY_TIMEOUT
                  : "2 seconds",
              },
            ).pipe(
              Effect.catch((error) =>
                newest(own, DM_RELAY_LIST_KIND)
                  ? Effect.succeed({ events: [], failures: [] })
                  : Effect.fail(error),
              ),
            );
            failures.push(...more.failures);
            own.push(
              ...toPlainEvents(more.events).filter(
                (event) => event.pubkey === context.identity.pubkey,
              ),
            );
          }
          const dmRelayList = generalOnly
            ? null
            : (newest(own, DM_RELAY_LIST_KIND) ?? null);
          if (requireCompleteInbox && !dmRelayList && failures.length)
            return yield* new SomeRelaysUnanswered({ failures });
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

      const resolveDmInbox = (
        relays: readonly RelayUrl[],
        requireCompleteInbox: boolean,
      ) =>
        Effect.gen(function* () {
          const own = yield* fetchOwnRelayLists({ requireCompleteInbox });
          if (own.dmRelays !== null || !relays.length)
            return { result: { lists: own, published: false }, eventIds: [] };
          const receipt = yield* deliverPlainEvent(context, {
            kind: DM_RELAY_LIST_KIND,
            tags: encodeDmRelayTags(relays),
            content: "",
          });
          return {
            result: {
              lists: new FetchedRelayLists({
                ...own,
                dmRelays: relays,
                dmRelaysUpdatedAt: receipt.sentAt,
              }),
              published: true,
            },
            eventIds: [receipt.eventId],
          };
        }).pipe(
          inspectPlainOperation(inspector, "relayLists.ensureDmInbox", {
            relays,
          }),
        );
      return {
        ensureDmInbox: (relays: readonly RelayUrl[]) =>
          Effect.map(resolveDmInbox(relays, false), (r) => r.published),
        resolveDmInbox: (relays: readonly RelayUrl[]) =>
          Effect.map(resolveDmInbox(relays, true), (r) => r.lists),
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
