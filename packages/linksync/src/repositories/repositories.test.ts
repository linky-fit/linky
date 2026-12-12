import { PositiveInt, type Owner } from "@evolu/common";
import * as D from "@linky-fit/domain";
import * as S from "@linky-fit/linkshu";
import { Pubkey, RumorId } from "@linky-fit/linkstr";
import { Effect, References, Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import * as C from "../core";
import * as M from "../model";
import { messageContentColumns } from "../model/schema";
import * as H from "../testing/helpers";
import * as R from "./index";

const { run, runNow, tick } = H;
const s = D.NonEmptyString.orThrow;
const s100 = D.NonEmptyString100.orThrow;
const s1k = D.NonEmptyString1000.orThrow;
const proof = (
  secret: string,
  state: S.NewProof["state"] = "available",
  ov: Partial<{ keysetId: string; mint: string; operationId: string }> = {},
) =>
  Schema.decodeUnknownSync(S.NewProof)({
    mint: "https://mint.example",
    unit: "sat",
    keysetId: "00ab",
    amount: 8,
    secret,
    C: "02ab",
    dleq: null,
    state,
    operationId: null,
    ...ov,
  });
const toCols = (p: S.NewProof) => ({
  mint: p.mint,
  unit: p.unit,
  keysetId: p.keysetId,
  amount: p.amount,
  secret: p.secret,
  c: p.C,
  state: p.state,
});
const opNulls = Object.fromEntries(
  "keysetId,feeReserve,inputsTotal,quoteId,invoice,sourceMint,counter,locked,expiresAt,tokenText,error"
    .split(",")
    .map((k) => [k, null]),
);
const makeOp = (ov: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(S.NewOperation)({
    ...opNulls,
    kind: "send",
    status: "issued",
    mint: "https://mint.example",
    unit: "sat",
    amount: 8,
    createdAt: 1_700_000_000,
    ...ov,
  });

describe("repositories", () => {
  it("handles pointer failure, insertIfAbsent/removeIfAbsent, booleans, conversations, settings, recurring, tx ids, and unknown senders", () => {
    const db0 = C.makeInMemoryShardDb<M.LinkyDbSchema>(M.linkyTableColumns);
    const st0 = M.createLinkyStore(
      {
        ...db0,
        mutate: (ms) =>
          ms.some((m) => m.table === "shardPointer")
            ? Effect.fail(
                new C.ShardDbError({ table: "shardPointer", message: "no" }),
              )
            : db0.mutate(ms),
      },
      H.testAppOwner(),
    );
    const c0 = R.tableRepository(st0, "contacts", "contact");
    for (let i = 0; i < 230; i++)
      runNow(
        c0
          .insert({ id: D.createId<"Contact">(), name: s1k(`c${i}`) })
          .pipe(Effect.provideService(References.MinimumLogLevel, "None")),
      );
    expect([
      runNow(c0.all).length,
      runNow(st0.activeIndex("contacts")),
    ]).toEqual([230, 0]);

    const sent: C.Mutation[] = [];
    const { db, appOwner } = H.linkyStore();
    const store = M.createLinkyStore(
      { ...db, mutate: (ms) => (sent.push(...ms), db.mutate(ms)) },
      appOwner,
    );
    const msgs = R.tableRepository(store, "messages", "message");
    const rid = RumorId.make("ab".repeat(32));
    const mid = M.nostrMessageIdFor(rid);
    const msg = (content: string) => ({
      id: mid,
      conversationId: M.directConversationIdFor(D.createId<"Contact">()),
      direction: s100("in"),
      content: s(content),
      wrapId: s1k(rid),
      createdAtSec: PositiveInt.orThrow(1),
    });
    expect(runNow(msgs.insertIfAbsent(msg("hi")))).toBe(true);
    expect(sent.find((m) => m.table === "message")?.row).not.toHaveProperty(
      "isDeleted",
    );
    runNow(msgs.update(mid, { content: s("hi, edited") }));
    expect(runNow(msgs.insertIfAbsent(msg("hi")))).toBe(false);
    expect(runNow(msgs.all).map((r) => r.content)).toEqual(["hi, edited"]);
    runNow(msgs.remove(mid));
    expect([runNow(msgs.insertIfAbsent(msg("hi"))), runNow(msgs.all)]).toEqual([
      false,
      [],
    ]);

    const pk = "ef".repeat(32);
    const wid = "cd".repeat(32);
    const rxId = M.nostrReactionIdFor(RumorId.make(wid), Pubkey.make(pk));
    const rx = R.tableRepository(store, "messages", "reaction");
    expect(
      runNow(
        rx.removeIfAbsent({
          id: rxId,
          reactorPubkey: s1k(pk),
          wrapId: s1k(wid),
        }),
      ),
    ).toBe(true);
    expect(
      runNow(
        rx.insertIfAbsent({
          id: rxId,
          conversationId: M.directConversationIdFor(D.createId<"Contact">()),
          messageId: s1k("ab".repeat(32)),
          reactorPubkey: s1k(pk),
          emoji: s100("👍"),
          createdAtSec: PositiveInt.orThrow(1),
          wrapId: s1k(wid),
        }),
      ),
    ).toBe(false);
    expect(runNow(rx.all)).toEqual([]);
    expect(runNow(store.copies("messages", "reaction"))).toMatchObject([
      { id: rxId, isDeleted: 1, messageId: null },
    ]);

    const contacts = R.domainTableRepository(store, "contacts", "contact");
    const cid = D.createId<"Contact">();
    runNow(
      contacts.insert({
        id: cid,
        name: "Alice",
        nameSetByUser: true,
        lnAddressSetByUser: false,
      }),
    );
    expect(runNow(db.readTable("contact"))[0]).toMatchObject({
      nameSetByUser: 1,
      lnAddressSetByUser: 0,
      archivedAtSec: null,
    });
    const rec = runNow(contacts.byId(cid));
    expect(rec).toMatchObject({
      id: cid,
      name: "Alice",
      nameSetByUser: true,
      lnAddressSetByUser: false,
      archivedAtSec: null,
    });
    expect(rec).not.toHaveProperty("isDeleted");
    runNow(contacts.update(cid, { nameSetByUser: null }));
    expect([
      runNow(contacts.byId(cid))?.nameSetByUser,
      runNow(db.readTable("contact"))[0]?.nameSetByUser,
    ]).toEqual([null, null]);

    const convs = R.makeConversationsRepository(store);
    const chat = runNow(convs.ensureDirect(cid));
    const rId = D.createId<"Reaction">();
    const baseRx = {
      id: rId,
      conversationId: chat.id,
      messageId: "rumor",
      reactorPubkey: "pk",
      emoji: "👍",
    };
    runNow(
      convs.reactions.insert({ ...baseRx, createdAtSec: 2, wrapId: "old" }),
    );
    runNow(convs.reactions.remove(rId));
    runNow(store.rotate("messages"));
    runNow(
      convs.reactions.insert({ ...baseRx, createdAtSec: 3, wrapId: "new" }),
    );
    expect(runNow(convs.reactions.all).map((r) => r.wrapId)).toEqual(["new"]);
    expect(runNow(convs.removedReactions)).toMatchObject([{ id: rxId }]);

    runNow(convs.markSeen(chat.id, 100));
    runNow(store.rotate("messages"));
    runNow(convs.update(chat.id, { lastSeenAtSec: 90 }));
    expect([
      runNow(convs.all)[0]?.lastSeenAtSec,
      runNow(convs.forContact(cid))?.lastSeenAtSec,
      runNow(convs.all)[0]?.ownerId,
      runNow(db.readTable("conversation")).find(
        (r) => r.ownerId === store.shardOwner("messages", 0).id,
      )?.isDeleted,
    ]).toEqual([100, 100, store.shardOwner("messages", 2).id, 1]);

    const settings = R.makeSettingsRepository(store);
    runNow(settings.set("allowTestMints", false));
    runNow(settings.set("displayCurrencies", ["CZK"]));
    expect(runNow(db.readTable("setting")).map((r) => r.value)).toEqual(
      expect.arrayContaining(["0", '["CZK"]']),
    );
    expect([
      runNow(settings.get("allowTestMints")),
      runNow(settings.get("displayCurrencies")),
    ]).toEqual([false, ["CZK"]]);

    const payments = R.makeRecurringPaymentsRepository(store);
    const prog = (n: number, due: number) =>
      JSON.stringify({ runCount: n, nextDueAtSec: due });
    const pid = D.createId<"RecurringPayment">();
    runNow(
      payments.insert({
        id: pid,
        createdAtSec: 100,
        contactId: cid,
        mintUrl: "https://mint.example",
        rail: "cashu",
        amount: 2100,
        unit: "sat",
        intervalUnit: "month",
        intervalCount: 1,
        anchorAtSec: 1_000,
        progress: prog(0, 1_000),
      }),
    );
    runNow(store.rotate("contacts"));
    runNow(payments.update(pid, { progress: prog(1, 3_000) }));
    expect(runNow(payments.all)).toMatchObject([
      { id: pid, progress: prog(1, 3_000) },
    ]);
    expect(runNow(payments.deleted)).toEqual([]);

    const melt = runNow(
      R.makeWalletRepository(store).operations.insert(
        makeOp({
          kind: "melt",
          status: "pending",
          feeReserve: 1,
          inputsTotal: 9,
          quoteId: "q1",
        }),
      ),
    );
    expect(R.transactionIdForQuote("melt", melt.mint, melt.quoteId!)).toBe(
      R.transactionIdForOperation(melt.id),
    );
    const [pa, pb] = [S.ProofId.make("a"), S.ProofId.make("b")];
    expect(R.transactionIdForRestore([pa, pb])).toBe(
      R.transactionIdForRestore([pb, pa]),
    );

    const alice = Pubkey.make("a1".repeat(32));
    const rumor = (n: number) => RumorId.make(n.toString(16).padStart(64, "0"));
    const incoming = (n: number) => ({
      id: M.nostrMessageIdFor(rumor(n)),
      peerPubkey: alice,
      direction: "in",
      content: `hi ${n}`,
      wrapId: rumor(n),
      rumorId: rumor(n),
      pubkey: alice,
      createdAtSec: n,
    });
    const unk = R.makeUnknownSendersRepository(store);
    const devB = R.makeUnknownSendersRepository(
      M.createLinkyStore(db, appOwner),
    );
    const c1 = D.createId<"Contact">();
    runNow(
      unk.insert({
        ...incoming(1),
        clientId: "c1",
        status: "sent",
        localOnly: "1",
        replyToId: rumor(9),
        replyToContent: "earlier",
        rootMessageId: rumor(8),
        editedAtSec: 5,
        editedFromId: rumor(7),
        isEdited: "1",
        originalContent: "hi",
        deletedAtSec: 6,
      }),
    );
    const { peerPubkey: _, ...m2Cols } = incoming(2);
    void _;
    runNow(unk.insertIfAbsent(incoming(2)));
    runNow(
      convs.messages.insertIfAbsent({
        ...m2Cols,
        content: "edited on B",
        conversationId: M.directConversationIdFor(c1),
      }),
    );
    const [stored1] = runNow(unk.all).filter(
      (r) => r.id === M.nostrMessageIdFor(rumor(1)),
    );
    expect([
      runNow(unk.moveToContact(alice, c1)),
      runNow(devB.moveToContact(alice, c1)),
      runNow(devB.all),
    ]).toEqual([2, 0, []]);
    const movedAll = runNow(convs.messagesIn(M.directConversationIdFor(c1)));
    const vals = (r: object | undefined) =>
      Object.keys(messageContentColumns).map((c) =>
        r ? Reflect.get(r, c) : undefined,
      );
    const moved1 = movedAll.find((r) => r.id === M.nostrMessageIdFor(rumor(1)));
    expect(vals(moved1)).toEqual(vals(stored1));
    expect(vals(moved1)).not.toContain(null);
    expect(
      movedAll.find((r) => r.id === M.nostrMessageIdFor(rumor(2)))?.content,
    ).toBe("edited on B");
  });

  it("handles wallet upserts, atomic updates, terminal spent across shards, oldest keyset lookup, and single-mutation settle", () => {
    const mkW = (store: M.LinkyStore) => {
      const w = R.makeWalletRepository(store);
      return {
        ...w,
        ins: (...ps: S.NewProof[]) => run(w.proofs.write({ insert: ps })),
        upd: (id: S.ProofId, patch: S.ProofPatch) =>
          run(w.proofs.write({ update: [{ id, patch }] })),
        sec: (k: string) => run(w.proofs.findBySecrets([k])),
      };
    };
    const rawP = (
      db: C.ShardDb<M.LinkyDbSchema>,
      kind: "upsert" | "update",
      owner: Owner,
      row: Record<string, unknown> & { id: string },
    ) => runNow(db.mutate([{ kind, table: "cashuProof", owner, row }]));

    const { db, store } = H.linkyStore();
    tick(1_700_000_000_000);
    const w = mkW(store);
    const [first] = w.ins(proof("s1"));
    tick(5_000);
    const [again] = w.ins(proof("s1", "spent"));
    expect(first!.id).toBe(D.cashuProofIdFor("s1"));
    expect(again).toMatchObject({ id: first!.id, createdAt: 1_700_000_000 });
    expect([
      w.sec("s1").map((p) => p.state),
      run(w.proofs.loadUnspent),
    ]).toEqual([["spent"], []]);

    const env = runNow(
      w.operations.insert(makeOp({ tokenText: "cashuBenv" })),
    ).id;
    const melt = runNow(
      w.operations.insert(makeOp({ tokenText: "cashuBmelt" })),
    ).id;
    const [held] = w.ins(proof("s2", "held", { operationId: env }));
    const orig = db.readCopies.bind(db);
    vi.spyOn(db, "readCopies").mockImplementationOnce((t, ids) =>
      Effect.tap(orig(t, ids), () =>
        db
          .mutate([
            {
              kind: "update",
              table: "cashuProof",
              owner: store.shardOwner("cashu", 0),
              row: { id: held!.id, state: "handedOut" },
            },
          ])
          .pipe(Effect.orDie),
      ),
    );
    w.upd(held!.id, { state: "held", operationId: melt });
    expect(w.sec("s2")).toMatchObject([{ state: "held", operationId: melt }]);

    runNow(store.rotate("cashu"));
    rawP(db, "upsert", store.shardOwner("cashu", 1), {
      ...toCols(proof("s1")),
      id: first!.id,
    });
    expect(w.sec("s1").map((p) => p.state)).toEqual(["spent"]);
    w.upd(held!.id, { state: "handedOut" });
    rawP(db, "update", store.shardOwner("cashu", 0), {
      id: held!.id,
      state: "spent",
    });
    expect([
      w.sec("s2").map((p) => p.state),
      run(w.proofs.loadUnspent),
    ]).toEqual([["spent"], []]);
    w.upd(held!.id, { state: "spent" });
    expect(
      runNow(db.readTable("cashuProof"))
        .filter((r) => r.secret === "s2")
        .map((r) => r.state),
    ).toEqual(["spent", "spent"]);

    const { db: db2, appOwner: owner2 } = H.linkyStore();
    tick(1_700_000_000_000);
    let mutates = 0;
    const st2 = M.createLinkyStore(
      {
        ...db2,
        mutate: (ms) => {
          mutates += 1;
          tick(1_000);
          return db2.mutate(ms);
        },
      },
      owner2,
    );
    const w2 = mkW(st2);
    rawP(db2, "upsert", st2.shardOwner("cashu", 0), {
      ...toCols(proof("bad", "available", { keysetId: "00aa" })),
      id: D.cashuProofIdFor("bad"),
      mint: "not a url",
    });
    const [k1, kept] = w2.ins(
      proof("first", "available", { keysetId: "00aa" }),
      proof("kept"),
    );
    run(st2.rotate("cashu"));
    const [cur] = w2.ins(
      proof("later", "available", {
        keysetId: "00aa",
        mint: "https://other.example",
      }),
      proof("unasked", "available", { keysetId: "00cc" }),
    );
    mutates = 0;
    const stored = runNow(
      w2.proofs.write({
        insert: [proof("out", "handedOut"), proof("change")],
        update: [k1!, cur!].map(({ id }) => ({
          id,
          patch: { state: "spent" as const },
        })),
      }),
    );
    expect([mutates, stored.map((p) => p.secret), kept!.secret]).toEqual([
      1,
      ["out", "change"],
      "kept",
    ]);
    expect(
      run(
        w2.proofs.findOldestByKeysets(
          ["00aa", "00bb"].map((id) => S.KeysetId.make(id)),
        ),
      ).map((p) => [p.secret, p.mint]),
    ).toEqual([["first", "https://mint.example"]]);
    expect(
      runNow(w2.proofs.loadUnspent)
        .map((p) => [p.secret, p.state])
        .sort(),
    ).toEqual([
      ["change", "available"],
      ["kept", "available"],
      ["out", "handedOut"],
      ["unasked", "available"],
    ]);
    expect(
      runNow(db2.readTable("cashuProof"))
        .filter((r) => r.secret === "first")
        .map((r) => [r.state, r.isDeleted]),
    ).toEqual([
      ["available", 1],
      ["spent", null],
    ]);
  });
});
