import { describe, expect, it } from "vitest";
import { resolveSaltedId, saltedId, saltedIndex } from "./saltedId";

const salt = "device-salt";
const idOf = (url: string) => saltedId(url, salt);
const relay = "wss://relay.example";
const relays = saltedIndex(["wss://other.example", relay], idOf);

describe("resolveSaltedId", () => {
  it("finds the item the id names", () => {
    expect(resolveSaltedId(idOf(relay), relays)).toEqual({
      _tag: "Found",
      value: relay,
    });
  });

  it("names nothing when no item matches", () => {
    expect(resolveSaltedId(idOf("wss://gone.example"), relays)).toEqual({
      _tag: "NotFound",
    });
  });

  it("waits while the list is still loading, instead of calling the id unknown", () => {
    expect(resolveSaltedId(idOf(relay), null)).toEqual({ _tag: "Loading" });
  });

  it("resolves each list by its own items", () => {
    const servers = saltedIndex(["wss://evolu.example"], idOf);
    expect(resolveSaltedId(idOf("wss://evolu.example"), servers)._tag).toBe(
      "Found",
    );
    expect(resolveSaltedId(idOf("wss://evolu.example"), relays)._tag).toBe(
      "NotFound",
    );
    expect(resolveSaltedId(idOf(relay), servers)._tag).toBe("NotFound");
  });
});
