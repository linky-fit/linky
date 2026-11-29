import { describe, expect, it } from "vitest";
import { resolveSaltedId, saltedId } from "./saltedId";

const salt = "device-salt";
const idOf = (url: string) => saltedId(url, salt);
const relay = "wss://relay.example";

describe("resolveSaltedId", () => {
  it("finds the candidate the id names", () => {
    expect(
      resolveSaltedId(idOf(relay), ["wss://other.example", relay], idOf),
    ).toEqual({ _tag: "Found", value: relay });
  });

  it("names nothing when no candidate matches", () => {
    expect(resolveSaltedId(idOf(relay), ["wss://other.example"], idOf)).toEqual(
      { _tag: "NotFound" },
    );
  });

  it("waits while the candidates are still loading, instead of calling the id unknown", () => {
    expect(resolveSaltedId(idOf(relay), null, idOf)).toEqual({
      _tag: "Loading",
    });
  });
});
