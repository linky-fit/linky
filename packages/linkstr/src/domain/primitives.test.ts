import { Schema } from "effect";
import { isPubkey, RelayUrl } from "./primitives";

describe("RelayUrl", () => {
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
  it("rejects an x coordinate with no curve point", () => {
    // x = 5 has no point on secp256k1; x = 1 has one.
    expect(isPubkey("0".repeat(63) + "1")).toBe(true);
    expect(isPubkey("0".repeat(63) + "5")).toBe(false);
  });
});
