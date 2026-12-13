import { PositiveInt, type Owner } from "@evolu/common";
import * as D from "@linky-fit/domain";
import * as S from "@linky-fit/linkshu";
import { Pubkey, RumorId } from "@linky-fit/linkstr";
import { Effect as E, References, Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import * as C from "../core";
import * as M from "../model";
import * as H from "../testing/helpers";
import * as R from "./index";

const { run, runNow: rn, tick } = H;
const s = D.NonEmptyString.orThrow;
const s100 = D.NonEmptyString100.orThrow;
const s1k = D.NonEmptyString1000.orThrow;
const mint = "https://mint.example";
const pBase = {
  mint,
  unit: "sat",
  keysetId: "00ab",
  amount: 8,
  C: "02ab",
  dleq: null,
  operationId: null,
};
const proof = (
  secret: string,
  state: S.NewProof["state"] = "available",
  ov: Partial<{ keysetId: string; mint: string; operationId: string }> = {},
) => Schema.decodeUnknownSync(S.NewProof)({ ...pBase, secret, state, ...ov });
const toCols = (p: S.NewProof) => {
  const { mint: m, unit, keysetId, amount, secret, C: c, state } = p;
  return { mint: m, unit, keysetId, amount, secret, c, state };
};
const opNulls = Object.fromEntries(
  "keysetId,feeReserve,inputsTotal,quoteId,invoice,sourceMint,counter,locked,expiresAt,tokenText,error"
    .split(",")
    .map((k) => [k, null]),
);
const opBase = {
  ...opNulls,
  kind: "send",
  status: "issued",
  mint,
  unit: "sat",
  amount: 8,
  createdAt: 1_700_000_000,
};
const makeOp = (ov: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(S.NewOperation)({ ...opBase, ...ov });

describe("repositories", () => {
  it("handles pointer failure, insertIfAbsent/removeIfAbsent, booleans, conversations, settings, recurring, tx ids, and unknown senders", () => {
    const db0 = C.makeInMemoryShardDb<M.LinkyDbSchema>(M.linkyTableColumns);
    const ptrErr = new C.ShardDbError({ table: "shardPointer", message: "no" });
    const mut0: C.ShardDb<M.LinkyDbSchema>["mutate"] = (ms) =>
      ms.some((m) => m.table === "shardPointer")
        ? E.fail(ptrErr)
        : db0.mutate(ms);
    const st0 = M.createLinkyStore({ ...db0, mutate: mut0 }, H.testAppOwner());
    const c0 = R.tableRepository(st0, "contacts", "contact");
    for (let i = 0; i < 230; i++) {
      const ins = c0.insert({
        id: D.createId<"Contact">(),
        name: s1k(`c${i}`),
      });
      rn(ins.pipe(E.provideService(References.MinimumLogLevel, "None")));
    }
    expect(rn(c0.all).length).toBe(230);
    expect(rn(st0.activeIndex("contacts"))).toBe(0);

    const sent: C.Mutation[] = [];
    const { db, appOwner } = H.linkyStore();
    const mutS: C.ShardDb<M.LinkyDbSchema>["mutate"] = (ms) => (
      sent.push(...ms),
      db.mutate(ms)
    );
    const store = M.createLinkyStore({ ...db, mutate: mutS }, appOwner);
    const msgs = R.tableRepository(store, "messages", "message");
    const rid = RumorId.make("ab".repeat(32));
    const mid = M.nostrMessageIdFor(rid);
    const conv0 = M.directConversationIdFor(D.createId<"Contact">());
    const m0Base = {
      id: mid,
      conversationId: conv0,
      direction: s100("in"),
      wrapId: s1k(rid),
      createdAtSec: PositiveInt.orThrow(1),
    };
    const msg = (content: string) => ({ ...m0Base, content: s(content) });
    expect(rn(msgs.insertIfAbsent(msg("hi")))).toBe(true);
    expect(sent.find((m) => m.table === "message")?.row).not.toHaveProperty(
      "isDeleted",
    );
    rn(msgs.update(mid, { content: s("hi, edited") }));
    expect(rn(msgs.insertIfAbsent(msg("hi")))).toBe(false);
    expect(rn(msgs.all).map((r) => r.content)).toEqual(["hi, edited"]);
    rn(msgs.remove(mid));
    expect(rn(msgs.insertIfAbsent(msg("hi")))).toBe(false);
    expect(rn(msgs.all)).toEqual([]);

    const [pk, wid] = ["ef".repeat(32), "cd".repeat(32)];
    const rxId = M.nostrReactionIdFor(RumorId.make(wid), Pubkey.make(pk));
    const rx = R.tableRepository(store, "messages", "reaction");
    const rxBase = { id: rxId, reactorPubkey: s1k(pk), wrapId: s1k(wid) };
    expect(rn(rx.removeIfAbsent(rxBase))).toBe(true);
    const rxRow = {
      ...rxBase,
      conversationId: conv0,
      messageId: s1k("ab".repeat(32)),
      emoji: s100("👍"),
      createdAtSec: PositiveInt.orThrow(1),
    };
    expect(rn(rx.insertIfAbsent(rxRow))).toBe(false);
    expect(rn(rx.all)).toEqual([]);
    const rxExp = [{ id: rxId, isDeleted: 1, messageId: null }];
    expect(rn(store.copies("messages", "reaction"))).toMatchObject(rxExp);

    const contacts = R.domainTableRepository(store, "contacts", "contact");
    const cid = D.createId<"Contact">();
    const cIn = {
      id: cid,
      name: "Alice",
      nameSetByUser: true,
      lnAddressSetByUser: false,
    };
    rn(contacts.insert(cIn));
    const rawC = rn(db.readTable("contact"))[0];
    expect(rawC).toMatchObject({
      nameSetByUser: 1,
      lnAddressSetByUser: 0,
      archivedAtSec: null,
    });
    const rec = rn(contacts.byId(cid));
    expect(rec).toMatchObject({ ...cIn, archivedAtSec: null });
    expect(rec).not.toHaveProperty("isDeleted");
    rn(contacts.update(cid, { nameSetByUser: null }));
    expect(rn(contacts.byId(cid))?.nameSetByUser).toBeNull();
    expect(rn(db.readTable("contact"))[0]?.nameSetByUser).toBeNull();

    const convs = R.makeConversationsRepository(store);
    const chat = rn(convs.ensureDirect(cid));
    const rId = D.createId<"Reaction">();
    const baseRx = {
      id: rId,
      conversationId: chat.id,
      messageId: "rumor",
      reactorPubkey: "pk",
      emoji: "👍",
    };
    rn(convs.reactions.insert({ ...baseRx, createdAtSec: 2, wrapId: "old" }));
    rn(convs.reactions.remove(rId));
    rn(store.rotate("messages"));
    rn(convs.reactions.insert({ ...baseRx, createdAtSec: 3, wrapId: "new" }));
    expect(rn(convs.reactions.all).map((r) => r.wrapId)).toEqual(["new"]);
    expect(rn(convs.removedReactions)).toMatchObject([{ id: rxId }]);

    rn(convs.markSeen(chat.id, 100));
    rn(store.rotate("messages"));
    rn(convs.update(chat.id, { lastSeenAtSec: 90 }));
    const cAll = rn(convs.all)[0];
    const m0 = store.shardOwner("messages", 0).id;
    const oldConv = rn(db.readTable("conversation")).find(
      (r) => r.ownerId === m0,
    );
    expect(cAll?.lastSeenAtSec).toBe(100);
    expect(rn(convs.forContact(cid))?.lastSeenAtSec).toBe(100);
    expect(cAll?.ownerId).toBe(store.shardOwner("messages", 2).id);
    expect(oldConv?.isDeleted).toBe(1);

    const settings = R.makeSettingsRepository(store);
    rn(settings.set("allowTestMints", false));
    rn(settings.set("displayCurrencies", ["CZK"]));
    const sVals = rn(db.readTable("setting")).map((r) => r.value);
    expect(sVals).toEqual(expect.arrayContaining(["0", '["CZK"]']));
    expect(rn(settings.get("allowTestMints"))).toBe(false);
    expect(rn(settings.get("displayCurrencies"))).toEqual(["CZK"]);

    const payments = R.makeRecurringPaymentsRepository(store);
    const prog = (n: number, due: number) =>
      JSON.stringify({ runCount: n, nextDueAtSec: due });
    const pid = D.createId<"RecurringPayment">();
    const pRow = {
      id: pid,
      createdAtSec: 100,
      contactId: cid,
      mintUrl: mint,
      rail: "cashu",
      amount: 2100,
      unit: "sat",
      intervalUnit: "month",
      intervalCount: 1,
      anchorAtSec: 1_000,
      progress: prog(0, 1_000),
    };
    rn(payments.insert(pRow));
    rn(store.rotate("contacts"));
    rn(payments.update(pid, { progress: prog(1, 3_000) }));
    expect(rn(payments.all)).toMatchObject([
      { id: pid, progress: prog(1, 3_000) },
    ]);
    expect(rn(payments.deleted)).toEqual([]);

    const meltOp = makeOp({
      kind: "melt",
      status: "pending",
      feeReserve: 1,
      inputsTotal: 9,
      quoteId: "q1",
    });
    const melt = rn(R.makeWalletRepository(store).operations.insert(meltOp));
    const qTx = R.transactionIdForQuote("melt", melt.mint, melt.quoteId!);
    expect(qTx).toBe(R.transactionIdForOperation(melt.id));
    const [pa, pb] = [S.ProofId.make("a"), S.ProofId.make("b")];
    expect(R.transactionIdForRestore([pa, pb])).toBe(
      R.transactionIdForRestore([pb, pa]),
    );

    const alice = Pubkey.make("a1".repeat(32));
    const rumor = (n: number) => RumorId.make(n.toString(16).padStart(64, "0"));
    const inc = (n: number) => ({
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
    const full1 = {
      ...inc(1),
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
    };
    rn(unk.insert(full1));
    const { peerPubkey: _, ...m2Cols } = inc(2);
    void _;
    rn(unk.insertIfAbsent(inc(2)));
    const conv1 = M.directConversationIdFor(c1);
    const m2 = { ...m2Cols, content: "edited on B", conversationId: conv1 };
    rn(convs.messages.insertIfAbsent(m2));
    const id1 = M.nostrMessageIdFor(rumor(1));
    const stored1 = rn(unk.all).find((r) => r.id === id1);
    expect(rn(unk.moveToContact(alice, c1))).toBe(2);
    expect(rn(devB.moveToContact(alice, c1))).toBe(0);
    expect(rn(devB.all)).toEqual([]);
    const movedAll = rn(convs.messagesIn(conv1));
    const vals = (r: object | undefined) =>
      Object.keys(M.messageContentColumns).map((c) =>
        r ? Reflect.get(r, c) : undefined,
      );
    const moved1 = movedAll.find((r) => r.id === id1);
    expect(vals(moved1)).toEqual(vals(stored1));
    expect(vals(moved1)).not.toContain(null);
    const id2 = M.nostrMessageIdFor(rumor(2));
    expect(movedAll.find((r) => r.id === id2)?.content).toBe("edited on B");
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
    ) => rn(db.mutate([{ kind, table: "cashuProof", owner, row }]));

    const { db, store } = H.linkyStore();
    tick(1_700_000_000_000);
    const w = mkW(store);
    const [first] = w.ins(proof("s1"));
    tick(5_000);
    const [again] = w.ins(proof("s1", "spent"));
    expect(first!.id).toBe(D.cashuProofIdFor("s1"));
    expect(again).toMatchObject({ id: first!.id, createdAt: 1_700_000_000 });
    expect(w.sec("s1").map((p) => p.state)).toEqual(["spent"]);
    expect(run(w.proofs.loadUnspent)).toEqual([]);

    const env = rn(w.operations.insert(makeOp({ tokenText: "cashuBenv" }))).id;
    const melt = rn(
      w.operations.insert(makeOp({ tokenText: "cashuBmelt" })),
    ).id;
    const [held] = w.ins(proof("s2", "held", { operationId: env }));
    const orig = db.readCopies.bind(db);
    const race = {
      kind: "update" as const,
      table: "cashuProof",
      owner: store.shardOwner("cashu", 0),
      row: { id: held!.id, state: "handedOut" },
    };
    vi.spyOn(db, "readCopies").mockImplementationOnce((t, ids) =>
      E.tap(orig(t, ids), () => db.mutate([race]).pipe(E.orDie)),
    );
    w.upd(held!.id, { state: "held", operationId: melt });
    expect(w.sec("s2")).toMatchObject([{ state: "held", operationId: melt }]);

    rn(store.rotate("cashu"));
    const s1Copy = { ...toCols(proof("s1")), id: first!.id };
    rawP(db, "upsert", store.shardOwner("cashu", 1), s1Copy);
    expect(w.sec("s1").map((p) => p.state)).toEqual(["spent"]);
    w.upd(held!.id, { state: "handedOut" });
    rawP(db, "update", store.shardOwner("cashu", 0), {
      id: held!.id,
      state: "spent",
    });
    expect(w.sec("s2").map((p) => p.state)).toEqual(["spent"]);
    expect(run(w.proofs.loadUnspent)).toEqual([]);
    w.upd(held!.id, { state: "spent" });
    const s2Rows = rn(db.readTable("cashuProof")).filter(
      (r) => r.secret === "s2",
    );
    expect(s2Rows.map((r) => r.state)).toEqual(["spent", "spent"]);

    const { db: db2, appOwner: owner2 } = H.linkyStore();
    tick(1_700_000_000_000);
    let mutates = 0;
    const mut2: C.ShardDb<M.LinkyDbSchema>["mutate"] = (ms) => (
      (mutates += 1),
      tick(1_000),
      db2.mutate(ms)
    );
    const st2 = M.createLinkyStore({ ...db2, mutate: mut2 }, owner2);
    const w2 = mkW(st2);
    const badP = toCols(proof("bad", "available", { keysetId: "00aa" }));
    rawP(db2, "upsert", st2.shardOwner("cashu", 0), {
      ...badP,
      id: D.cashuProofIdFor("bad"),
      mint: "not a url",
    });
    const [k1, kept] = w2.ins(
      proof("first", "available", { keysetId: "00aa" }),
      proof("kept"),
    );
    run(st2.rotate("cashu"));
    const pLater = proof("later", "available", {
      keysetId: "00aa",
      mint: "https://other.example",
    });
    const [cur] = w2.ins(
      pLater,
      proof("unasked", "available", { keysetId: "00cc" }),
    );
    mutates = 0;
    const spPatch = { state: "spent" as const };
    const stored = rn(
      w2.proofs.write({
        insert: [proof("out", "handedOut"), proof("change")],
        update: [k1!, cur!].map(({ id }) => ({ id, patch: spPatch })),
      }),
    );
    expect(mutates).toBe(1);
    expect(stored.map((p) => p.secret)).toEqual(["out", "change"]);
    expect(kept!.secret).toBe("kept");
    const ks = ["00aa", "00bb"].map((k) => S.KeysetId.make(k));
    const oldest = run(w2.proofs.findOldestByKeysets(ks));
    expect(oldest.map((p) => [p.secret, p.mint])).toEqual([["first", mint]]);
    const unspent = rn(w2.proofs.loadUnspent)
      .map((p) => [p.secret, p.state])
      .sort();
    expect(unspent).toEqual([
      ["change", "available"],
      ["kept", "available"],
      ["out", "handedOut"],
      ["unasked", "available"],
    ]);
    const firstRows = rn(db2.readTable("cashuProof")).filter(
      (r) => r.secret === "first",
    );
    expect(firstRows.map((r) => [r.state, r.isDeleted])).toEqual([
      ["available", 1],
      ["spent", null],
    ]);
  });
});
