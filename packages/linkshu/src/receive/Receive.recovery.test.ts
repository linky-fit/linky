import { getEncodedToken, Mint, Wallet } from "@cashu/cashu-ts";
import { Effect, Layer, Result } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CurrencyUnit, KeysetId, MintUrl } from "../domain/primitives";
import { deterministicCounterKey } from "../internal/counters";
import {
  makeWalletInstances,
  WalletInstances,
} from "../mint/internal/WalletInstances";
import { loadWallet } from "../mint/internal/loadWallet";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import { RestoreDraft } from "../restore/domain";
import { Restore } from "../restore/Restore";
import { recordingInspector } from "../testing/inspector";
import { brokenOffAnswer, MiniMint } from "../testing/miniMint";
import { freshStorage } from "../testing/storage";
import type { Storage } from "../testing/storage";
import { ReceiveDraft } from "./domain";
import { Receive } from "./Receive";

const MINT = "https://mint.example";
const mint = MintUrl.make(MINT);
const seed = new Uint8Array(64).fill(7);
const SWAP = "/v1/swap";

/** One app launch over `storage`: its own wallet cache. */
const launch = (storage: Storage) => {
  const layer = Layer.mergeAll(
    Receive.layerWithoutDependencies,
    Restore.layerWithoutDependencies,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          WalletInstances,
          WalletInstances.of(
            makeWalletInstances(
              storage.kv,
              (mintUrl, unit) =>
                loadWallet({ Mint, Wallet, mintUrl, unit, bip39seed: seed }),
              storage.proofs.findOldestByKeysets,
            ),
          ),
        ),
        Layer.succeed(KeyValueStore, storage.kv),
        Layer.succeed(ProofStore, storage.proofs),
        Layer.succeed(OperationStore, storage.operations),
        recordingInspector().layer,
      ),
    ),
  );
  const run = <A>(program: Effect.Effect<A, never, Receive | Restore>) =>
    Effect.runPromise(program.pipe(Effect.provide(layer)));
  return {
    /** "received", or the tag of the failure. */
    receive: (text: string) =>
      run(
        Effect.flatMap(Receive, (receive) =>
          Effect.result(receive.receive(new ReceiveDraft({ text }))),
        ),
      ).then((result) =>
        Result.isSuccess(result) ? "received" : result.failure._tag,
      ),
    resume: () =>
      run(Effect.flatMap(Receive, (receive) => receive.resumeDeferred())).then(
        (results) => results.map(({ status }) => status),
      ),
    restore: (...mints: MintUrl[]) =>
      run(
        Effect.flatMap(Restore, (restore) =>
          restore.restore(new RestoreDraft({ mints })),
        ),
      ),
  };
};

const balance = async ({ proofs }: Storage): Promise<number> =>
  (await Effect.runPromise(proofs.all))
    .filter(({ state }) => state === "available")
    .reduce((sum, { amount }) => sum + amount, 0);

const setup = () => {
  const miniMint = new MiniMint();
  const keyset = miniMint.addKeyset();
  vi.stubGlobal("fetch", miniMint.fetch);
  const tokenOf = (label: string, id = keyset, unit = "sat") =>
    getEncodedToken({
      mint: MINT,
      unit,
      proofs: miniMint.issue(id, [4, 1], label),
    });
  return {
    miniMint,
    keyset,
    tokenOf,
    token: tokenOf("src"),
    storage: freshStorage(),
  };
};

afterEach(() => vi.unstubAllGlobals());

