import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import { Effect, Option, Result, Schema, Struct } from "effect";
import { decrypt, encrypt, v2 } from "nostr-tools/nip44";
import { nip44ConversationKey } from "../internal/secp256k1";
import type { NostrSecretKey, Pubkey } from "../domain/primitives";
import { firstTagValue, tagsNamed } from "../internal/nostrEvent";
import type { NostrTags, SignedPlainEvent } from "../internal/nostrEvent";
import type { PlainEventTemplate } from "../internal/plainEvent";
import {
  ContactReport,
  emptyListingsDocument,
  Listing,
  ListingsDocument,
} from "./domain";
import type { ListingsDraft } from "./domain";
import type { ListingsDropReason } from "./events";

/** Linky listings: an addressable event whose content only the author's chosen contacts can read. */
export const LISTINGS_KIND = 34133;
export const LISTINGS_D_TAG = "listings";
export const LISTINGS_VALUE = "listings";
/** `["slot", <slot id>, <content key wrapped for one recipient>, <audience keys wrapped for them, on every slot when the event has parts>]`. */
export const LISTINGS_SLOT_TAG = "slot";
/** `["part", <listings of one audience, under that audience's key>]`, in audience order. */
export const LISTINGS_PART_TAG = "part";

const SLOT_ID_PREFIX = new TextEncoder().encode("linky/listings/slot/v1:");
const SLOT_ID_HEX_LENGTH = 32;
const CONTENT_KEY_HEX = /^[0-9a-f]{64}$/;

const concat = (left: Uint8Array, right: Uint8Array): Uint8Array => {
  const out = new Uint8Array(left.length + right.length);
  out.set(left);
  out.set(right, left.length);
  return out;
};

/**
 * Both parties derive the slot id from their NIP-44 conversation key, so a
 * reader finds their slot without trial decryption and nobody else can tell
 * which pubkey a slot is for.
 */
export const listingsSlotId = (conversationKey: Uint8Array): string =>
  bytesToHex(sha256(concat(SLOT_ID_PREFIX, conversationKey))).slice(
    0,
    SLOT_ID_HEX_LENGTH,
  );

const decodeDocument = Schema.decodeUnknownOption(
  Schema.fromJsonString(ListingsDocument),
);
const encodeDocument = Schema.encodeSync(
  Schema.fromJsonString(ListingsDocument),
);

const Reports = Schema.fromJsonString(Schema.Array(ContactReport));
const decodeReports = Schema.decodeUnknownOption(Reports);
const encodeReports = Schema.encodeSync(Reports);

const PartListings = Schema.fromJsonString(Schema.Array(Listing));
const encodePart = Schema.encodeSync(PartListings);
const decodePart = Schema.decodeUnknownOption(PartListings);

/** `[[<part index>, <part key hex>], …]`: the parts one reader may open. */
const PartKeys = Schema.fromJsonString(
  Schema.Array(Schema.Tuple([Schema.Int, Schema.String])),
);
const encodePartKeys = Schema.encodeSync(PartKeys);
const decodePartKeys = Schema.decodeUnknownOption(PartKeys);

/** `["chunks", <count>]` on every event of a publish split into more than one. */
export const LISTINGS_CHUNKS_TAG = "chunks";
/** Under the 64 KiB message cap common relays set, with room for the `EVENT` envelope, id, pubkey and signature. */
export const LISTINGS_MAX_EVENT_BYTES = 60_000;
const SIGNED_EVENT_OVERHEAD_BYTES = 500;

/** The chunk of a publish split into `chunks` that carries the slot `slotId`. */
export const listingsChunkOf = (slotId: string, chunks: number): number =>
  Number.parseInt(slotId.slice(0, 8), 16) % chunks;

export const chunkDTag = (chunk: number): string =>
  chunk === 0 ? LISTINGS_D_TAG : `${LISTINGS_D_TAG}:${chunk}`;

const chunkTags = (chunk: number, chunks: number): NostrTags => [
  ["d", chunkDTag(chunk)],
  ["linky", LISTINGS_VALUE],
  ...(chunks > 1 ? [[LISTINGS_CHUNKS_TAG, String(chunks)]] : []),
];

