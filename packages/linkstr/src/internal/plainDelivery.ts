import { Effect } from "effect";
import { PlainEventReceipt } from "../domain/delivery";
import { NoRelayAcceptedEvent } from "../domain/errors";
import { UnixSeconds } from "../domain/primitives";
import type { LinkstrIdentityService } from "../services/LinkstrIdentity";
import type { NostrTransportService } from "../services/NostrTransport";
import type { RelayPolicyService } from "../services/RelayPolicy";
import { signPlainEvent } from "./plainEvent";
import type { SignedPlainEvent } from "./nostrEvent";
import type { PlainEventTemplate } from "./plainEvent";
import { publishToRelays } from "./publishToRelays";
import { nowSeconds } from "./time";

export interface PlainDeliveryContext {
  readonly identity: LinkstrIdentityService;
  readonly transport: NostrTransportService;
  readonly relayPolicy: RelayPolicyService;
}

/** A replaceable event signed after `replaces` is dated past it, since a relay keeps the lower id of two events from the same second. */
export const replacementDate = (
  replaces?: UnixSeconds,
): Effect.Effect<UnixSeconds> =>
  Effect.map(nowSeconds, (now) =>
    replaces !== undefined && now <= replaces
      ? UnixSeconds.make(replaces + 1)
      : now,
  );

/**
 * Signs `template` dated `sentAt` and sends it as `sendPlainEvent` does.
 */
export const publishPlainEvent = (
  context: PlainDeliveryContext,
  template: PlainEventTemplate,
  sentAt: UnixSeconds,
  onAccepted?: (sentAt: UnixSeconds) => void,
): Effect.Effect<PlainEventReceipt, NoRelayAcceptedEvent> =>
  Effect.suspend(() =>
    sendPlainEvent(
      context,
      signPlainEvent(template, sentAt, context.identity.secretKey),
      onAccepted,
    ),
  );

/**
 * Publishes a signed event to every write relay, and succeeds when ≥1 relay accepts.
 * `onAccepted` runs once, when the first relay accepts. Later rejections cannot undo that acceptance.
 */
export const sendPlainEvent = (
  { relayPolicy, transport }: PlainDeliveryContext,
  event: SignedPlainEvent,
  onAccepted?: (sentAt: UnixSeconds) => void,
): Effect.Effect<PlainEventReceipt, NoRelayAcceptedEvent> =>
  Effect.gen(function* () {
    const sentAt = event.created_at;
    const results = yield* publishToRelays(
      transport,
      relayPolicy.writeRelays,
      event,
      onAccepted && Effect.sync(() => onAccepted(sentAt)),
    );
    const receipt = new PlainEventReceipt({
      eventId: event.id,
      kind: event.kind,
      sentAt,
      results,
    });
    if (!receipt.accepted) {
      return yield* new NoRelayAcceptedEvent({
        eventId: event.id,
        kind: event.kind,
        sentAt,
        results,
      });
    }
    return receipt;
  });

/** Shared by all plain-event verticals: one event, dated past the one it `replaces`. */
export const deliverPlainEvent = (
  context: PlainDeliveryContext,
  template: PlainEventTemplate,
  replaces?: UnixSeconds,
): Effect.Effect<PlainEventReceipt, NoRelayAcceptedEvent> =>
  Effect.flatMap(replacementDate(replaces), (sentAt) =>
    publishPlainEvent(context, template, sentAt),
  );
