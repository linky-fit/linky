import { createECDH } from "node:crypto";
import { generateSecretKey, getPublicKey } from "nostr-tools";
import { getConversationKey } from "nostr-tools/nip44";
import { describe, expect, it } from "vitest";
import {
  isValidSecp256k1SecretKey,
  nip44ConversationKey,
  secp256k1PublicKey,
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
});
