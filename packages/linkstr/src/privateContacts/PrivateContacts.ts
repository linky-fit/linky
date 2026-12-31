import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Context, Effect, Layer, Schema, Semaphore } from "effect";
import { decrypt as legacyDecrypt } from "nostr-tools/nip04";
import { decrypt, encrypt } from "nostr-tools/nip44";
import { SignerUnavailable, SomeRelaysUnanswered } from "../domain/errors";
import { isPubkey, type Pubkey, type UnixSeconds } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { inspectPlainOperation } from "../internal/inspectPlainOperation";
import {
  firstTagValue,
  NostrTags,
  type SignedPlainEvent,
} from "../internal/nostrEvent";
import { publishPlainEvent, replacementDate } from "../internal/plainDelivery";
import { fetchRawEvents, toPlainEvents } from "../internal/plainFetch";
import { mayBeNip44Payload, nip44ConversationKey } from "../internal/secp256k1";
import {
  additionalWriteRelays,
  allowedPeerRelay,
  newest,
  RELAY_LIST_KIND,
} from "../relayLists/peer";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";

const FOLLOW_LIST = 3;
const FOLLOW_SET = 30000;
const decodeTags = Schema.decodeUnknownSync(Schema.fromJsonString(NostrTags));
// 500 plain p tags pad to 40 KiB in NIP-44, below a 64 KiB relay limit after base64.
const PER_SET = 500;

export class ContactSetConflict extends Schema.TaggedError<ContactSetConflict>()(
  "ContactSetConflict",
  { reason: Schema.Literals(["unreadable", "public members", "too large"]) },
) {}

export interface NostrContact {
  readonly pubkey: Pubkey;
  readonly petname?: string;
  readonly list: string | null;
}

const latestSets = (events: readonly SignedPlainEvent[]) => {
  const sets = new Map<string, SignedPlainEvent>();
  for (const event of events) {
    if (event.kind !== FOLLOW_SET) continue;
    const d = firstTagValue(event.tags, "d") ?? "";
    const old = sets.get(d);
    if (
      !old ||
      event.created_at > old.created_at ||
      (event.created_at === old.created_at && event.id < old.id)
    )
      sets.set(d, event);
  }
  return sets;
};

