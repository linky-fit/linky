import {
  KeysetId,
  NewOperation,
  NewProof,
  NonNegativeAmount,
  TokenText,
  UnixSeconds,
} from "@linky-fit/linkshu";
import { Effect, Schema } from "effect";
import type { ShardDb } from "../core";
import { cashuProofIdFor } from "@linky-fit/domain";
import type { LinkyDbSchema } from "../model/schema";
import { createLinkyStore } from "../model/store";
import { linkyStore, runNow } from "../testing/linky";
import { run, tick } from "../testing/toy";
import { hasPaymentRisk } from "./accountDeletion";
import { makeWalletRepository } from "./wallet";

const proof = (
  secret: string,
  state: NewProof["state"] = "available",
  overrides: Partial<{
    keysetId: string;
    mint: string;
    operationId: string;
  }> = {},
) =>
  Schema.decodeUnknownSync(NewProof)({
    mint: "https://mint.example",
    unit: "sat",
    keysetId: "00ab",
    amount: 8,
    secret,
    C: "02ab",
    dleq: null,
    state,
    operationId: null,
    ...overrides,
  });

const toColumns = (p: NewProof) => ({
  mint: p.mint,
  unit: p.unit,
  keysetId: p.keysetId,
  amount: p.amount,
  secret: p.secret,
  c: p.C,
  state: p.state,
});

const operation = (tokenText: string) =>
  Schema.decodeUnknownSync(NewOperation)({
    kind: "send",
    status: "issued",
    mint: "https://mint.example",
    unit: "sat",
    keysetId: null,
    amount: 8,
    feeReserve: null,
    inputsTotal: null,
    quoteId: null,
    invoice: null,
    sourceMint: null,
    counter: null,
    locked: null,
    expiresAt: null,
    createdAt: 1_700_000_000,
    tokenText,
    error: null,
  });

const statesOf = (proofs: ReadonlyArray<{ readonly state: string }>) =>
  proofs.map((p) => p.state);