// The base document alone must withdraw every slot, even if a higher chunk never arrives.
export const emptyListingsChunks = (
  chunks: ReadonlySet<number>,
): PlainEventTemplate[] => {
  const content = encrypt(
    encodeDocument(emptyListingsDocument),
    randomBytes(32),
  );
  return Array.from(chunks, (chunk) => ({
    kind: LISTINGS_KIND,
    tags: chunkTags(chunk, chunk + 1),
    content,
  }));
};

const chunkTemplates = (
  slots: ReadonlyArray<NostrTags[number]>,
  parts: NostrTags,
  content: string,
  chunks: number,
): Array<PlainEventTemplate> =>
  Array.from({ length: chunks }, (_, chunk) => ({
    kind: LISTINGS_KIND,
    tags: [
      ...chunkTags(chunk, chunks),
      ...parts,
      ...slots.filter(
        (slot) => listingsChunkOf(slot[1] ?? "", chunks) === chunk,
      ),
    ],
    content,
  }));

/** Kept free beside the content and the parts, for the slots of a chunk. */
const SLOTS_ROOM_BYTES = 12_000;

/**
 * The room to keep free for the slots of a chunk: `SLOTS_ROOM_BYTES`, or more
 * when no split over a chunk count the encoder may reach keeps the fullest
 * chunk's slots under that. The lightest split fits once the content and the
 * parts leave this much room, so the encoder stops there or sooner.
 */
const slotsRoomBytes = Effect.fnUntraced(function* (
  slots: NostrTags,
  yieldWhenBusy: Effect.Effect<void>,
) {
  const sized = slots.map((slot) => ({
    id: slot[1] ?? "",
    bytes: JSON.stringify(slot).length + 1,
  }));
  let lightest = sized.length === 0 ? 0 : Infinity;
  for (
    let chunks = 1;
    chunks <= sized.length && lightest > SLOTS_ROOM_BYTES;
    chunks++
  ) {
    const loads = Array.from({ length: chunks }, () => 0);
    for (const { id, bytes } of sized) {
      loads[listingsChunkOf(id, chunks)] += bytes;
    }
    lightest = Math.min(lightest, Math.max(...loads));
    yield* yieldWhenBusy;
  }
  return Math.max(SLOTS_ROOM_BYTES, lightest);
});

const utf8 = new TextEncoder();

/** The length of `plaintext` as a NIP-44 v2 payload: base64 of version, nonce, length prefix, padded text and MAC. */
export const encryptedLength = (plaintext: string): number => {
  const bytes = utf8.encode(plaintext).length;
  const prefix = bytes > 0xffff ? 6 : 2;
  const payload = 1 + 32 + prefix + v2.utils.calcPaddedLen(bytes) + 32;
  return 4 * Math.ceil(payload / 3);
};

/**
 * The document with as many of its passed-on listings, first ones first, as
 * leave every chunk `reservedBytes` for its parts and slots; the author's own
 * listings are never cut, so passing listings on cannot keep them from the
 * relays.
 */
const withinBudget = Effect.fnUntraced(function* (
  document: ListingsDocument,
  reservedBytes: number,
  yieldWhenBusy: Effect.Effect<void>,
) {
  const passedOn = document.passedOn ?? [];
  const keeping = (count: number) =>
    new ListingsDocument({
      ...document,
      passedOn: passedOn.slice(0, count),
    });
  const fits = (count: number) =>
    encryptedLength(encodeDocument(keeping(count))) +
      reservedBytes +
      SIGNED_EVENT_OVERHEAD_BYTES <=
    LISTINGS_MAX_EVENT_BYTES;
  if (passedOn.length === 0 || fits(passedOn.length)) return document;
  let low = 0;
  let high = passedOn.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
    yield* yieldWhenBusy;
  }
  return low === 0 ? withoutPassedOn(document) : keeping(low);
});

const withoutPassedOn = (document: ListingsDocument): ListingsDocument =>
  new ListingsDocument(Struct.omit(document, ["passedOn"]));

const fitsRelays = (template: PlainEventTemplate): boolean =>
  JSON.stringify(template).length + SIGNED_EVENT_OVERHEAD_BYTES <=
  LISTINGS_MAX_EVENT_BYTES;

