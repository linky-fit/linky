import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  deriveOwnerMnemonicsFromMasterSecret,
  type OwnerMnemonicRequest,
} from "./derive";
import { MasterSecret } from "./domain";

const TEST_SEED = MasterSecret.make(
  new Uint8Array(Array.from({ length: 64 }, (_, i) => (i + 1) % 256)),
);

describe("identity derivation", () => {
  it("keeps the error tracker owner deterministic and separate from app lanes", async () => {
    const requests = [
      { role: "meta" },
      { role: "identity" },
      { role: "contacts" },
      { role: "cashu" },
      { role: "transactions" },
      { role: "messages" },
      { role: "errorTracker" },
    ] satisfies OwnerMnemonicRequest[];
    const mnemonics = await Effect.runPromise(
      deriveOwnerMnemonicsFromMasterSecret(TEST_SEED, requests),
    );
    const [tracker] = await Effect.runPromise(
      deriveOwnerMnemonicsFromMasterSecret(TEST_SEED, [
        { role: "errorTracker" },
      ]),
    );
    expect(tracker).toBe(
      "decorate business lift trust month music sentence lottery music crush silent forward",
    );
    expect(tracker).toBe(mnemonics.at(-1));
    expect(new Set(mnemonics).size).toBe(requests.length);
    expect(tracker?.split(/\s+/)).toHaveLength(12);
  });
});
