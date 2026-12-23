import type { Proof } from "@cashu/cashu-ts";
import { Amount as CashuAmount, MintOperationError } from "@cashu/cashu-ts";
import { Effect, Layer, Result } from "effect";
import type { Scope } from "effect";
import { TestClock } from "effect/testing";
import {
  Amount,
  Bolt11Invoice,
  CurrencyUnit,
  KeysetId,
  MintUrl,
  QuoteId,
  UnixSeconds,
} from "../domain/primitives";
import { deterministicCounterKey } from "../internal/counters";
import { toNewProofs } from "../internal/proofs";
import { WalletInstances } from "../mint/internal/WalletInstances";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import type { OperationPatch, StoredOperation } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import { runOnTestClock } from "../testing/clock";
import {
  answerProofStates,
  fakeWallet,
  KEYSET_HEX,
  proof,
} from "../testing/fakeWallet";
import type { ProofStateName } from "../testing/fakeWallet";
import { recordingInspector } from "../testing/inspector";
import { syncedDevices } from "../testing/syncedDevices";
import type { SyncedDevice } from "../testing/syncedDevices";
import { PaidQuoteDraft } from "./domain";
import type { TopupAdoptError, TopupError, TopupReceipt } from "./domain";
import { topupRecords } from "./internal/topupRecords";
import { Topup } from "./Topup";

const mint = MintUrl.make("https://mint.example");
const sat = CurrencyUnit.make("sat");
const keysetId = KeysetId.make(KEYSET_HEX);
const quoteId = QuoteId.make("quote-1");
const invoice = Bolt11Invoice.make("lnbc160n1pexampleinvoice");

/** One paid quote at a mint that signs it once, whoever asks first. */
const paidMint = () => {
  const signed = new Map<number, Proof>();
  let issued = 0;
  const deviceWallet = (
    hooks: {
      readonly beforeMint?: () => Promise<void>;
      readonly loseResponse?: boolean;
      /** The mint refuses the first call while it serves another request. */
      readonly pendingFirst?: boolean;
      readonly stateOf?: (secret: string) => ProofStateName;
    } = {},
  ) => {
    let refusePending = hooks.pendingFirst === true;
    return fakeWallet({
      checkProofsStates: (proofs) =>
        answerProofStates(hooks.stateOf ?? (() => "UNSPENT"))(proofs),
      checkMintQuoteBolt11: () =>
        Promise.resolve({
          quote: quoteId,
          request: invoice,
          unit: "sat",
          amount: CashuAmount.from(16),
          state: issued > 0 ? "ISSUED" : "PAID",
          expiry: null,
        }),
      mintProofsBolt11: async (_amount, _quote, _config, outputType) => {
        await hooks.beforeMint?.();
        if (refusePending) {
          refusePending = false;
          throw new MintOperationError(11000, "Mint quote already pending.");
        }
        const slot =
          outputType?.type === "deterministic" ? outputType.counter : -1;
        if (issued > 0) throw new MintOperationError(20002, "already issued");
        issued += 1;
        const proofs = [proof(8, `slot-${slot}`), proof(8, `slot-${slot + 1}`)];
        proofs.forEach((proof, index) => signed.set(slot + index, proof));
        if (hooks.loseResponse) throw new TypeError("Failed to fetch");
        return proofs;
      },
      restore: (start, count) =>
        Promise.resolve({
          proofs: [...signed].flatMap(([slot, proof]) =>
            slot >= start && slot < start + count ? [proof] : [],
          ),
        }),
    });
  };
  /** Signs the slot for something else than the quote. */
  const signOther = (slot: number) =>
    signed.set(slot, proof(16, `slot-${slot}`));
  return { deviceWallet, signOther, issued: () => issued };
};

const setCounter = (device: SyncedDevice, counter: number) =>
  Effect.runPromise(
    device.kv.set(
      deterministicCounterKey({ mint, unit: sat, keysetId }),
      String(counter),
    ),
  );

const writePending = (device: SyncedDevice, createdAt: number) =>
  Effect.runPromise(
    topupRecords({
      kv: device.kv,
      operationStore: device.operations,
      inspector: recordingInspector().service,
    }).create({
      quoteId,
      mint,
      unit: sat,
      keysetId,
      amount: Amount.make(16),
      invoice,
      expiresAt: null,
      createdAt: UnixSeconds.make(createdAt),
      counter: null,
      locked: false,
    }),
  );

