// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md

import {
  MintUnreachable,
  parseMintUrl,
  ReceiveReceipt,
  TokenAlreadyKnown,
} from "@linky-fit/linkshu";
import { Result, Schema } from "effect";
import { beforeEach, describe, expect, it } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import { drainLegacyAcceptedCashuToken } from "./legacyAcceptedTokenDrain";

const LEGACY_KEY = "linky.lastAcceptedCashuToken.v1";

const mint = parseMintUrl("https://mint.example");
if (mint === null) throw new Error("test mint url must parse");

const receipt = Schema.decodeUnknownSync(ReceiveReceipt)({
  amount: 21,
  mint: "https://mint.example",
  operationId: "op-1",
  tokenText: "cashuBdrained",
  unit: "sat",
});

describe("drainLegacyAcceptedCashuToken", () => {
  const received: string[] = [];
  let kv = memoryKv().kv;

  beforeEach(() => {
    kv = memoryKv().kv;
    received.length = 0;
  });

  it("deletes an empty leftover without calling receive", async () => {
    kv.setItem(LEGACY_KEY, "");

    await drainLegacyAcceptedCashuToken(kv, (text) => {
      received.push(text);
      return Promise.resolve(Result.succeed(receipt));
    });

    expect(kv.getItem(LEGACY_KEY)).toBeNull();
    expect(received).toEqual([]);
  });

  it("receives a remembered token and deletes the key", async () => {
    kv.setItem(LEGACY_KEY, " cashuBremembered ");

    await drainLegacyAcceptedCashuToken(kv, (text) => {
      received.push(text);
      return Promise.resolve(Result.succeed(receipt));
    });

    expect(received).toEqual(["cashuBremembered"]);
    expect(kv.getItem(LEGACY_KEY)).toBeNull();
  });

  it("deletes the key on a definitive failure (already known)", async () => {
    kv.setItem(LEGACY_KEY, "cashuBknown");

    await drainLegacyAcceptedCashuToken(kv, () =>
      Promise.resolve(
        Result.fail(new TokenAlreadyKnown({ operationId: null })),
      ),
    );

    expect(kv.getItem(LEGACY_KEY)).toBeNull();
  });

  it("keeps the key when the mint is unreachable", async () => {
    kv.setItem(LEGACY_KEY, "cashuBretry");

    await drainLegacyAcceptedCashuToken(kv, () =>
      Promise.resolve(Result.fail(new MintUnreachable({ detail: null, mint }))),
    );

    expect(kv.getItem(LEGACY_KEY)).toBe("cashuBretry");
  });

  it("keeps the key when receive rejects (runtime shutdown)", async () => {
    kv.setItem(LEGACY_KEY, "cashuBinterrupted");

    await drainLegacyAcceptedCashuToken(kv, () =>
      Promise.reject(new Error("runtime disposed")),
    );

    expect(kv.getItem(LEGACY_KEY)).toBe("cashuBinterrupted");
  });
});
