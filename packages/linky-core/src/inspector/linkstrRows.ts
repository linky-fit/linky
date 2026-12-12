import type { InspectorEvent } from "@linky-fit/linkstr";
import {
  NoRelayReachable,
  OwnReactionConfirmed,
  OwnRetractionConfirmed,
  ProfileEventDropped,
  ProfileUpdated,
  ReactionAdded,
  ReactionDraft,
  ReactionRetracted,
  RecipientNotReached,
  RetractionDraft,
  StatusUpdated,
  WrapDropped,
} from "@linky-fit/linkstr";
import { Option, Schema } from "effect";
import type { InspectorRow } from "./inspector";
import { nostrKindLabel } from "./nostrKindNames";

const short = (id: string): string => `${id.slice(0, 8)}…`;

const decodeRawEventSummary = Schema.decodeUnknownOption(
  Schema.Struct({ id: Schema.String, kind: Schema.Number }),
);
const decodeFilterKinds = Schema.decodeUnknownOption(
  Schema.Struct({ kinds: Schema.Array(Schema.Number) }),
);

const filterKindsLabel = (filter: unknown): string =>
  Option.match(decodeFilterKinds(filter), {
    onNone: () => "events",
    onSome: ({ kinds }) => kinds.map(nostrKindLabel).join(", "),
  });

const operationSummary = (name: string, params: unknown): string => {
  if (params instanceof ReactionDraft) {
    return `react ${params.emoji} → ${short(params.to)}`;
  }
  if (params instanceof RetractionDraft) {
    return `retract ${params.reactionIds.length} reaction(s) → ${short(params.to)}`;
  }
  return name;
};

const errorTag = (error: unknown): string | null =>
  typeof error === "object" &&
  error !== null &&
  "_tag" in error &&
  typeof error._tag === "string"
    ? error._tag
    : null;

const routedSummaryAndLinks = (
  routed: unknown,
  rumorKind: number | null,
): { summary: string; links: InspectorRow["links"] } => {
  const kindSuffix =
    rumorKind === null ? "" : ` (rumor ${nostrKindLabel(rumorKind)})`;
  if (routed instanceof ReactionAdded) {
    return {
      summary: `ReactionAdded ${routed.emoji} from ${short(routed.from)}`,
      links: { rumor: routed.reactionId },
    };
  }
  if (routed instanceof OwnReactionConfirmed) {
    return {
      summary: `OwnReactionConfirmed ${routed.emoji} (own copy)`,
      links: {
        rumor: routed.reactionId,
        ...(routed.clientId === null ? {} : { client: routed.clientId }),
      },
    };
  }
  if (routed instanceof ReactionRetracted) {
    return {
      summary: `ReactionRetracted ${routed.reactionIds.length} reaction(s) from ${short(routed.from)}`,
      links: {},
    };
  }
  if (routed instanceof OwnRetractionConfirmed) {
    return {
      summary: `OwnRetractionConfirmed ${routed.reactionIds.length} reaction(s) (own copy)`,
      links: {
        rumor: routed.retractionId,
        ...(routed.clientId === null ? {} : { client: routed.clientId }),
      },
    };
  }
  if (routed instanceof WrapDropped) {
    return { summary: `WrapDropped ${routed.reason}${kindSuffix}`, links: {} };
  }
  return { summary: `InboxRouted${kindSuffix}`, links: {} };
};

const profileWatchSummary = (routed: unknown, kind: number | null): string => {
  if (routed instanceof ProfileUpdated) {
    return `ProfileUpdated ${short(routed.pubkey)}`;
  }
  if (routed instanceof StatusUpdated) {
    return `StatusUpdated "${routed.content}" ${short(routed.pubkey)}`;
  }
  if (routed instanceof ProfileEventDropped) {
    return `ProfileEventDropped ${routed.reason}${kind === null ? "" : ` (${nostrKindLabel(kind)})`}`;
  }
  return "ProfileWatchRouted";
};