describe("wallet repository", () => {
  it("keeps a send's last output separate from a later return attempt across rotation", () => {
    const { store } = linkyStore();
    const { operations } = makeWalletRepository(store);
    const sent = runNow(
      operations.insert(
        new NewOperation({
          ...operation("cashuBsend"),
          keysetId: KeysetId.make("00ab"),
          counterAfterSwap: 50_000,
        }),
      ),
    );
    runNow(store.rotate("cashu"));
    runNow(operations.update(sent.id, { counter: 50_001 }));
    expect(runNow(operations.loadAll)).toMatchObject([
      { keysetId: "00ab", counterAfterSwap: 50_000, counter: 50_001 },
    ]);
  });

  it("keeps a swap linked to its receive across rotation and settlement", () => {
    const { store } = linkyStore();
    const { operations } = makeWalletRepository(store);
    const receive = runNow(
      operations.insert(
        new NewOperation({
          ...operation("cashuBredeemed"),
          kind: "receive",
          status: "done",
        }),
      ),
    );
    const swap = runNow(
      operations.insert(
        Schema.decodeUnknownSync(NewOperation)({
          ...operation("cashuBredeemed"),
          kind: "autoswap",
          status: "pending",
          mint: "https://target.example",
          sourceMint: receive.mint,
          tokenText: null,
          quoteId: "target-quote",
          sourceOperationId: receive.id,
        }),
      ),
    );
    runNow(store.rotate("cashu"));
    runNow(operations.update(swap.id, { status: "done" }));
    expect(
      runNow(operations.loadAll).find((row) => row.id === swap.id),
    ).toMatchObject({
      status: "done",
      sourceOperationId: receive.id,
    });
  });

  it("keeps a topup's note across rotation, cut to what the column holds", () => {
    const { store } = linkyStore();
    const { operations } = makeWalletRepository(store);
    const topup = (quoteId: string, note?: string) =>
      runNow(
        operations.insert(
          Schema.decodeUnknownSync(NewOperation)({
            ...operation("cashuBunused"),
            kind: "topup",
            status: "pending",
            tokenText: null,
            quoteId,
            note,
          }),
        ),
      );
    const lunch = topup("quote-lunch", "Lunch");
    topup("quote-long", "x".repeat(1001));
    topup("quote-plain");
    runNow(store.rotate("cashu"));
    runNow(operations.update(lunch.id, { counter: 1 }));
    expect(
      new Map(runNow(operations.loadAll).map((row) => [row.quoteId, row.note])),
    ).toEqual(
      new Map([
        ["quote-lunch", "Lunch"],
        ["quote-long", "x".repeat(1000)],
        ["quote-plain", undefined],
      ]),
    );
  });

  it("preserves both melt fees across rotation, including zero", () => {
    const { store } = linkyStore();
    const { operations } = makeWalletRepository(store);
    const melt = runNow(
      operations.insert(
        Schema.decodeUnknownSync(NewOperation)({
          ...operation("cashuBredeemed"),
          kind: "melt",
          status: "pending",
          tokenText: null,
          quoteId: "source-quote",
          swapFee: 1,
        }),
      ),
    );
    runNow(store.rotate("cashu"));
    runNow(
      operations.update(melt.id, {
        status: "paid",
        feePaid: NonNegativeAmount.make(0),
      }),
    );
    expect(runNow(operations.loadAll)).toMatchObject([
      { status: "paid", swapFee: 1, feePaid: 0 },
    ]);
  });

  describe("receive operations", () => {
    const receive = new NewOperation({
      ...operation("cashuBreceive"),
      kind: "receive",
      status: "pending",
    });
    const success = {
      status: "done",
      receivedAt: UnixSeconds.make(1_700_000_001),
      error: null,
    } as const;

    it("keeps a successful receive through a later insert and failed swap", () => {
      const { store } = linkyStore();
      const { operations } = makeWalletRepository(store);
      const { id } = runNow(operations.insert(receive));
      runNow(operations.update(id, success));
      expect(runNow(operations.insert(receive)).id).toBe(id);
      expect(runNow(operations.loadAll)).toMatchObject([
        { id, status: "done", receivedAt: success.receivedAt },
      ]);
      runNow(operations.update(id, { status: "failed", error: "spent" }));
      expect(runNow(operations.loadAll)).toMatchObject([
        { id, status: "done", error: null },
      ]);
    });

    it("converges in both sync orders when both devices copy the receive into a new shard", () => {
      const first = linkyStore();
      const second = linkyStore(first.appOwner);
      const winner = makeWalletRepository(first.store).operations;
      const loser = makeWalletRepository(second.store).operations;
      const { id } = runNow(winner.insert(receive));
      runNow(loser.insert(receive));
      runNow(first.store.rotate("cashu"));
      runNow(second.store.rotate("cashu"));

      const won = vi.spyOn(first.db, "mutate");
      const lost = vi.spyOn(second.db, "mutate");
      runNow(winner.update(id, success));
      runNow(loser.update(id, { status: "failed", error: "spent" }));
      expect(runNow(loser.loadAll)).toMatchObject([
        { status: "failed", error: "spent" },
      ]);

      const winningWrites = won.mock.calls.flatMap(([batch]) => batch);
      const losingWrites = lost.mock.calls.flatMap(([batch]) => batch);
      runNow(first.db.mutate(losingWrites));
      runNow(second.db.mutate(winningWrites));
      for (const device of [winner, loser])
        expect(runNow(device.loadAll)).toMatchObject([
          { id, status: "done", error: null },
        ]);
    });

    describe("awaiting another device's receive", () => {
      const tokenText = TokenText.make("cashuBreceive");
      const lost = { status: "failed", error: "spent" } as const;
      const awaitReceived = (
        store: ReturnType<typeof linkyStore>["store"],
        timeoutMs = 30,
      ) =>
        Effect.runPromise(
          makeWalletRepository(store).awaitReceived(tokenText, timeoutMs),
        );

      const race = () => {
        const first = linkyStore();
        const second = linkyStore(first.appOwner);
        const winner = makeWalletRepository(first.store).operations;
        const loser = makeWalletRepository(second.store).operations;
        const won = vi.spyOn(first.db, "mutate");
        const { id } = runNow(winner.insert(receive));
        const sync = () =>
          runNow(second.db.mutate(won.mock.calls.flatMap(([batch]) => batch)));
        return { second, winner, loser, id, sync };
      };

      it("confirms when the winning receive syncs during the wait, even after this device's failed swap", async () => {
        const { second, winner, loser, id, sync } = race();
        runNow(loser.insert(receive));
        runNow(loser.update(id, lost));
        runNow(winner.update(id, success));

        const confirmed = awaitReceived(second.store, 5_000);
        setTimeout(sync, 10);

        expect(await confirmed).toBe(true);
      });

      it("confirms at once when the winning receive already synced", async () => {
        const { second, winner, id, sync } = race();
        runNow(winner.update(id, success));
        sync();

        expect(await awaitReceived(second.store, 5_000)).toBe(true);
      });

      it("times out when no device recorded a receive of the token", async () => {
        const { second, loser, id } = race();
        runNow(loser.insert(receive));
        runNow(loser.update(id, lost));

        expect(await awaitReceived(second.store)).toBe(false);
      });

      it("ignores a successful receive of a different token", async () => {
        const { store } = linkyStore();
        const { operations } = makeWalletRepository(store);
        const other = runNow(
          operations.insert(
            new NewOperation({
              ...receive,
              tokenText: TokenText.make("cashuBother"),
            }),
          ),
        );
        runNow(operations.update(other.id, success));

        expect(await awaitReceived(store)).toBe(false);
      });

      it("ignores a receive that was dismissed, and a send of the token", async () => {
        const dismissed = linkyStore();
        const { operations } = makeWalletRepository(dismissed.store);
        const { id } = runNow(operations.insert(receive));
        runNow(operations.update(id, lost));
        runNow(operations.update(id, { status: "done" }));
        expect(await awaitReceived(dismissed.store)).toBe(false);

        const sent = linkyStore();
        const sends = makeWalletRepository(sent.store).operations;
        const send = runNow(sends.insert(operation("cashuBreceive")));
        runNow(sends.update(send.id, { status: "done" }));
        expect(await awaitReceived(sent.store)).toBe(false);
      });
    });

    it("honors a success that syncs to a tombstoned copy after a failed retry", () => {
      const { db, store } = linkyStore();
      const repository = makeWalletRepository(store);
      const { operations } = repository;
      const { id } = runNow(operations.insert(receive));
      runNow(store.rotate("cashu"));
      runNow(operations.update(id, { status: "failed", error: "spent" }));
      runNow(
        db.mutate([
          {
            kind: "update",
            table: "cashuOperation",
            owner: store.shardOwner("cashu", 0),
            row: { id, receivedAtSec: success.receivedAt, feePaid: 1 },
          },
        ]),
      );
      expect(runNow(operations.loadAll)).toMatchObject([
        { id, status: "done", error: null, feePaid: 1 },
      ]);

      runNow(repository.labelOperation(id, "Rent"));
      expect(runNow(operations.loadAll)).toMatchObject([
        { id, status: "done", label: "Rent", feePaid: 1 },
      ]);
    });
  });

  describe("proof store", () => {
    it("dismisses only the selected proofs and restores them across rotation without moving funds", () => {
      const { store } = linkyStore();
      const { proofs } = makeWalletRepository(store);
      const [first, second] = runNow(
        proofs.write({ insert: [proof("s1"), proof("s2")] }),
      );
      if (!first || !second) throw new Error("Missing test proofs");
      runNow(
        proofs.write({
          update: [{ id: first.id, patch: { reviewSwapFailed: true } }],
        }),
      );
      const mark = (reviewDismissed: boolean) =>
        runNow(
          proofs.write({
            update: [{ id: first.id, patch: { reviewDismissed } }],
          }),
        );
      mark(true);
      runNow(store.rotate("cashu"));
      runNow(proofs.write({ insert: [proof("s1")] }));
      const rows = runNow(proofs.loadUnspent);
      expect(rows.find((p) => p.id === first.id)).toMatchObject({
        reviewDismissed: true,
        reviewSwapFailed: true,
        state: "available",
        amount: 8,
      });
      expect(rows.find((p) => p.id === second.id)?.reviewDismissed).toBeFalsy();
      expect(
        rows.find((p) => p.id === second.id)?.reviewSwapFailed,
      ).toBeFalsy();
      mark(false);
      expect(
        runNow(proofs.loadUnspent).find((p) => p.id === first.id)
          ?.reviewSwapFailed,
      ).toBe(true);
      expect(
        runNow(proofs.loadUnspent).filter((p) => !p.reviewDismissed),
      ).toHaveLength(2);
    });

    it("derives the id from the secret and upserts onto the same row, keeping its createdAt", () => {
      const { store } = linkyStore();
      tick(1_700_000_000_000);
      const { proofs } = makeWalletRepository(store);
      const [first] = run(proofs.write({ insert: [proof("s1")] }));
      tick(5_000);
      const [again] = run(proofs.write({ insert: [proof("s1", "spent")] }));
      expect(first?.id).toBe(cashuProofIdFor("s1"));
      expect(again?.id).toBe(first?.id);
      expect(first?.createdAt).toBe(1_700_000_000);
      expect(again?.createdAt).toBe(first?.createdAt);
      expect(statesOf(run(proofs.findBySecrets(["s1"])))).toEqual(["spent"]);
      expect(run(proofs.loadUnspent)).toEqual([]);
    });

    it("writes a proof's state and operation together, so a state written meanwhile cannot keep the new operation", () => {
      const { db, store } = linkyStore();
      const { proofs, operations } = makeWalletRepository(store);
      const envelope = runNow(
        operations.insert(operation("cashuBenvelope")),
      ).id;
      const melt = runNow(operations.insert(operation("cashuBmelt"))).id;
      const [stored] = runNow(
        proofs.write({
          insert: [proof("s1", "held", { operationId: envelope })],
        }),
      );
      if (stored === undefined) throw new Error("no proof stored");
      const shard = store.shardOwner("cashu", 0);
      const readCopies = db.readCopies.bind(db);
      // Another writer hands the proof out between the update's read and its write.
      vi.spyOn(db, "readCopies").mockImplementationOnce((table, ids) =>
        Effect.tap(readCopies(table, ids), () =>
          db
            .mutate([
              {
                kind: "update",
                table: "cashuProof",
                owner: shard,
                row: { id: stored.id, state: "handedOut" },
              },
            ])
            .pipe(Effect.orDie),
        ),
      );

      runNow(
        proofs.write({
          update: [
            { id: stored.id, patch: { state: "held", operationId: melt } },
          ],
        }),
      );

      expect(runNow(proofs.findBySecrets(["s1"]))).toEqual([
        expect.objectContaining({ state: "held", operationId: melt }),
      ]);
    });

    it("reads a proof as spent when an older shard's copy says so", () => {
      const { db, store } = linkyStore();
      const { proofs } = makeWalletRepository(store);
      const [stored] = runNow(proofs.write({ insert: [proof("s1")] }));
      if (stored === undefined) throw new Error("no proof stored");
      runNow(
        proofs.write({
          update: [{ id: stored.id, patch: { state: "spent" } }],
        }),
      );
      runNow(store.rotate("cashu"));
      // Another device that had not seen the rotation wrote the same
      // proof into the new shard before learning it was spent.
      runNow(
        db.mutate([
          {
            kind: "upsert",
            table: "cashuProof",
            owner: store.shardOwner("cashu", 1),
            row: { ...toColumns(proof("s1")), id: stored.id },
          },
        ]),
      );
      expect(statesOf(runNow(proofs.findBySecrets(["s1"])))).toEqual(["spent"]);
      expect(runNow(hasPaymentRisk(store))).toBe(false);
      expect(runNow(proofs.loadUnspent)).toEqual([]);
    });

    it("reads a proof as spent when the copy a copy-forward tombstoned was spent meanwhile", () => {
      const { db, store } = linkyStore();
      const { proofs } = makeWalletRepository(store);
      const [stored] = runNow(proofs.write({ insert: [proof("s1")] }));
      if (stored === undefined) throw new Error("no proof stored");
      runNow(store.rotate("cashu"));
      runNow(
        proofs.write({ update: [{ id: stored.id, patch: { state: "held" } }] }),
      );
      expect(runNow(hasPaymentRisk(store))).toBe(true);
      // The other device spent it in shard 0 while this one held it in shard 1.
      runNow(
        db.mutate([
          {
            kind: "update",
            table: "cashuProof",
            owner: store.shardOwner("cashu", 0),
            row: { id: stored.id, state: "spent" },
          },
        ]),
      );
      expect(statesOf(runNow(proofs.findBySecrets(["s1"])))).toEqual(["spent"]);
      expect(runNow(proofs.loadUnspent)).toEqual([]);
      runNow(
        proofs.write({
          update: [{ id: stored.id, patch: { state: "spent" } }],
        }),
      );
      expect(
        runNow(db.readTable("cashuProof")).map((row) => row.state),
      ).toEqual(["spent", "spent"]);
    });

    it("finds the oldest proof of each keyset, spent ones and old shards included", () => {
      const { db, appOwner } = linkyStore();
      tick(1_700_000_000_000);
      const ticking: ShardDb<LinkyDbSchema> = {
        ...db,
        mutate: (mutations) =>
          Effect.sync(() => tick(1_000)).pipe(
            Effect.flatMap(() => db.mutate(mutations)),
          ),
      };
      const store = createLinkyStore(ticking, appOwner);
      const { proofs } = makeWalletRepository(store);
      const [first] = run(
        proofs.write({
          insert: [proof("first", "available", { keysetId: "00aa" })],
        }),
      );
      if (first === undefined) throw new Error("no proof stored");
      run(
        proofs.write({ update: [{ id: first.id, patch: { state: "spent" } }] }),
      );
      run(store.rotate("cashu"));
      run(
        proofs.write({
          insert: [
            proof("later", "available", {
              keysetId: "00aa",
              mint: "https://other.example",
            }),
            proof("unasked", "available", { keysetId: "00cc" }),
          ],
        }),
      );
      expect(
        run(
          proofs.findOldestByKeysets(
            ["00aa", "00bb"].map((id) => KeysetId.make(id)),
          ),
        ).map((p) => [p.secret, p.mint]),
      ).toEqual([["first", "https://mint.example"]]);
    });

    it("binds a keyset by its oldest valid proof when the oldest row does not validate", () => {
      const { db, store } = linkyStore();
      const { proofs } = makeWalletRepository(store);
      tick(1_700_000_000_000);
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "cashuProof",
            owner: store.shardOwner("cashu", 0),
            row: {
              ...toColumns(proof("bad")),
              id: cashuProofIdFor("bad"),
              mint: "not a url",
            },
          },
        ]),
      );
      tick(1_000);
      run(
        proofs.write({
          insert: [proof("first", "spent", { mint: "https://first.example" })],
        }),
      );
      tick(1_000);
      run(
        proofs.write({
          insert: [
            proof("later", "available", { mint: "https://later.example" }),
          ],
        }),
      );
      expect(
        run(proofs.findOldestByKeysets([KeysetId.make("00ab")])).map(
          (p) => p.mint,
        ),
      ).toEqual(["https://first.example"]);
    });

    it("writes a settlement in one mutation, copying old proofs forward", () => {
      const { db, appOwner } = linkyStore();
      const store = createLinkyStore(db, appOwner);
      const { proofs } = makeWalletRepository(store);
      const [old, active] = runNow(
        proofs.write({ insert: [proof("old"), proof("kept")] }),
      );
      if (old === undefined || active === undefined)
        throw new Error("no proof stored");
      runNow(store.rotate("cashu"));
      const [current] = runNow(proofs.write({ insert: [proof("current")] }));
      if (current === undefined) throw new Error("no proof stored");
      let mutates = 0;
      const counting = makeWalletRepository(
        createLinkyStore(
          {
            ...db,
            mutate: (mutations) => {
              mutates += 1;
              return db.mutate(mutations);
            },
          },
          appOwner,
        ),
      );

      const stored = runNow(
        counting.proofs.write({
          insert: [proof("out", "handedOut"), proof("change")],
          update: [
            { id: old.id, patch: { state: "spent" } },
            { id: current.id, patch: { state: "spent" } },
          ],
        }),
      );

      expect(mutates).toBe(1);
      expect(stored.map((p) => p.secret)).toEqual(["out", "change"]);
      expect(
        runNow(proofs.loadUnspent)
          .map((p) => [p.secret, p.state])
          .sort(),
      ).toEqual([
        ["change", "available"],
        ["kept", "available"],
        ["out", "handedOut"],
      ]);
      const oldCopies = runNow(db.readTable("cashuProof")).filter(
        (row) => row.secret === "old",
      );
      expect(oldCopies.map((row) => [row.state, row.isDeleted])).toEqual([
        ["available", 1],
        ["spent", null],
      ]);
    });
  });
});
