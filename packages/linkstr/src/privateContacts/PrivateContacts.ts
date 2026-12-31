import { Context, Effect, Layer, Semaphore } from "effect";
import { encrypt } from "nostr-tools/nip44";
import type { Pubkey, UnixSeconds } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { inspectPlainOperation } from "../internal/inspectPlainOperation";
import { firstTagValue } from "../internal/nostrEvent";
import { publishPlainEvent, replacementDate } from "../internal/plainDelivery";
import { fetchPlainEvents } from "../internal/plainFetch";
import { nip44ConversationKey } from "../internal/secp256k1";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";

const KIND = 30000;
const IDENTIFIER = "linky.contacts";
// 500 p tags pad to 40 KiB in NIP-44, under a 64 KiB relay limit after base64.
const PER_SET = 500;

const contactSets = (keys: readonly Pubkey[]) => {
  const sets = new Map([[IDENTIFIER, keys.slice(0, PER_SET)]]);
  for (let offset = PER_SET; offset < keys.length; offset += PER_SET) {
    sets.set(
      `${IDENTIFIER}:${offset / PER_SET}`,
      keys.slice(offset, offset + PER_SET),
    );
  }
  return sets;
};

/** The identity's private address book, published as NIP-51 follow sets. */
export class PrivateContacts extends Context.Service<PrivateContacts>()(
  "linkstr/PrivateContacts",
  {
    make: Effect.gen(function* () {
      const context = {
        identity: yield* LinkstrIdentity,
        transport: yield* NostrTransport,
        relayPolicy: yield* RelayPolicy,
      };
      const inspector = yield* Inspector.orNoop;
      const { identity, transport, relayPolicy } = context;
      const publications = Semaphore.makeUnsafe(1);
      let publishedAt: UnixSeconds | undefined;

      /** Replace the entire set. An empty array withdraws all known members. */
      const publish = (pubkeys: ReadonlyArray<Pubkey>) =>
        publications.withPermit(
          Effect.gen(function* () {
            const sets = contactSets(pubkeys);
            // A different device may have published more sets. Empty the ones no longer needed.
            const previous = yield* fetchPlainEvents(
              transport,
              relayPolicy.writeRelays,
              { authors: [identity.pubkey], kinds: [KIND] },
              { perRelayTimeout: "3 seconds" },
            ).pipe(Effect.catch(() => Effect.succeed([])));
            for (const event of previous) {
              if (event.pubkey !== identity.pubkey || event.kind !== KIND)
                continue;
              const name = firstTagValue(event.tags, "d");
              if (!name || !/^linky\.contacts(?::[1-9]\d*)?$/.test(name))
                continue;
              if (!sets.has(name)) sets.set(name, []);
              if (!publishedAt || event.created_at > publishedAt)
                publishedAt = event.created_at;
            }
            const sentAt = yield* replacementDate(publishedAt);
            publishedAt = sentAt;
            const key = nip44ConversationKey(
              identity.secretKey,
              identity.pubkey,
            );
            const receipts = yield* Effect.forEach(
              sets,
              ([name, members]) =>
                publishPlainEvent(
                  context,
                  {
                    kind: KIND,
                    tags: [["d", name]],
                    content: encrypt(
                      JSON.stringify(members.map((p) => ["p", p])),
                      key,
                    ),
                  },
                  sentAt,
                ),
              { concurrency: 4 },
            );
            return {
              result: receipts,
              eventIds: receipts.map((r) => r.eventId),
            };
          }).pipe(
            inspectPlainOperation(inspector, "privateContacts.publish", {
              count: pubkeys.length,
            }),
          ),
        );
      return { publish } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
