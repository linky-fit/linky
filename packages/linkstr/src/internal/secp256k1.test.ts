import { schnorr } from "@noble/curves/secp256k1";
import { bytesToHex } from "@noble/hashes/utils.js";
import { createECDH } from "node:crypto";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  verifyEvent,
} from "nostr-tools";
import { getConversationKey } from "nostr-tools/nip44";
import { describe, expect, it, vi } from "vitest";
import {
  clearVerifiedEventCache,
  installSchnorrBackend,
  signNostrEvent,
  isValidSecp256k1SecretKey,
  nip44ConversationKey,
  secp256k1PublicKey,
  verifyNostrEvent,
} from "./secp256k1";

describe("secp256k1 helpers", () => {
  it("validates secp256k1 secret key bounds against curve order n", () => {
    const zero = new Uint8Array(32);
    const one = new Uint8Array(32);
    one[31] = 1;
    const order = new Uint8Array([
      0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
      0xff, 0xff, 0xff, 0xfe, 0xba, 0xae, 0xdc, 0xe6, 0xaf, 0x48, 0xa0, 0x3b,
      0xbf, 0xd2, 0x5e, 0x8c, 0xd0, 0x36, 0x41, 0x41,
    ]);
    const orderMinusOne = Uint8Array.from(order);
    orderMinusOne[31] = 0x40;
    const allFf = new Uint8Array(32).fill(0xff);

    expect(isValidSecp256k1SecretKey(new Uint8Array(31))).toBe(false);
    expect(isValidSecp256k1SecretKey(new Uint8Array(33))).toBe(false);
    expect(isValidSecp256k1SecretKey(zero)).toBe(false);
    expect(isValidSecp256k1SecretKey(one)).toBe(true);
    expect(isValidSecp256k1SecretKey(orderMinusOne)).toBe(true);
    expect(isValidSecp256k1SecretKey(order)).toBe(false);
    expect(isValidSecp256k1SecretKey(allFf)).toBe(false);
  });

  it("matches nostr-tools getPublicKey and nip44 getConversationKey via native ECDH", () => {
    for (let i = 0; i < 20; i++) {
      const a = generateSecretKey();
      const b = generateSecretKey();
      const pubA = getPublicKey(a);
      const pubB = getPublicKey(b);

      expect(secp256k1PublicKey(a, createECDH)).toBe(pubA);
      expect(secp256k1PublicKey(b, createECDH)).toBe(pubB);

      const expectedAB = getConversationKey(a, pubB);
      const expectedBA = getConversationKey(b, pubA);
      expect(nip44ConversationKey(a, pubB, createECDH)).toEqual(expectedAB);
      expect(nip44ConversationKey(b, pubA, createECDH)).toEqual(expectedBA);
    }
  });

  it("caches verified Nostr signatures across fresh clones while rejecting tampered payloads", () => {
    clearVerifiedEventCache();
    const sk = generateSecretKey();
    const signed = finalizeEvent(
      { kind: 0, created_at: 1_700_000_000, tags: [], content: '{"name":"a"}' },
      sk,
    );
    const clone = () => ({
      id: signed.id,
      pubkey: signed.pubkey,
      created_at: signed.created_at,
      kind: signed.kind,
      tags: signed.tags.map((tag) => [...tag]),
      content: signed.content,
      sig: signed.sig,
    });
    const spy = vi.fn(verifyEvent);

    expect(verifyNostrEvent(clone(), spy)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);

    // A fresh object from another relay or resume hits the cache without re-running Schnorr.
    expect(verifyNostrEvent(clone(), spy)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);

    // Tampering with content while keeping id/pubkey/sig fails getEventHash immediately.
    expect(
      verifyNostrEvent({ ...clone(), content: '{"name":"evil"}' }, spy),
    ).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);

    // Tampering with sig misses the cache and fails full verification.
    const badSig =
      (signed.sig.startsWith("0") ? "1" : "0") + signed.sig.slice(1);
    expect(verifyNostrEvent({ ...clone(), sig: badSig }, spy)).toBe(false);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("authenticates native signatures and keeps verifying when the native library fails", () => {
    const verify = vi.fn((sig: string, id: string, pubkey: string) =>
      schnorr.verify(sig, id, pubkey),
    );
    const sign = vi.fn((id: string, key: Uint8Array) =>
      bytesToHex(schnorr.sign(id, key)),
    );
    installSchnorrBackend({ verify, sign });
    const template = {
      kind: 1,
      created_at: 1700000000,
      tags: [],
      content: "Hello",
    };
    const key = generateSecretKey();
    const event = signNostrEvent(template, key);
    expect(sign).toHaveBeenCalledOnce();
    expect(verifyEvent({ ...event })).toBe(true);
    verify.mockClear();
    expect(verifyNostrEvent({ ...event, content: "Changed" })).toBe(false);
    expect(verify).not.toHaveBeenCalled();
    expect(verifyNostrEvent({ ...event, sig: "0".repeat(128) })).toBe(false);
    expect(verifyNostrEvent(event)).toBe(true);
    expect(verify).toHaveBeenCalledWith(event.sig, event.id, event.pubkey);
    verify.mockImplementation(() => {
      throw new Error("Missing native library");
    });
    const fallback = signNostrEvent({ ...template, content: "Other" }, key);
    const { sig, id, pubkey, created_at, tags, kind, content } = fallback;
    expect(
      verifyNostrEvent({ sig, id, pubkey, created_at, tags, kind, content }),
    ).toBe(true);
    expect(
      verifyNostrEvent({
        sig,
        id,
        pubkey,
        created_at,
        tags,
        kind,
        content: "Changed",
      }),
    ).toBe(false);
  });
});
