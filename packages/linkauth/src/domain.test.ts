import { getPublicKey } from "nostr-tools/pure";
import { describe, expect, it } from "vitest";
import { parseDomainDocument } from "./domain.js";
import { AUDIENCE, documentFor, newKey } from "./testing/fixtures.js";

const pubkey = getPublicKey(newKey());
const parse = (overrides: Record<string, unknown>, origin = AUDIENCE) =>
  parseDomainDocument(documentFor(pubkey, overrides), origin);

describe("parseDomainDocument", () => {
  it("accepts a valid document and normalizes what it returns", () => {
    expect(
      parse({ name: "  Shop  ", callbacks: [`${AUDIENCE}/a`, AUDIENCE + "/"] }),
    ).toEqual({
      ok: true,
      domain: {
        name: "Shop",
        icon: `${AUDIENCE}/icon.png`,
        pubkey,
        relays: ["wss://relay.shop.example"],
        callbacks: [`${AUDIENCE}/a`, `${AUDIENCE}/`],
      },
    });
  });

  it.each([
    ["a name with a bidi override", { name: "Shop\u202Ekna" }, "bad-name"],
    ["a cross-origin icon", { icon: "https://cdn.example/i.png" }, "bad-icon"],
    ["a pubkey off the curve", { pubkey: "0".repeat(64) }, "bad-pubkey"],
    [
      "a ws relay on a public origin",
      { relays: ["ws://r.example"] },
      "bad-relays",
    ],
    [
      "a cross-origin callback",
      { callbacks: ["https://evil.example/cb"] },
      "bad-callbacks",
    ],
  ])("rejects %s", (_name, overrides, problem) => {
    expect(parse(overrides)).toEqual({ ok: false, problem });
  });

  it("allows ws relays and an http icon only for a localhost origin", () => {
    const local = "http://localhost:5173";
    const result = parseDomainDocument(
      documentFor(pubkey, {
        icon: `${local}/i.png`,
        relays: ["ws://localhost:7777"],
        callbacks: [`${local}/cb`],
      }),
      local,
    );
    expect(result.ok).toBe(true);
  });
});
