import { describe, expect, it } from "vitest";
import { buildCashuToken } from "../testing/cashuToken";
import {
  serializePrivateImageMessage,
  type PrivateImageMessagePayload,
} from "./privateImageMessage";
import {
  cashuTokenStateKey,
  getCashuTokenMessageInfo,
} from "./tokenMessageInfo";
import { tokenProofsKey } from "./tokenText";

describe("getCashuTokenMessageInfo", () => {
  it("renders cashu.me legacy proof bundles as claimable tokens", () => {
    const bundle = JSON.stringify({
      mint: "https://cashu.cz",
      unit: "sat",
      proofs: [
        { amount: 2, C: "point-a", id: "keyset", secret: "secret-a" },
        { amount: 3, C: "point-b", id: "keyset", secret: "secret-b" },
      ],
    });

    expect(getCashuTokenMessageInfo(bundle)).toMatchObject({
      amount: 5,
      isValid: true,
      mintUrl: "https://cashu.cz",
      unit: "sat",
    });
  });

  it("ignores bank payment offer messages", () => {
    const bankOffer = JSON.stringify({
      amountSat: 76,
      amountText: "76 sat",
      offerId: "offer-1",
      offererPublicKey: "pubkey",
      status: "offered",
      statusUpdatedAtSec: 1,
      text: "Nabízím platbu za 76 sat",
      type: "linky.bank_payment_offer",
      version: 1,
    });

    expect(getCashuTokenMessageInfo(bankOffer)).toBeNull();
  });

  it("ignores private image messages", () => {
    const payload = {
      encryptedSha256: "a".repeat(64),
      encryptedSize: 1234,
      encryptionAlgorithm: "aes-gcm",
      fileType: "image/jpeg",
      height: 600,
      key: "b".repeat(64),
      nonce: "c".repeat(24),
      originalSha256: "d".repeat(64),
      storageEncoding: "raw",
      type: "linky.private_image.v1",
      url: "https://blossom.example/blob",
      width: 800,
    } satisfies PrivateImageMessagePayload;

    expect(
      getCashuTokenMessageInfo(serializePrivateImageMessage(payload)),
    ).toBeNull();
    expect(getCashuTokenMessageInfo(JSON.stringify(payload))).toBeNull();
  });

  it("ignores empty zero-value Cashu payloads", () => {
    expect(
      getCashuTokenMessageInfo(buildCashuToken({ amounts: [] })),
    ).toBeNull();
  });

  it("treats a token a wallet transfer carries as already known", () => {
    const token = buildCashuToken();
    const taken = new Set([tokenProofsKey(token) ?? ""]);

    expect(getCashuTokenMessageInfo(token, taken)?.isValid).toBe(false);
    expect(getCashuTokenMessageInfo(token, new Set())?.isValid).toBe(true);
  });
});

describe("cashuTokenStateKey", () => {
  const token = buildCashuToken();
  const key = tokenProofsKey(token) ?? "";
  const stateOf = (
    taken: boolean,
    sentClaims: ReadonlyMap<string, boolean> = new Map(),
    outgoing = true,
    received = false,
  ) => {
    const info = getCashuTokenMessageInfo(
      token,
      new Set(taken ? [key] : []),
      true,
      sentClaims,
      new Set(received ? [key] : []),
    );
    return info && cashuTokenStateKey(info, outgoing);
  };

  it("announces an own send the recipient claimed as claimed, not as an error", () => {
    expect(stateOf(true, new Map([[key, true]]))).toBe("cashuTokenClaimed");
  });

  it("keeps the error for a token the wallet took that it did not send", () => {
    expect(stateOf(true)).toBe("cashuInvalid");
    expect(stateOf(false)).toBeNull();
  });

  it("announces an incoming token the wallet received as accepted, not as an error", () => {
    expect(stateOf(true, new Map(), false, true)).toBe("cashuAccepted");
  });
});
