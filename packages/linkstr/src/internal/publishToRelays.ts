import { Effect } from "effect";
import type { RelayUrl } from "../domain/primitives";
import type {
  NostrTransportService,
  RelayPublishResult,
} from "../services/NostrTransport";
import type { SignedPlainEvent, SignedWrapEvent } from "./nostrEvent";

/** Resolves with every relay's outcome; runs `onAccepted` once, when the first relay accepts. */
export const publishToRelays = (
  transport: NostrTransportService,
  relays: ReadonlyArray<RelayUrl>,
  event: SignedWrapEvent | SignedPlainEvent,
  onAccepted?: Effect.Effect<void>,
): Effect.Effect<ReadonlyArray<RelayPublishResult>> => {
  if (!onAccepted) return transport.publish(relays, event);
  let accepted = false;
  return Effect.forEach(
    relays,
    (relay) =>
      Effect.tap(transport.publish([relay], event), (results) => {
        if (accepted || !results.some((result) => result.accepted))
          return Effect.void;
        accepted = true;
        return onAccepted;
      }),
    { concurrency: "unbounded" },
  ).pipe(Effect.map((results) => results.flat()));
};