/** The user's NIP-02 follows and NIP-51 follow sets. Only the private address book is writable. */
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
      const owner = identity.pubkey;
      const relays = [
        ...new Set([...relayPolicy.readRelays, ...relayPolicy.writeRelays]),
      ];
      const publications = Semaphore.makeUnsafe(1);
      let publishedAt: UnixSeconds | undefined;
      const read = (kinds: number[], sources = relays) =>
        fetchRawEvents(
          transport,
          sources,
          { authors: [owner], kinds },
          { perRelayTimeout: "4 seconds" },
        ).pipe(
          Effect.map(({ events, failures }) => ({
            events: toPlainEvents(events).filter((e) => e.pubkey === owner),
            failures,
          })),
        );
      const key =
        "secretKey" in identity
          ? nip44ConversationKey(identity.secretKey, owner)
          : null;
      const privateTags = ({ content }: SignedPlainEvent) =>
        Effect.promise(async () => {
          if (!content) return [];
          try {
            if ("decrypt" in identity)
              return mayBeNip44Payload(content)
                ? decodeTags(await identity.decrypt(owner, content))
                : null;
            return decodeTags(
              content.includes("?iv=")
                ? legacyDecrypt(identity.secretKey, owner, content)
                : decrypt(content, key!),
            );
          } catch {
            return null;
          }
        });
      const encryptTags = (plaintext: string) =>
        "encrypt" in identity
          ? Effect.tryPromise({
              try: () => identity.encrypt(owner, plaintext),
              catch: () => new SignerUnavailable({}),
            })
          : Effect.sync(() => encrypt(plaintext, key!));

      const fetch = () =>
        Effect.gen(function* () {
          const { events } = yield* read([
            FOLLOW_LIST,
            FOLLOW_SET,
            RELAY_LIST_KIND,
          ]);
          const extra = additionalWriteRelays(
            newest(events, RELAY_LIST_KIND),
            relays,
          ).filter(allowedPeerRelay(relayPolicy));
          if (extra.length) {
            const more = yield* read([FOLLOW_LIST, FOLLOW_SET], extra).pipe(
              Effect.catch(() => Effect.succeed({ events: [] })),
            );
            events.push(...more.events);
          }
          const found = new Map<Pubkey, NostrContact>();
          const add = (tags: NostrTags, list: string | null) => {
            for (const [type, p, , petname] of tags) {
              if (type !== "p" || !isPubkey(p) || p === owner || found.has(p))
                continue;
              found.set(p, {
                pubkey: p,
                list,
                ...(petname?.trim() ? { petname: petname.trim() } : {}),
              });
            }
          };
          for (const [d, event] of latestSets(events)) {
            if (/^(mute|mutelists|block|blocked|blocklist)$/i.test(d)) continue;
            const tags = [
              ...event.tags,
              ...((yield* privateTags(event)) ?? []),
            ];
            add(
              tags,
              firstTagValue(tags, "title") ||
                firstTagValue(tags, "name") ||
                d ||
                null,
            );
          }
          add(newest(events, FOLLOW_LIST)?.tags ?? [], null);
          const result = Array.from(found.values());
          yield* Effect.succeed({
            result: { count: result.length },
            eventIds: events.map((e) => e.id),
          }).pipe(
            inspectPlainOperation(inspector, "privateContacts.fetch", null),
          );
          return result;
        });

      const update = (
        pubkeys: readonly Pubkey[],
        shouldRemove: (pubkey: Pubkey) => boolean,
        withdraw: boolean,
      ) =>
        publications.withPermit(
          Effect.gen(function* () {
            const { events, failures } = yield* read([FOLLOW_SET]);
            // A signer and a local key for the same identity must update the same set.
            const base = bytesToHex(
              sha256(utf8ToBytes("linky.contacts.v1:" + owner)),
            ).slice(0, 32);
            const owned = Array.from(latestSets(events)).filter(
              ([d]) =>
                d === base ||
                (d.startsWith(base + "-") &&
                  /^[1-9]\d*$/.test(d.slice(base.length + 1))),
            );
            if (failures.length && (!withdraw || !owned.length))
              return yield* new SomeRelaysUnanswered({ failures });
            const pending = new Set(pubkeys);
            const sets = new Map<
              string,
              { tags: NostrTags; members: NostrTags }
            >();
            for (const [d, event] of owned) {
              if (!publishedAt || event.created_at > publishedAt)
                publishedAt = event.created_at;
              if (withdraw) {
                sets.set(d, {
                  tags: event.tags.filter(
                    ([tag]) => tag === "d" || tag === "title",
                  ),
                  members: [],
                });
                continue;
              }
              if (event.tags.some(([tag]) => tag === "p"))
                return yield* new ContactSetConflict({
                  reason: "public members",
                });
              const tags = yield* privateTags(event);
              if (!tags)
                return yield* new ContactSetConflict({ reason: "unreadable" });
              const members = tags.filter(([tag, p]) => {
                if (tag !== "p" || !isPubkey(p)) return true;
                return pending.delete(p) || !shouldRemove(p);
              });
              sets.set(d, { tags: event.tags, members });
            }
            let index = 0;
            for (const p of pending) {
              let d = index ? base + "-" + index : base;
              while ((sets.get(d)?.members.length ?? 0) >= PER_SET)
                d = base + "-" + ++index;
              let set = sets.get(d);
              if (!set) {
                set = {
                  tags: [
                    ["d", d],
                    ["title", index ? "Contacts " + (index + 1) : "Contacts"],
                  ],
                  members: [],
                };
                sets.set(d, set);
              }
              set.members.push(["p", p]);
            }
            const sentAt = yield* replacementDate(publishedAt);
            const drafts = [];
            for (const { tags, members } of sets.values()) {
              const plaintext = JSON.stringify(members);
              if (utf8ToBytes(plaintext).length > 40960)
                return yield* new ContactSetConflict({ reason: "too large" });
              const content = yield* encryptTags(plaintext);
              if (!mayBeNip44Payload(content))
                return yield* new SignerUnavailable({});
              drafts.push({ kind: FOLLOW_SET, tags, content });
            }
            const receipts = yield* Effect.forEach(
              drafts,
              (draft) =>
                publishPlainEvent(context, draft, sentAt, () => {
                  publishedAt = sentAt;
                }),
              { concurrency: key ? 4 : 1 },
            );
            return {
              result: receipts,
              eventIds: receipts.map((r) => r.eventId),
            };
          }).pipe(
            inspectPlainOperation(inspector, "privateContacts.publish", {
              count: pubkeys.length,
              withdraw,
            }),
          ),
        );
      return {
        fetch,
        publish: (
          pubkeys: readonly Pubkey[],
          shouldRemove: (pubkey: Pubkey) => boolean = () => false,
        ) => update(pubkeys, shouldRemove, false),
        withdraw: () => update([], () => true, true),
      } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
