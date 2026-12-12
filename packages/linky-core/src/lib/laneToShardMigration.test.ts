import * as Evolu from "@evolu/common";
import type { LegacyTokenRow } from "@linky-fit/linkshu";
import {
  activeNostrIdentityId,
  createId,
  createLinkyStore,
  directConversationIdFor,
  linkyTableColumns,
  makeInMemoryShardDb,
  type LinkyDbSchema,
  type Mutation,
  NonEmptyString,
  NonEmptyString100,
  NonEmptyString1000,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type {
  CashuTokenRow,
  LegacyContactRow,
  NostrIdentityRow,
  NostrMessageRow,
  NostrReactionRow,
  OwnerMetaRow,
  TransactionRow,
} from "./legacyLaneQueries";
import {
  readLegacyLaneIndexes,
  runLaneToShardMigration,
  type LegacyLaneSnapshot,
} from "./laneToShardMigration";

const mkOwner = (seed: number) =>
  Evolu.createAppOwner(
    Evolu.OwnerSecret.orThrow(new Uint8Array(32).fill(seed)),
  );
const appOwner = mkOwner(1);
const laneA = mkOwner(2);
const laneB = mkOwner(3);
const foreign = mkOwner(9);
const iso = (sec: number) =>
  Evolu.DateIso.orThrow(new Date(sec * 1000).toISOString());
const sys = (o: Evolu.AppOwner, sec: number) => ({
  ownerId: o.id,
  createdAt: iso(sec),
  updatedAt: iso(sec),
  isDeleted: null,
});
const text = (v: string) => NonEmptyString1000.orThrow(v);
const short = (v: string) => NonEmptyString100.orThrow(v);
const pos = (v: number) => Evolu.PositiveInt.orThrow(v);

const contact = (
  o: Evolu.AppOwner,
  ov: Partial<LegacyContactRow> = {},
): LegacyContactRow => ({
  id: createId<"Contact">(),
  name: null,
  nameSetByUser: null,
  npub: null,
  lnAddress: null,
  lnAddressSetByUser: null,
  groupName: null,
  groupNamesJson: null,
  archivedAtSec: null,
  hiddenListingIdsJson: null,
  chatLastSeenAtSec: null,
  chatPeerSeenSinceSec: null,
  chatPeerSeenAtSec: null,
  ...sys(o, 100),
  ...ov,
});

const message = (
  o: Evolu.AppOwner,
  contactId: LegacyContactRow["id"],
  ov: Partial<NostrMessageRow> = {},
): NostrMessageRow => ({
  id: createId<"NostrMessage">(),
  contactId,
  direction: short("in"),
  content: NonEmptyString.orThrow("hello"),
  wrapId: text(`wrap-${Math.random()}`),
  rumorId: null,
  pubkey: null,
  createdAtSec: pos(1_700_000_000),
  clientId: null,
  status: null,
  localOnly: null,
  replyToId: null,
  replyToContent: null,
  rootMessageId: null,
  editedAtSec: null,
  editedFromId: null,
  isEdited: null,
  originalContent: null,
  ...sys(o, 110),
  ...ov,
});

const reaction = (o: Evolu.AppOwner, messageId: string): NostrReactionRow => ({
  id: createId<"NostrReaction">(),
  messageId: text(messageId),
  reactorPubkey: text("ab".repeat(32)),
  emoji: short("+"),
  createdAtSec: pos(1_700_000_001),
  wrapId: text(`wrap-${Math.random()}`),
  clientId: null,
  status: null,
  ...sys(o, 120),
});

const transaction = (
  o: Evolu.AppOwner,
  ov: Partial<TransactionRow> = {},
): TransactionRow => ({
  id: createId<"Transaction">(),
  createdAtSec: pos(1_700_000_000),
  direction: short("out"),
  status: short("ok"),
  amount: pos(21),
  fee: null,
  category: null,
  method: null,
  phase: null,
  note: null,
  detailsJson: null,
  iconKind: null,
  contactId: null,
  mint: null,
  unit: null,
  error: null,
  pendingLabel: null,
  ...sys(o, 130),
  ...ov,
});

const identity = (
  o: Evolu.AppOwner,
  nsec: string,
  sec: number,
): NostrIdentityRow => ({
  id: createId<"NostrIdentity">(),
  nsec: text(nsec),
  npub: null,
  source: short("derived"),
  switchedAtSec: null,
  ...sys(o, sec),
});

const token = (
  o: Evolu.AppOwner,
  tokenText: string,
  ov: Partial<CashuTokenRow> = {},
): CashuTokenRow => ({
  id: createId<"CashuToken">(),
  token: NonEmptyString.orThrow(tokenText),
  originalTokenText: null,
  rawToken: null,
  mint: null,
  unit: null,
  amount: null,
  state: null,
  error: null,
  ...sys(o, 140),
  ...ov,
});

const ownerMeta = (
  o: Evolu.AppOwner,
  scope: string,
  value: string,
): OwnerMetaRow => ({
  id: createId<"OwnerMeta">(),
  scope: short(scope),
  value: text(value),
  ...sys(o, 150),
});

const emptySnapshot: LegacyLaneSnapshot = {
  contacts: [],
  messages: [],
  reactions: [],
  tokens: [],
  proofs: [],
  operations: [],
  transactions: [],
  identities: [],
  ownerMeta: [],
};

const setup = (dbOptions: { readonly holdSync?: boolean } = {}) => {
  const db = makeInMemoryShardDb<LinkyDbSchema>(linkyTableColumns, dbOptions);
  const store = createLinkyStore(db, appOwner);
  const ingestLegacyTokens = vi.fn<
    (rows: ReadonlyArray<LegacyTokenRow>) => Promise<void>
  >(() => Promise.resolve());
  const run = (
    snapshot: Partial<LegacyLaneSnapshot>,
    legacyOwnerIds: ReadonlySet<string> = new Set([
      appOwner.id,
      laneA.id,
      laneB.id,
    ]),
    alreadyIngested = false,
  ) =>
    runLaneToShardMigration({
      store,
      snapshot: { ...emptySnapshot, ...snapshot },
      legacyOwnerIds,
      ingestLegacyTokens,
      alreadyIngested,
    });
  const rows = <T extends "contact" | "conversation" | "message" | "reaction">(
    scope: "contacts" | "messages",
    table: T,
  ) => Effect.runSync(store.rows(scope, table));
  return { db, store, ingestLegacyTokens, run, rows };
};

describe("runLaneToShardMigration", () => {
  it("keeps archive on contact and moves chat state to conversation", async () => {
    const { run, store } = setup();
    const chatted = contact(laneA, {
      name: text("Alice"),
      chatLastSeenAtSec: pos(1_700_000_050),
      archivedAtSec: pos(1_700_000_060),
    });
    const quiet = contact(laneB, { name: text("Bob") });
    const messaged = contact(laneB, { name: text("Carol") });
    const report = await run({
      contacts: [chatted, quiet, messaged],
      messages: [message(laneA, messaged.id)],
    });

    const contacts = Effect.runSync(store.rows("contacts", "contact"));
    expect(contacts.map((r) => r.name).sort()).toEqual([
      "Alice",
      "Bob",
      "Carol",
    ]);
    expect(Object.keys(contacts[0] ?? {})).not.toContain("chatLastSeenAtSec");
    expect(contacts.find((r) => r.id === chatted.id)?.archivedAtSec).toBe(
      1_700_000_060,
    );

    const convs = Effect.runSync(store.rows("messages", "conversation"));
    expect(convs).toHaveLength(2);
    expect(
      convs.find((r) => r.id === directConversationIdFor(chatted.id)),
    ).toMatchObject({
      kind: "direct",
      contactId: chatted.id,
      lastSeenAtSec: 1_700_000_050,
      archivedAtSec: 1_700_000_060,
    });
    expect(
      convs.find((r) => r.id === directConversationIdFor(messaged.id)),
    ).toMatchObject({ contactId: messaged.id, lastSeenAtSec: null });
    expect(report.counts).toContainEqual({
      scope: "messages",
      table: "conversation",
      ingested: 2,
      skipped: 0,
    });
  });

  it("points messages/reactions at conversation and drops orphan reactions", async () => {
    const { run, rows } = setup();
    const peer = contact(laneA);
    const first = message(laneA, peer.id, { rumorId: text("rumor-1") });
    const report = await run({
      contacts: [peer],
      messages: [first],
      reactions: [reaction(laneB, "rumor-1"), reaction(laneB, "rumor-missing")],
    });
    const [stored] = rows("messages", "message");
    expect(stored).toMatchObject({
      id: first.id,
      conversationId: directConversationIdFor(peer.id),
      content: "hello",
    });
    expect(Object.keys(stored ?? {})).not.toContain("contactId");
    expect(rows("messages", "reaction")).toHaveLength(1);
    expect(rows("messages", "reaction")[0]?.conversationId).toBe(
      directConversationIdFor(peer.id),
    );
    expect(report.counts).toContainEqual({
      scope: "messages",
      table: "reaction",
      ingested: 1,
      skipped: 1,
    });
  });

  it("ignores foreign owners and coalesces copies across lanes", async () => {
    const { run, rows } = setup();
    const id = createId<"Contact">();
    const full = contact(laneA, {
      id,
      name: text("Old name"),
      npub: text("npub1full"),
    });
    const phantom = contact(laneB, {
      id,
      name: text("New name"),
      ...sys(laneB, 200),
    });
    await run({ contacts: [phantom, full, contact(foreign)] });
    const stored = rows("contacts", "contact");
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ name: "New name", npub: "npub1full" });
  });

  it("fills method from legacy category, picks newest identity, and hands tokens to linkshu", async () => {
    const { run, store, ingestLegacyTokens } = setup();
    const report = await run({
      transactions: [
        transaction(laneA, { category: short("contacts") }),
        transaction(laneA, {
          category: short("lightning"),
          phase: short("melt"),
        }),
        transaction(laneA, { method: short("cashu_receive") }),
      ],
      identities: [
        identity(laneA, "nsec1older", 100),
        identity(laneB, "nsec1newest", 300),
        identity(appOwner, "nsec1middle", 200),
      ],
      tokens: [
        token(laneA, "cashuAfixture", { state: short("accepted") }),
        token(laneA, "cashuAdeleted", { isDeleted: 1 }),
      ],
    });
    const txs = Effect.runSync(store.rows("transactions", "transaction"));
    expect(txs.map((r) => r.method).sort()).toEqual([
      "cashu_chat",
      "cashu_receive",
      "lightning_invoice",
    ]);
    for (const r of txs) {
      expect(Object.keys(r)).not.toContain("category");
      expect(Object.keys(r)).not.toContain("phase");
    }
    const ids = Effect.runSync(store.rows("identity", "nostrIdentity"));
    expect(ids).toHaveLength(1);
    expect(ids[0]).toMatchObject({
      id: activeNostrIdentityId,
      nsec: "nsec1newest",
    });
    expect(ingestLegacyTokens).toHaveBeenCalledTimes(1);
    expect(
      ingestLegacyTokens.mock.calls[0]?.[0].map((r) => r.tokenText),
    ).toEqual(["cashuAfixture"]);
    expect(report.counts).toContainEqual({
      scope: "cashu",
      table: "cashuToken",
      ingested: 1,
      skipped: 1,
    });
  });

  it("is idempotent and waits for hydration before comparing rows", async () => {
    const { db, run, store } = setup({ holdSync: true });
    const written: Array<Mutation> = [];
    const mutate = db.mutate;
    vi.spyOn(db, "mutate").mockImplementation((m) => {
      written.push(...m);
      return mutate(m);
    });
    const peer = contact(laneA, { name: text("Alice") });
    const migration = run({ contacts: [peer] });
    await new Promise((r) => setTimeout(r));
    expect(written).toEqual([]);

    await Effect.runPromise(
      db.mutate([
        {
          kind: "upsert",
          table: "contact",
          owner: store.shardOwner("contacts", 0),
          row: { id: peer.id, name: text("Alice Edited") },
        },
      ]),
    );
    for (const o of Effect.runSync(store.syncOwners())) db.finishSync(o.id);
    const report = await migration;
    expect(report.counts.find((c) => c.table === "contact")?.ingested).toBe(0);
    expect(
      Effect.runSync(store.rows("contacts", "contact")).map((r) => r.name),
    ).toEqual(["Alice Edited"]);

    const second = await run({ contacts: [peer] });
    expect(second.counts.find((c) => c.table === "contact")?.ingested).toBe(0);
  });

  it("leaves rotated pointers alone on fresh device before sync", async () => {
    const migrated = setup();
    for (let i = 0; i < 3; i += 1)
      await Effect.runPromise(migrated.store.rotate("contacts"));
    const fresh = setup();
    const written: Array<Mutation> = [];
    const mutate = fresh.db.mutate;
    vi.spyOn(fresh.db, "mutate").mockImplementation((m) => {
      written.push(...m);
      return mutate(m);
    });
    await fresh.run({});
    await Effect.runPromise(migrated.db.mutate(written));
    expect(Effect.runSync(migrated.store.activeIndex("contacts"))).toBe(3);
    expect(written).toEqual([]);
  });

  it("re-ingests newer lane edits and preserves newer shard edits", async () => {
    const { run, store, rows } = setup();
    const peer = contact(laneA, { name: text("First") });
    await run({ contacts: [peer] });
    const laterEdit = {
      ...peer,
      name: text("Renamed"),
      updatedAt: iso((Date.now() + 20) / 1000),
    };
    await run({ contacts: [laterEdit] });
    expect(rows("contacts", "contact")[0]?.name).toBe("Renamed");

    await new Promise((r) => setTimeout(r, 50));
    await Effect.runPromise(
      store.update("contacts", "contact", peer.id, {
        name: text("Edited on shard"),
      }),
    );
    await run({ contacts: [laterEdit] });
    expect(rows("contacts", "contact")[0]?.name).toBe("Edited on shard");
  });

  it("skips forgettable scopes when alreadyIngested is true", async () => {
    const { run, store, rows } = setup();
    for (let i = 0; i < 4; i += 1) {
      await Effect.runPromise(store.rotate("messages"));
      await Effect.runPromise(store.rotate("transactions"));
    }
    const peer = contact(laneA);
    const snapshot = {
      contacts: [peer],
      messages: Array.from({ length: 200 }, () => message(laneA, peer.id)),
      transactions: [transaction(laneA)],
    };
    const owners = new Set([appOwner.id, laneA.id, laneB.id]);

    await run(snapshot, owners, true);
    expect(rows("messages", "message")).toEqual([]);
    expect(rows("messages", "conversation")).toEqual([]);
    expect(Effect.runSync(store.rows("transactions", "transaction"))).toEqual(
      [],
    );
    expect(Effect.runSync(store.activeIndex("messages"))).toBe(4);
    expect(rows("contacts", "contact").map((r) => r.id)).toEqual([peer.id]);

    await run(snapshot, owners);
    expect(rows("messages", "message")).toHaveLength(200);
    expect(Effect.runSync(store.activeIndex("messages"))).toBe(5);
  });
});

describe("readLegacyLaneIndexes", () => {
  it("reads synced pointers of meta owner and ignores others", () => {
    expect(
      readLegacyLaneIndexes(
        [
          ownerMeta(appOwner, "contacts", JSON.stringify({ index: 2 })),
          ownerMeta(appOwner, "cashu", "cashu-1"),
          ownerMeta(appOwner, "messages", JSON.stringify({ index: 1 })),
          ownerMeta(laneA, "transactions", JSON.stringify({ index: 7 })),
        ],
        appOwner.id,
      ),
    ).toEqual({ contacts: 2, cashu: 1, messages: 1, transactions: 0 });
  });
});
