import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { describe, expect, it } from "vitest";
import { MAX_WATCHERS, parseWatchers } from "./watchers";

const user = makeIdentity().pubkey;

describe("parseWatchers", () => {
  it("reads npubs separated by lines, commas or spaces, without repeats", () => {
    const [a, b] = [makeIdentity().pubkey, makeIdentity().pubkey];
    expect(
      parseWatchers(`${encodeNpub(a)}\n ${encodeNpub(b)}, ${encodeNpub(a)}`),
    ).toEqual([a, b]);
    expect(parseWatchers("  ")).toEqual([]);
  });

  it("rejects anything that is no npub, and too many", () => {
    expect(parseWatchers("npub1nope")).toBeNull();
    expect(parseWatchers(user)).toBeNull();
    expect(
      parseWatchers(
        Array.from({ length: MAX_WATCHERS + 1 }, () =>
          encodeNpub(makeIdentity().pubkey),
        ).join("\n"),
      ),
    ).toBeNull();
  });
});
