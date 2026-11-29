import { Schema } from "effect";
import { isPubkey, RelayUrl } from "./primitives";

describe("RelayUrl", () => {
  it.each([
    "wss://relay.example/path",
    "ws://localhost:7777",
    "ws://127.0.0.1:7777",
    "ws://[::1]:7777",
  ])("accepts %s", (url) => {
    expect(Schema.is(RelayUrl)(url)).toBe(true);
  });
  it.each([
    "ws://relay.example",
    "https://relay.example",
    "relay.example",
    "ws://localhost.evil.test",
    "ws://192.168.1.1",
    "wss://user:secret@relay.example",
    "wss://relay.example/#fragment",
  ])("rejects %s", (url) => {
    expect(Schema.is(RelayUrl)(url)).toBe(false);
  });
});

describe("Pubkey", () => {
  // x = 5 has no point on secp256k1; x = 1 has one.
  const offCurve = "0".repeat(63) + "5";
  const onCurve = "0".repeat(63) + "1";

  it("answers the same for a key it checked before", () => {
    for (let round = 0; round < 2; round += 1) {
      expect(isPubkey(onCurve)).toBe(true);
      expect(isPubkey(offCurve)).toBe(false);
    }
  });
});