/**
 * The events of one publish: the document under a fresh random content key,
 * and that key wrapped once per recipient under the pairwise conversation key.
 * A recipient dropped from `recipients` cannot read the next version, because
 * the key is new every time. Each audience's listings travel as a part under
 * a fresh key of its own, which only the slots of its recipients carry, so a
 * reader on a release without parts reads the document alone. Passed-on
 * listings beyond what leaves room for the slots are left out, last first.
 * The slots are
 * split over as few chunks as keep every event under
 * `LISTINGS_MAX_EVENT_BYTES`; each chunk carries the whole document and every
 * part and must be published, empty ones included, with one `created_at`.
 * `yieldWhenBusy` runs between the slots, before and after encrypting the
 * document, and between the splits it tries.
 */
export const encodeListingsEvents = Effect.fnUntraced(function* (
  draft: ListingsDraft,
  conversationKeyOf: (recipient: Pubkey) => Uint8Array,
  yieldWhenBusy: Effect.Effect<void> = Effect.void,
) {
  const contentKey = randomBytes(32);
  const contentKeyHex = bytesToHex(contentKey);
  const audiences = draft.audiences.filter(
    (audience) =>
      audience.listings.length > 0 && audience.recipients.length > 0,
  );
  const partKeys = audiences.map(() => bytesToHex(randomBytes(32)));
  const parts: NostrTags = audiences.map((audience, index) => [
    LISTINGS_PART_TAG,
    encrypt(encodePart(audience.listings), hexToBytes(partKeys[index] ?? "")),
  ]);
  const recipients = [...new Set(draft.recipients)];
  const readable = recipients.map((recipient) =>
    encodePartKeys(
      audiences.flatMap((audience, index) =>
        audience.recipients.includes(recipient)
          ? [[index, partKeys[index] ?? ""] as const]
          : [],
      ),
    ),
  );
  // Padded to one length, so the slots of an audience's members look like everyone else's.
  const readableLength = Math.max(0, ...readable.map((json) => json.length));
  // The shared content key also belongs to the subject of a report. Keep reports in pairwise slots.
  const reports = draft.document.reports ?? [];
  const allReports = encodeReports(reports);
  const subjects = new Set(reports.map((r) => r.author));
  const slots: Array<NostrTags[number]> = [];
  for (const [index, recipient] of recipients.entries()) {
    const conversationKey = conversationKeyOf(recipient);
    slots.push([
      LISTINGS_SLOT_TAG,
      listingsSlotId(conversationKey),
      encrypt(contentKeyHex, conversationKey),
      ...(parts.length > 0 || reports.length > 0
        ? [
            encrypt(
              (readable[index] ?? "").padEnd(readableLength),
              conversationKey,
            ),
          ]
        : []),
      ...(reports.length
        ? [
            encrypt(
              subjects.has(recipient)
                ? encodeReports(
                    reports.filter((r) => r.author !== recipient),
                  ).padEnd(allReports.length)
                : allReports,
              conversationKey,
            ),
          ]
        : []),
    ]);
    yield* yieldWhenBusy;
  }
  const emptyTemplate = chunkTemplates(
    [],
    [],
    "",
    Math.max(2, slots.length),
  ).at(-1);
  const reservedBytes =
    JSON.stringify(emptyTemplate).length +
    JSON.stringify(parts).length +
    (yield* slotsRoomBytes(slots, yieldWhenBusy));
  const document = encodeDocument(
    yield* withinBudget(
      new ListingsDocument(Struct.omit(draft.document, ["reports"])),
      reservedBytes,
      yieldWhenBusy,
    ),
  );
  yield* yieldWhenBusy;
  const content = encrypt(document, contentKey);
  yield* yieldWhenBusy;
  let templates = chunkTemplates(slots, parts, content, 1);
  for (
    let chunks = 2;
    chunks <= slots.length && !templates.every(fitsRelays);
    chunks++
  ) {
    templates = chunkTemplates(slots, parts, content, chunks);
    yield* yieldWhenBusy;
  }
  return templates;
});

const CHUNK_D_TAG = new RegExp(`^${LISTINGS_D_TAG}(?::([1-9][0-9]{0,3}))?$`);
const CHUNK_COUNT = /^[1-9][0-9]{0,3}$/;

const tryDecrypt = (payload: string, key: Uint8Array): string | null => {
  try {
    return decrypt(payload, key);
  } catch {
    return null;
  }
};

