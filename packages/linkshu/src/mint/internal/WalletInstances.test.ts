import { Keyset } from "@cashu/cashu-ts";
import { Effect, Exit } from "effect";
import {
  Amount,
  CurrencyUnit,
  KeysetId,
  MintUrl,
  ProofId,
  UnixSeconds,
} from "../../domain/primitives";
import type { KeyValueStoreService } from "../../ports/KeyValueStore";
import { StoredProof } from "../../ports/ProofStore";
import {
  fakeKeyChain,
  fakeWallet as stubWallet,
} from "../../testing/fakeWallet";
import type { LoadedWallet } from "./WalletInstances";
import { makeWalletInstances } from "./WalletInstances";
const sat = CurrencyUnit.make("sat");

const stubKv = (sets: Array<[string, string]>): KeyValueStoreService => ({
  get: () => Effect.succeed(null),
  set: (key, value) =>
    Effect.sync(() => {
      sets.push([key, value]);
    }),
  remove: () => Effect.die("not under test"),
  listKeys: () => Effect.die("not under test"),
  tryAcquireLease: () => Effect.die("not under test"),
  renewLease: () => Effect.die("not under test"),
  releaseLease: () => Effect.die("not under test"),
});

describe("keyset ownership", () => {
  const honest = MintUrl.make("https://honest.example");
  const impostor = MintUrl.make("https://impostor.example");
  const keyset = "00ad268c4d1f5826";

  const listing = (active = true): LoadedWallet =>
    stubWallet({
      keysetId: keyset,
      keyChain: fakeKeyChain([new Keyset(keyset, "sat", active)]),
    });

  const heldAt = (holder: MintUrl, createdAt: number): StoredProof =>
    new StoredProof({
      id: ProofId.make(`${holder}-${createdAt}`),
      mint: holder,
      unit: sat,
      keysetId: KeysetId.make(keyset),
      amount: Amount.make(1),
      secret: `secret-${holder}-${createdAt}`,
      C: "02" + "cd".repeat(32),
      dleq: null,
      state: "available",
      operationId: null,
      createdAt: UnixSeconds.make(createdAt),
    });

  const rejectedBy = (holder: MintUrl) =>
    Exit.fail(
      expect.objectContaining({
        _tag: "MintRejected",
        mint: impostor,
        detail: `its keyset belongs to ${holder}`,
      }),
    );

  it("rejects a mint listing a keyset held at another mint and does not record it as seen", async () => {
    const sets: Array<[string, string]> = [];
    const asked: Array<ReadonlyArray<string>> = [];
    const instances = makeWalletInstances(
      stubKv(sets),
      () => Promise.resolve(listing()),
      (keysetIds) => {
        asked.push(keysetIds);
        return Effect.succeed([heldAt(honest, 1)]);
      },
    );

    expect(await Effect.runPromiseExit(instances.get(impostor, sat))).toEqual(
      rejectedBy(honest),
    );
    expect(sets).toEqual([]);
    expect(asked).toEqual([[keyset]]);
  });

  it("checks inactive keysets too, so an impostor cannot restore through them", async () => {
    const instances = makeWalletInstances(
      stubKv([]),
      () => Promise.resolve(listing(false)),
      () => Effect.succeed([heldAt(honest, 1)]),
    );

    expect(await Effect.runPromiseExit(instances.get(impostor, sat))).toEqual(
      rejectedBy(honest),
    );
  });

  it("gives a keyset held at two mints to the holder of its oldest proof", async () => {
    const instances = makeWalletInstances(
      stubKv([]),
      () => Promise.resolve(listing()),
      () => Effect.succeed([heldAt(impostor, 2), heldAt(honest, 1)]),
    );

    expect(
      Exit.isSuccess(await Effect.runPromiseExit(instances.get(honest, sat))),
    ).toBe(true);
    expect(await Effect.runPromiseExit(instances.get(impostor, sat))).toEqual(
      rejectedBy(honest),
    );
  });

  it("rejects a cached wallet once synced proofs put its keyset at another mint", async () => {
    const proofs: StoredProof[] = [];
    const instances = makeWalletInstances(
      stubKv([]),
      () => Promise.resolve(listing()),
      () => Effect.sync(() => proofs),
    );

    await Effect.runPromise(instances.get(impostor, sat));
    proofs.push(heldAt(honest, 1));

    expect(await Effect.runPromiseExit(instances.get(impostor, sat))).toEqual(
      rejectedBy(honest),
    );
  });
});