const runOn = <A>(
  device: SyncedDevice,
  wallet: ReturnType<typeof fakeWallet>,
  program: Effect.Effect<A, never, Topup | Scope.Scope>,
) =>
  Effect.runPromise(
    Effect.andThen(
      TestClock.adjust("1 second"),
      runOnTestClock(program, "5 seconds"),
    ).pipe(
      Effect.scoped,
      Effect.provide(
        Topup.layerWithoutDependencies.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(
                WalletInstances,
                WalletInstances.of({
                  loadFresh: () => Effect.die("not under test"),
                  get: () => Effect.succeed(wallet),
                }),
              ),
              Layer.succeed(KeyValueStore, device.kv),
              Layer.succeed(ProofStore, device.proofs),
              Layer.succeed(OperationStore, device.operations),
              recordingInspector().layer,
            ),
          ),
          Layer.merge(TestClock.layer()),
        ),
      ),
    ),
  );

const outcomeOf = (
  result: Effect.Effect<TopupReceipt, TopupAdoptError | TopupError>,
) =>
  Effect.map(Effect.result(result), (outcome) =>
    Result.isSuccess(outcome)
      ? `minted ${outcome.success.amount}`
      : outcome.failure._tag,
  );

const resume = (device: SyncedDevice, wallet: ReturnType<typeof fakeWallet>) =>
  runOn(
    device,
    wallet,
    Effect.gen(function* () {
      const handles = yield* (yield* Topup).resumePending();
      return yield* Effect.forEach(handles, ({ result }) => outcomeOf(result));
    }),
  );

const adopt = (device: SyncedDevice, wallet: ReturnType<typeof fakeWallet>) =>
  runOn(
    device,
    wallet,
    Effect.flatMap(Topup, (topup) =>
      outcomeOf(
        topup.adopt(
          new PaidQuoteDraft({
            quoteId,
            mint,
            amount: Amount.make(16),
            invoice,
            expiresAt: null,
            locked: false,
          }),
        ),
      ),
    ),
  );

const operationOn = async (device: SyncedDevice): Promise<StoredOperation> => {
  const [operation] = await Effect.runPromise(device.operations.loadAll);
  assert(operation !== undefined);
  return operation;
};

const secretsOn = async (device: SyncedDevice) =>
  (await Effect.runPromise(device.proofs.all)).map(({ secret }) => secret);

/** Proofs in the fake stores date from second 1. */
const setup = async (createdAt = 1) => {
  const { devices, sync } = syncedDevices();
  const [phone, desktop] = devices;
  await writePending(phone, createdAt);
  sync();
  return { phone, desktop, sync, ...paidMint() };
};

