import { Result, Schema } from "effect";
import { isPubkey, Pubkey, RelayUrl } from "./primitives";

describe("RelayUrl", () => {
  it.each([
    "wss://relay.example/path",
    "ws://localhost:7777",
    "ws://[::1]:7777",
  ])("accepts %s", (url) => {
    expect(Schema.is(RelayUrl)(url)).toBe(true);
  });
  it.each([
    "ws://relay.example",
    "https://relay.example",
    "relay.example",
    "ws://localhost.evil.test",
    "wss://user:secret@relay.example",
  ])("rejects %s", (url) => {
    expect(Schema.is(RelayUrl)(url)).toBe(false);
  });
});

describe("Pubkey", () => {
  it.each(["abc", "zz".repeat(32), "A".repeat(64)])(
    "fails %j as a schema issue when every check runs",
    (malformed) => {
      const result = Schema.decodeUnknownResult(Pubkey)(malformed, {
        errors: "all",
      });
      expect(Result.isFailure(result)).toBe(true);
    },
  );

  it("rejects an x coordinate with no curve point", () => {
    // x = 5 has no point on secp256k1; x = 1 has one.
    expect(isPubkey("0".repeat(63) + "1")).toBe(true);
    expect(isPubkey("0".repeat(63) + "5")).toBe(false);
  });
});
