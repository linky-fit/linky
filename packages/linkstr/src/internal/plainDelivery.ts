import { Effect, Schema } from "effect";
import { PlainEventReceipt } from "../domain/delivery";
import { NoRelayAcceptedEvent } from "../domain/errors";
import { UnixSeconds } from "../domain/primitives";
import type { SigningIdentity } from "../services/LinkstrIdentity";
import type { NostrTransportService } from "../services/NostrTransport";
import type { RelayPolicyService } from "../services/RelayPolicy";
import { signExternal } from "./externalSigner";
import { SignedPlainEvent } from "./nostrEvent";
import { signPlainEvent } from "./plainEvent";
import type { PlainEventTemplate } from "./plainEvent";
import { publishToRelays } from "./publishToRelays";
import { nowSeconds } from "./time";

export interface PlainDeliveryContext {
  readonly identity: SigningIdentity;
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
 * Signs `template` dated `sentAt`, publishes it to every write relay, and succeeds when ≥1 relay accepts.
 * `onAccepted` runs once, when the first relay accepts. Later rejections cannot undo that acceptance.
 */
export const publishPlainEvent = (
  { identity, relayPolicy, transport }: PlainDeliveryContext,
  template: PlainEventTemplate,
  sentAt: UnixSeconds,
  onAccepted?: (sentAt: UnixSeconds) => void,
): Effect.Effect<PlainEventReceipt, NoRelayAcceptedEvent> =>
  Effect.gen(function* () {
    const event =
      "secretKey" in identity
        ? signPlainEvent(template, sentAt, identity.secretKey)
        : Schema.decodeUnknownSync(SignedPlainEvent)(
            yield* Effect.promise(() =>
              signExternal(identity, { ...template, created_at: sentAt }),
            ),
          );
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