describe("Topup watched by two devices of one account", () => {
  it("keeps the record open when the winner's claim has not synced yet", async () => {
    const { phone, desktop, sync, deviceWallet, issued } = await setup();

    expect(await resume(phone, deviceWallet())).toEqual(["minted 16"]);
    expect(await resume(desktop, deviceWallet())).toEqual([
      "QuoteAlreadyIssued",
    ]);
    expect((await operationOn(desktop)).status).toBe("pending");

    sync();
    for (const device of [phone, desktop]) {
      expect((await operationOn(device)).status).toBe("done");
      expect(await secretsOn(device)).toEqual(["slot-1", "slot-2"]);
    }
    expect(issued()).toBe(1);
  });

  it("reports the winner's claim as its own once it syncs in", async () => {
    const { phone, desktop, sync, deviceWallet } = await setup();
    await resume(phone, deviceWallet());

    // The first look comes before the sync, the next one after it.
    const wallet = deviceWallet();
    let checks = 0;
    const outcome = await resume(desktop, {
      ...wallet,
      checkMintQuoteBolt11: (id) => {
        checks += 1;
        if (checks === 3) sync();
        return wallet.checkMintQuoteBolt11(id);
      },
    });

    expect(outcome).toEqual(["minted 16"]);
    expect((await operationOn(desktop)).status).toBe("done");
    expect(await secretsOn(desktop)).toEqual(["slot-1", "slot-2"]);
  });

  it.each([
    { name: "same slot", desktopCounter: 1 },
    { name: "different slots", desktopCounter: 101 },
  ])(
    "converges when the other device mints between the check and the mint call ($name)",
    async ({ desktopCounter }) => {
      const { phone, desktop, sync, deviceWallet, issued } = await setup();
      await setCounter(desktop, desktopCounter);

      const outcome = await resume(
        desktop,
        deviceWallet({
          beforeMint: async () => {
            await resume(phone, deviceWallet());
            sync();
          },
        }),
      );

      expect(outcome).toEqual(["minted 16"]);
      sync();
      for (const device of [phone, desktop]) {
        expect(await operationOn(device)).toMatchObject({
          status: "done",
          counter: 1,
        });
        expect(await secretsOn(device)).toEqual(["slot-1", "slot-2"]);
      }
      expect(issued()).toBe(1);
    },
  );

  it("waits while the mint is issuing the quote to the other device", async () => {
    const { phone, desktop, sync, deviceWallet, issued } = await setup();

    const wallet = deviceWallet({ pendingFirst: true });
    let mintCalls = 0;
    const outcome = await resume(desktop, {
      ...wallet,
      mintProofsBolt11: async (...args) => {
        mintCalls += 1;
        try {
          return await wallet.mintProofsBolt11(...args);
        } finally {
          await resume(phone, deviceWallet());
          sync();
        }
      },
    });

    expect(outcome).toEqual(["minted 16"]);
    expect(mintCalls).toBe(1);
    expect(issued()).toBe(1);
    expect((await operationOn(desktop)).status).toBe("done");
  });

  it("gets the winner's proofs back after it lost the response and the loser moved the shared slot", async () => {
    const { phone, desktop, sync, deviceWallet, issued } = await setup();
    await setCounter(desktop, 101);

    const loser = await resume(
      desktop,
      deviceWallet({
        beforeMint: async () => {
          expect(
            await resume(phone, deviceWallet({ loseResponse: true })),
          ).toEqual(["MintUnreachable"]);
        },
      }),
    );
    expect(loser).toEqual(["QuoteAlreadyIssued"]);
    // The loser's later write wins the shared slot.
    await Effect.runPromise(
      desktop.operations.update((await operationOn(desktop)).id, {
        counter: 101,
      }),
    );
    sync();
    expect(await operationOn(phone)).toMatchObject({
      status: "pending",
      counter: 101,
    });

    expect(await resume(phone, deviceWallet())).toEqual(["minted 16"]);
    sync();
    expect(await operationOn(desktop)).toMatchObject({
      status: "done",
      counter: 1,
    });
    expect(await secretsOn(desktop)).toEqual(["slot-1", "slot-2"]);
    expect(issued()).toBe(1);
  });

  it("gets every proof back when the loser's slot overlaps the winner's", async () => {
    const { phone, desktop, sync, deviceWallet } = await setup();
    await setCounter(desktop, 2);

    expect(
      await resume(
        desktop,
        deviceWallet({
          beforeMint: async () => {
            await resume(phone, deviceWallet({ loseResponse: true }));
          },
        }),
      ),
    ).toEqual(["QuoteAlreadyIssued"]);
    sync();

    expect(await resume(phone, deviceWallet())).toEqual(["minted 16"]);
    expect(await secretsOn(phone)).toEqual(["slot-1", "slot-2"]);
  });

  it.each([{ slotSynced: true }, { slotSynced: false }])(
    "never takes older proofs in its reused slot for the winner's (slot synced: $slotSynced)",
    async ({ slotSynced }) => {
      const { phone, desktop, sync, deviceWallet, signOther } =
        await setup(1000);
      signOther(1);
      const older = toNewProofs(
        [proof(16, "slot-1")],
        mint,
        sat,
        "available",
        null,
      );
      assert(older !== null);
      await Effect.runPromise(desktop.proofs.write({ insert: older }));
      await setCounter(phone, 101);

      const outcome = await resume(
        desktop,
        deviceWallet({
          beforeMint: async () => {
            await resume(phone, deviceWallet({ loseResponse: true }));
            if (slotSynced) sync();
          },
        }),
      );

      expect(outcome).toEqual([
        slotSynced ? "minted 16" : "QuoteAlreadyIssued",
      ]);
      expect((await operationOn(desktop)).status).toBe(
        slotSynced ? "done" : "pending",
      );
      if (slotSynced) expect(await secretsOn(desktop)).toContain("slot-101");
    },
  );

  it.each([
    { clocks: "aligned", createdAt: 1 },
    { clocks: "skewed", createdAt: 10 },
  ])(
    "stays open until the mint answers for every proof ($clocks clocks)",
    async ({ createdAt }) => {
      const { phone, deviceWallet } = await setup(createdAt);
      await resume(phone, deviceWallet({ loseResponse: true }));

      expect(
        await resume(
          phone,
          deviceWallet({
            stateOf: (secret) => (secret === "slot-2" ? "PENDING" : "UNSPENT"),
          }),
        ),
      ).toEqual(["MintRejected"]);
      expect((await operationOn(phone)).status).toBe("pending");
      expect(await secretsOn(phone)).toEqual(["slot-1"]);

      expect(await resume(phone, deviceWallet())).toEqual(["minted 16"]);
      expect(await secretsOn(phone)).toEqual(["slot-1", "slot-2"]);
    },
  );

  it("stores the proofs still missing when only some of them synced in", async () => {
    const { phone, deviceWallet } = await setup();
    await resume(phone, deviceWallet({ loseResponse: true }));
    const [row] =
      toNewProofs([proof(8, "slot-2")], mint, sat, "available", null) ?? [];
    assert(row !== undefined);
    await Effect.runPromise(phone.proofs.write({ insert: [row] }));

    expect(await resume(phone, deviceWallet())).toEqual(["minted 16"]);
    expect([...(await secretsOn(phone))].sort()).toEqual(["slot-1", "slot-2"]);
  });

  it("keeps its slot when the mint cannot confirm the quote after a collision", async () => {
    const { phone, deviceWallet, issued } = await setup();
    const wallet = deviceWallet({ loseResponse: true });
    let answered = false;
    const outcome = await resume(phone, {
      ...wallet,
      mintProofsBolt11: async (...args) => {
        await wallet.mintProofsBolt11(...args).catch(() => undefined);
        answered = true;
        throw new MintOperationError(11005, "outputs already signed");
      },
      checkMintQuoteBolt11: (id) =>
        answered
          ? Promise.reject(new TypeError("Failed to fetch"))
          : wallet.checkMintQuoteBolt11(id),
    });
    expect(outcome).toEqual(["MintUnreachable"]);
    expect((await operationOn(phone)).counter).toBe(1);

    expect(await resume(phone, deviceWallet())).toEqual(["minted 16"]);
    expect(issued()).toBe(1);
  });

  it("writes nothing to a record the winner closed", async () => {
    const { phone, desktop, sync, deviceWallet } = await setup();
    const patches: OperationPatch[] = [];
    const watched: SyncedDevice = {
      ...desktop,
      operations: {
        ...desktop.operations,
        update: (id, patch) => {
          patches.push(patch);
          return desktop.operations.update(id, patch);
        },
      },
    };

    const outcome = await resume(
      watched,
      deviceWallet({
        beforeMint: async () => {
          await resume(phone, deviceWallet());
          sync();
        },
      }),
    );

    expect(outcome).toEqual(["minted 16"]);
    // Its own reservation before the mint call, and nothing after it.
    expect(patches).toEqual([{ counter: 1 }]);
  });

  it("trusts a record closed meanwhile over a late PAID answer", async () => {
    const { phone, desktop, sync, deviceWallet, issued } = await setup();
    await setCounter(desktop, 101);
    // Reserved, then offline: the mint call never arrived.
    await resume(desktop, {
      ...deviceWallet(),
      mintProofsBolt11: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    // The phone has not seen that reservation.
    const wallet = deviceWallet();
    let checks = 0;
    const outcome = await resume(desktop, {
      ...wallet,
      checkMintQuoteBolt11: async (id) => {
        const answer = await wallet.checkMintQuoteBolt11(id);
        checks += 1;
        if (checks === 2) {
          await resume(phone, deviceWallet());
          sync();
        }
        return answer;
      },
    });

    expect(outcome).toEqual(["minted 16"]);
    expect(issued()).toBe(1);
    sync();
    for (const device of [phone, desktop])
      expect(await operationOn(device)).toMatchObject({
        status: "done",
        counter: 1,
      });
  });

  it("leaves a record closed during its collision probe alone", async () => {
    const { phone, desktop, sync, deviceWallet, issued } = await setup();
    await setCounter(desktop, 101);
    const wallet = deviceWallet();
    let restores = 0;
    const outcome = await resume(desktop, {
      ...wallet,
      mintProofsBolt11: () =>
        Promise.reject(new MintOperationError(11005, "outputs already signed")),
      restore: async (...args) => {
        restores += 1;
        if (restores === 1) {
          await resume(phone, deviceWallet());
          sync();
        }
        return wallet.restore(...args);
      },
    });

    expect(outcome).toEqual(["minted 16"]);
    expect(issued()).toBe(1);
    sync();
    for (const device of [phone, desktop])
      expect(await operationOn(device)).toMatchObject({
        status: "done",
        counter: 1,
      });
  });

  it("closes a record again after a device whose clock is ahead reopened it", async () => {
    const { phone, desktop, sync, deviceWallet, issued } = await setup();
    await resume(phone, deviceWallet());
    sync();
    await writePending(desktop, 60);
    sync();

    expect(await resume(desktop, deviceWallet())).toEqual(["minted 16"]);
    sync();
    for (const device of [phone, desktop])
      expect(await operationOn(device)).toMatchObject({
        status: "done",
        counter: 1,
      });
    expect(issued()).toBe(1);
  });

  it("adopts a quote again without reopening the record another device closed", async () => {
    const { devices, sync } = syncedDevices();
    const [phone, desktop] = devices;
    const { deviceWallet, issued } = paidMint();
    const wallet = deviceWallet();
    let checks = 0;

    const outcome = await adopt(desktop, {
      ...wallet,
      checkMintQuoteBolt11: async (id) => {
        const answer = await wallet.checkMintQuoteBolt11(id);
        checks += 1;
        if (checks === 1) {
          expect(await adopt(phone, deviceWallet())).toBe("minted 16");
          sync();
        }
        return answer;
      },
    });

    expect(outcome).toBe("QuoteAlreadyIssued");
    expect(issued()).toBe(1);
    sync();
    for (const device of [phone, desktop])
      expect(await operationOn(device)).toMatchObject({
        status: "done",
        counter: 1,
      });
  });

  it("recovers its own claim even if another device's older release closed the record as failed", async () => {
    const { phone, desktop, sync, deviceWallet } = await setup();
    await resume(phone, deviceWallet({ loseResponse: true }));
    await Effect.runPromise(
      desktop.operations.update((await operationOn(desktop)).id, {
        status: "failed",
      }),
    );
    sync();
    expect((await operationOn(phone)).status).toBe("failed");

    expect(await resume(phone, deviceWallet())).toEqual(["minted 16"]);
    expect((await operationOn(phone)).status).toBe("done");
    expect(await resume(phone, deviceWallet())).toEqual([]);
  });

  it("finishes a claim whose device never came back, from the synced slot", async () => {
    const { phone, desktop, sync, deviceWallet, issued } = await setup();
    await resume(phone, deviceWallet({ loseResponse: true }));
    sync();

    expect(await resume(desktop, deviceWallet())).toEqual(["minted 16"]);
    expect(await secretsOn(desktop)).toEqual(["slot-1", "slot-2"]);
    expect(issued()).toBe(1);
  });

  it("never closes the record as failed when the winner already spent the proofs", async () => {
    const { phone, desktop, sync, deviceWallet } = await setup();
    await resume(phone, deviceWallet({ loseResponse: true }));
    sync();
    await resume(phone, deviceWallet());

    expect(
      await resume(desktop, deviceWallet({ stateOf: () => "SPENT" })),
    ).toEqual(["QuoteAlreadyIssued"]);
    sync();
    expect((await operationOn(phone)).status).toBe("done");
  });
});