export const linkstrEventToRow = (
  event: InspectorEvent,
  at: number,
): InspectorRow => {
  const make = (
    channel: string,
    tag: string,
    summary: string,
    links: InspectorRow["links"] = {},
    relay?: string,
  ): InspectorRow => ({
    at,
    channel,
    tag,
    summary,
    links,
    ...(relay === undefined ? {} : { context: { relay } }),
    payload: event,
  });
  const op = (
    tag: string,
    summary: string,
    links?: InspectorRow["links"],
    relay?: string,
  ) => make("nostr.operation", tag, summary, links, relay);
  const wire = (
    summary: string,
    links?: InspectorRow["links"],
    relay?: string,
  ) => make("nostr.wire", event._tag, summary, links, relay);

  switch (event._tag) {
    case "OperationSucceeded":
      return op(event.name, operationSummary(event.name, event.params), {
        rumor: event.rumorId,
        client: event.clientId,
        wrap:
          event.selfCopy === null
            ? [event.recipientCopy.wrapId]
            : [event.selfCopy.wrapId, event.recipientCopy.wrapId],
      });
    case "OperationFailed": {
      const reason = errorTag(event.error);
      const links: InspectorRow["links"] =
        event.error instanceof NoRelayReachable ||
        event.error instanceof RecipientNotReached
          ? {
              rumor: event.error.rumorId,
              client: event.error.clientId,
              wrap: [
                event.error.selfCopy.wrapId,
                event.error.recipientCopy.wrapId,
              ],
            }
          : {};
      return op(
        event.name,
        `${operationSummary(event.name, event.params)} — failed${reason === null ? "" : `: ${reason}`}`,
        links,
      );
    }
    case "WirePublished": {
      const accepted = event.results.filter((r) => r.accepted).length;
      return wire(
        `publish ${nostrKindLabel(1059)} ${short(event.wrapId)} → ${accepted}/${event.results.length} relays accepted`,
        { wrap: [event.wrapId] },
      );
    }
    case "WireSubscribed":
      return wire(
        `subscribe ${filterKindsLabel(event.filters[0])} @ ${event.relay}`,
        {},
        event.relay,
      );
    case "WirePlainPublished": {
      const accepted = event.results.filter((r) => r.accepted).length;
      return wire(
        `publish ${nostrKindLabel(event.kind)} ${short(event.eventId)} → ${accepted}/${event.results.length} relays accepted`,
        { wrap: [event.eventId] },
      );
    }
    case "WireFetched": {
      const ids = event.events.flatMap((fetched) =>
        Option.match(decodeRawEventSummary(fetched), {
          onNone: () => [],
          onSome: ({ id }) => [id],
        }),
      );
      return wire(
        `fetch ${filterKindsLabel(event.filter)} ← ${event.relay}: ${event.events.length} event(s)${event.detail === null ? "" : ` — ${event.detail}`}`,
        ids.length === 0 ? {} : { wrap: ids },
        event.relay,
      );
    }
    case "WireSubscriptionEnded":
      return wire(
        `subscription ended @ ${event.relay}${event.detail === null ? "" : ` — ${event.detail}`}`,
        {},
        event.relay,
      );
    case "WireRequestResent":
      return wire(
        `REQ ${filterKindsLabel(event.filters[0])} resent @ ${event.relay} — no EOSE yet`,
        {},
        event.relay,
      );
    case "WireEventReceived": {
      const raw = Option.getOrNull(decodeRawEventSummary(event.event));
      return wire(
        raw
          ? `${nostrKindLabel(raw.kind)} ${short(raw.id)} ← ${event.relay}`
          : `event ← ${event.relay}`,
        raw ? { wrap: [raw.id] } : {},
        event.relay,
      );
    }
    case "InboxWrapDeduped":
      return op(
        event._tag,
        `gift wrap ${short(event.wrapId)} deduped (already handled)`,
        { wrap: [event.wrapId] },
      );
    case "InboxWalkGivenUp":
      return op(
        event._tag,
        `inbox stops waiting for ${event.relay}'s backfill walk after ${event.failedAttempts} failed attempts`,
        {},
        event.relay,
      );
    case "InboxEventUnconfirmed":
      return op(
        event._tag,
        `${event.eventTag} left unconfirmed (${event.delivery}): ${event.error}`,
        event.wrapId === null ? {} : { wrap: [event.wrapId] },
      );
    case "InboxRouted": {
      const { links, summary } = routedSummaryAndLinks(
        event.event,
        event.rumorKind,
      );
      return op(event._tag, summary, {
        ...links,
        ...(event.wrapId === null ? {} : { wrap: [event.wrapId] }),
      });
    }
    case "PlainOperationSucceeded":
      return op(
        event.name,
        event.name,
        event.eventIds.length === 0 ? {} : { wrap: [...event.eventIds] },
      );
    case "ProfileWatchRouted":
      return op(
        event._tag,
        profileWatchSummary(event.event, event.kind),
        event.eventId === null ? {} : { wrap: [event.eventId] },
      );
  }
};
