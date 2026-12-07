import { MintOperationError } from "@cashu/cashu-ts";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { CurrencyUnit, KeysetId, MintUrl } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { makeInMemoryKeyValueStore } from "../ports/inMemoryKeyValueStore";
import { recoverFromCollision } from "./collisionRecovery";
import { readCounter } from "./counters";

const scope = {
  mint: MintUrl.make("https://mint.example"),
  unit: CurrencyUnit.make("sat"),
  keysetId: KeysetId.make("009a1f293253e41e"),
};

describe("recoverFromCollision", () => {
  it("scans multiple 100-slot windows in one pass via probeLastSignedCounter without unblinding", async () => {
    const kv = makeInMemoryKeyValueStore();
    const inspector = Effect.runSync(Inspector.orNoop);
    const restoreSpy = vi.fn();
    // Signed through counter 630 (268 slots ahead of counter 363).
    const probeSpy = vi.fn(async (start: number, count: number) => {
      const end = start + count - 1;
      if (start > 630) return null;
      return Math.min(end, 630);
    });
    const wallet: Pick<LoadedWallet, "restore" | "probeLastSignedCounter"> = {
      restore: restoreSpy,
      probeLastSignedCounter: probeSpy,
    };

    const next = await Effect.runPromise(
      recoverFromCollision(
        { kv, inspector, wallet, scope, fallbackBump: 128 },
        363,
        new MintOperationError(
          11002,
          "outputs have already been signed before",
        ),
      ),
    );

    expect(next).toBe(631);
    expect(await Effect.runPromise(readCounter(kv, scope))).toBe(631);
    expect(restoreSpy).not.toHaveBeenCalled();
    expect(probeSpy.mock.calls).toEqual([
      [363, 100, scope.keysetId],
      [463, 100, scope.keysetId],
      [563, 100, scope.keysetId],
      [631, 100, scope.keysetId],
    ]);
  });
});
