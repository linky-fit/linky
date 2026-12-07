import { encodeNpub, Pubkey } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import {
  buildUnknownContactId,
  normalizePubkeyHex,
  readUnknownContactIdPubkey,
} from "./contactIdentity";

describe("normalizePubkeyHex", () => {
  const pubkey = Pubkey.make("a".repeat(64));

  it("canonicalizes hex and npub forms", () => {
    expect(normalizePubkeyHex(` ${"A".repeat(64)} `)).toBe(pubkey);
    expect(normalizePubkeyHex(encodeNpub(pubkey))).toBe(pubkey);
  });

  it("rejects malformed and off-curve keys", () => {
    expect(normalizePubkeyHex("f".repeat(64))).toBeNull();
    expect(normalizePubkeyHex("not-a-pubkey")).toBeNull();
    expect(normalizePubkeyHex(null)).toBeNull();
  });
});

describe("unknown contact ids", () => {
  it("round-trips the peer pubkey", () => {
    const pubkey = "a".repeat(64);
    const contactId = buildUnknownContactId(pubkey);

    expect(contactId).not.toBeNull();
    expect(readUnknownContactIdPubkey(contactId)).toBe(pubkey);
  });
});