export const listingsChunk = (event: SignedPlainEvent): number | null => {
  const match = CHUNK_D_TAG.exec(firstTagValue(event.tags, "d") ?? "");
  return match ? Number(match[1] ?? "0") : null;
};

/** Which chunk of how many an event is. */
const chunkPosition = (
  event: SignedPlainEvent,
): Result.Result<
  { readonly chunk: number; readonly chunks: number },
  ListingsDropReason
> => {
  const chunk = listingsChunk(event);
  if (chunk === null) return Result.fail("other-d-tag");
  const count = firstTagValue(event.tags, LISTINGS_CHUNKS_TAG) ?? "1";
  const chunks = Number(count);
  return CHUNK_COUNT.test(count) && chunk < chunks
    ? Result.succeed({ chunk, chunks })
    : Result.fail("malformed-chunk");
};

/** The listings of the parts the reader's slot opens; a part that does not open or decode is left out. */
const audienceListings = (
  event: SignedPlainEvent,
  wrappedPartKeys: string | undefined,
  conversationKey: Uint8Array,
): ReadonlyArray<Listing> => {
  if (wrappedPartKeys === undefined) return [];
  const keys = Option.getOrNull(
    decodePartKeys(tryDecrypt(wrappedPartKeys, conversationKey) ?? ""),
  );
  if (keys === null) return [];
  const parts = tagsNamed(event.tags, LISTINGS_PART_TAG);
  return keys.flatMap(([index, keyHex]) => {
    const part = parts[index]?.[1];
    if (part === undefined || !CONTENT_KEY_HEX.test(keyHex)) return [];
    const json = tryDecrypt(part, hexToBytes(keyHex));
    return json === null ? [] : Option.getOrElse(decodePart(json), () => []);
  });
};

/** What an event shares with one reader; without `reachesReader` the document is empty because the author gave the reader no slot. */
interface ReadListings {
  readonly document: ListingsDocument;
  readonly reachesReader: boolean;
}

/**
 * The document a verified event of `LISTINGS_KIND` holds for the reader, or
 * why it holds none: its listings followed by those of the parts the reader's
 * slot opens. Only the chunk that would carry the reader's slot decides:
 * empty when the slot is not there, because the author stopped sharing with
 * the reader.
 */
export const decodeListingsEvent = (
  event: SignedPlainEvent,
  secretKey: NostrSecretKey,
): Result.Result<ReadListings, ListingsDropReason> => {
  if (event.kind !== LISTINGS_KIND) return Result.fail("unsupported-kind");
  const position = chunkPosition(event);
  if (Result.isFailure(position)) return Result.fail(position.failure);
  const { chunk, chunks } = position.success;
  const conversationKey = nip44ConversationKey(secretKey, event.pubkey);
  const slotId = listingsSlotId(conversationKey);
  if (listingsChunkOf(slotId, chunks) !== chunk) {
    return Result.fail("other-chunk");
  }
  const slot = tagsNamed(event.tags, LISTINGS_SLOT_TAG).find(
    (tag) => tag[1] === slotId,
  );
  if (slot?.[2] === undefined) {
    return Result.succeed({
      document: emptyListingsDocument,
      reachesReader: false,
    });
  }
  const contentKeyHex = tryDecrypt(slot[2], conversationKey);
  if (contentKeyHex === null || !CONTENT_KEY_HEX.test(contentKeyHex)) {
    return Result.fail("undecryptable");
  }
  const json = tryDecrypt(event.content, hexToBytes(contentKeyHex));
  if (json === null) return Result.fail("undecryptable");
  return Option.match(decodeDocument(json), {
    onNone: () => Result.fail("malformed-document"),
    onSome: (document) => {
      const reports = slot[4]
        ? Option.getOrElse(
            decodeReports(tryDecrypt(slot[4], conversationKey) ?? ""),
            () => [],
          )
        : [];
      const extra = audienceListings(event, slot[3], conversationKey);
      return Result.succeed({
        document:
          !document.reports && extra.length === 0 && reports.length === 0
            ? document
            : new ListingsDocument({
                ...Struct.omit(document, ["reports"]),
                ...(reports.length ? { reports } : {}),
                listings: [...document.listings, ...extra],
              }),
        reachesReader: true,
      });
    },
  });
};