describe("a receive cut short", () => {
  it.each([
    ["a lost answer", undefined],
    ["an answer broken off after the mint signed", brokenOffAnswer],
  ])("is finished by the same text after %s", async (_, lost) => {
    const { miniMint, storage, token } = setup();
    miniMint.loseNextAnswer(SWAP, lost);

    expect(await launch(storage).receive(token)).toBe("MintUnreachable");
    expect(await launch(storage).receive(token)).toBe("received");

    expect(await balance(storage)).toBe(5);
  });

  it("is retried by the same launch after the mint's proxy refused it", async () => {
    const { miniMint, storage, token } = setup();
    miniMint.onNext(SWAP, () => new Response("slow down", { status: 429 }));
    const app = launch(storage);

    expect(await app.receive(token)).toBe("MintUnreachable");
    expect(await app.receive(token)).toBe("received");
    expect(await balance(storage)).toBe(5);
  });

  it("does not call the token spent while the mint refuses to restore it", async () => {
    const { miniMint, storage, token } = setup();
    miniMint.loseNextAnswer(SWAP);
    await launch(storage).receive(token);
    miniMint.onNext("/v1/restore", () => new Response("", { status: 429 }));

    expect(await launch(storage).receive(token)).toBe("MintUnreachable");
    expect(await launch(storage).receive(token)).toBe("received");
    expect(await balance(storage)).toBe(5);
  });

  it("comes back after its keyset was rotated out twice", async () => {
    const { miniMint, storage, token } = setup();
    miniMint.addKeyset();
    miniMint.loseNextAnswer(SWAP);
    await launch(storage).receive(token);
    miniMint.addKeyset();

    expect(await launch(storage).receive(token)).toBe("received");
    expect(await balance(storage)).toBe(5);
  });
});

describe("a mint that rotates its keyset while the app runs", () => {
  it.each(["the old", "the new"])("still receives tokens of %s", async (of) => {
    const { miniMint, storage, tokenOf } = setup();
    const app = launch(storage);
    expect(await app.receive(tokenOf("warm"))).toBe("received");
    const next = miniMint.addKeyset();

    const text = of === "the old" ? tokenOf("late") : tokenOf("late", next);
    expect(await app.receive(text)).toBe("received");
    expect(await balance(storage)).toBe(10);
  });

  it("receives a token it had deferred", async () => {
    const { miniMint, storage, token, tokenOf } = setup();
    const app = launch(storage);
    await app.receive(tokenOf("warm"));
    miniMint.onNext("/v1/checkstate", () => new Response("", { status: 503 }));
    expect(await app.receive(token)).toBe("ReceiveDeferred");
    miniMint.addKeyset();

    expect(await app.resume()).toEqual(["received"]);
    expect(await balance(storage)).toBe(10);
  });
});

describe("a mint that serves no sat keyset", () => {
  it("does not end the restore of the other mints", async () => {
    const { miniMint, storage, token } = setup();
    miniMint.loseNextAnswer(SWAP);
    await launch(storage).receive(token);
    const usdOnly = new MiniMint();
    usdOnly.addKeyset("usd");
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      (url.startsWith(MINT) ? miniMint : usdOnly).fetch(url, init),
    );
    const other = MintUrl.make("https://usd.example");

    const report = await launch(storage).restore(other, mint);

    expect(report.unavailableMints).toEqual([other]);
    expect(await balance(storage)).toBe(5);
  });

  it("does not keep a token of another unit from being received", async () => {
    const { miniMint, storage, tokenOf, keyset } = setup();
    miniMint.intercept = () => {
      throw new TypeError("offline");
    };
    await launch(storage).receive(tokenOf("bad", keyset, "foo"));
    await launch(storage).receive(tokenOf("good"));
    miniMint.intercept = () => undefined;

    expect(await launch(storage).resume()).toEqual(["pending", "received"]);
    expect(await balance(storage)).toBe(5);
  });
});

it("restores an orphan behind a gap the scan would not cross on its own", async () => {
  const { miniMint, keyset, storage, token } = setup();
  await Effect.runPromise(
    storage.kv.set(
      deterministicCounterKey({
        mint,
        unit: CurrencyUnit.make("sat"),
        keysetId: KeysetId.make(keyset),
      }),
      "450",
    ),
  );
  miniMint.loseNextAnswer(SWAP);
  await launch(storage).receive(token);

  await launch(storage).restore(mint);
  expect(await balance(storage)).toBe(5);
});
