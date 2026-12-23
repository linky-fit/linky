import { Effect } from "effect";
import { UnixSeconds } from "../domain/primitives";
import { PlainEventReceipt } from "../domain/delivery";
import {
  publishPlainEvent,
  type PlainDeliveryContext,
} from "../internal/plainDelivery";
import { fetchPlainEvents } from "../internal/plainFetch";
import { nowSeconds } from "../internal/time";
import {
  chunkDTag,
  emptyListingsChunks,
  listingsChunk,
  LISTINGS_KIND,
} from "../listings/codec";
import { PROFILE_KIND } from "./codec";

export const withdrawProfileAndListings = (context: PlainDeliveryContext) =>
  Effect.gen(function* () {
    const { identity, relayPolicy, transport } = context;
    const kinds = [PROFILE_KIND, LISTINGS_KIND];
    const previous = yield* Effect.forEach(
      kinds,
      (kind) =>
        fetchPlainEvents(
          transport,
          relayPolicy.writeRelays,
          {
            authors: [identity.pubkey],
            kinds: [kind],
          },
          { perRelayTimeout: "3 seconds" },
        ).pipe(Effect.catch(() => Effect.succeed([]))),
      { concurrency: "unbounded" },
    );
    const ids = new Set<string>();
    const chunks = new Set([0]);
    let through = yield* nowSeconds;
    for (const event of previous.flat()) {
      if (event.pubkey !== identity.pubkey) continue;
      if (event.kind === LISTINGS_KIND) {
        const chunk = listingsChunk(event);
        if (chunk === null) continue;
        chunks.add(chunk);
      } else if (event.kind !== PROFILE_KIND) continue;
      ids.add(event.id);
      if (event.created_at > through) through = event.created_at;
    }

    // NIP-09 covers versions through the request's date. Keep the empty replacements newer.
    const sentAt = UnixSeconds.make(through + 1);
    const request = {
      kind: 5,
      content: "",
      tags: [
        ["a", `${PROFILE_KIND}:${identity.pubkey}:`],
        ...Array.from(chunks, (chunk) => [
          "a",
          `${LISTINGS_KIND}:${identity.pubkey}:${chunkDTag(chunk)}`,
        ]),
        ...Array.from(ids, (id) => ["e", id]),
        ...kinds.map((kind) => ["k", String(kind)]),
      ],
    };
    const receipts = yield* Effect.forEach(
      [
        request,
        { kind: PROFILE_KIND, content: "{}", tags: [] },
        ...emptyListingsChunks(chunks),
      ],
      (template) =>
        publishPlainEvent(
          context,
          template,
          template.kind === request.kind ? through : sentAt,
        ).pipe(
          Effect.catch((error) => Effect.succeed(new PlainEventReceipt(error))),
        ),
      { concurrency: "unbounded" },
    );
    return { result: receipts, eventIds: receipts.map((r) => r.eventId) };
  });
