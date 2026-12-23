import { Schema } from "effect";
import { finalizeEvent, getPublicKey, nip98, verifyEvent } from "nostr-tools";
import { NostrSecretKey, UnixSeconds } from "../domain/primitives";
import { SignedPlainEvent } from "../internal/nostrEvent";
import {
  BLOSSOM_AUTH_EXPIRATION_SECONDS,
  BLOSSOM_AUTH_KIND,
  HTTP_AUTH_KIND,
  makeBlossomUploadAuthHeader,
  makeNip98AuthHeader,
  makePushOwnershipProof,
  verifyPushOwnershipProof,
} from "./codec";

const secretKey = NostrSecretKey.make(new Uint8Array(32).fill(1));
const pubkey = getPublicKey(secretKey);
const now = UnixSeconds.make(1_754_000_000);
const decodeSignedEvent = Schema.decodeUnknownSync(SignedPlainEvent);
const textDecoder = new TextDecoder();

const decodeHeader = (
  header: string,
  variant: "base64" | "base64url",
): SignedPlainEvent => {
  expect(header.startsWith("Nostr ")).toBe(true);
  const encoded = header.slice("Nostr ".length);
  const normalized =
    variant === "base64url"
      ? encoded.replace(/-/g, "+").replace(/_/g, "/")
      : encoded;
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  const bytes = Uint8Array.from(atob(`${normalized}${padding}`), (character) =>
    character.charCodeAt(0),
  );
  return decodeSignedEvent(JSON.parse(textDecoder.decode(bytes)));
};

const expectValidEvent = (event: SignedPlainEvent): void => {
  expect(event.created_at).toBe(now);
  expect(event.pubkey).toBe(pubkey);
  expect(verifyEvent(event)).toBe(true);
};

describe("HTTP auth encoding", () => {
  it("preserves the Blossom upload auth wire shape and base64url encoding", () => {
    const header = makeBlossomUploadAuthHeader(
      {
        sha256:
          "b08f138c9be318d9b407adf4f9c3f4248189aa3b15de606b93b3f0a2f31a465f",
        serverDomain: "blossom.example",
      },
      secretKey,
      now,
    );
    const event = decodeHeader(header, "base64url");

    expect(header.slice("Nostr ".length)).not.toMatch(/[+/=]/);
    expect(event).toEqual(
      expect.objectContaining({
        kind: BLOSSOM_AUTH_KIND,
        tags: [
          ["t", "upload"],
          ["expiration", String(now + BLOSSOM_AUTH_EXPIRATION_SECONDS)],
          [
            "x",
            "b08f138c9be318d9b407adf4f9c3f4248189aa3b15de606b93b3f0a2f31a465f",
          ],
          ["server", "blossom.example"],
        ],
        content: "Upload Blob",
      }),
    );
    expectValidEvent(event);
  });

  it("signs a push ownership proof the push server verifies", () => {
    const event = makePushOwnershipProof(
      { action: "subscribe", challenge: "challenge-1" },
      secretKey,
      now,
    );

    expect(event).toMatchObject({
      kind: HTTP_AUTH_KIND,
      tags: [
        ["challenge", "challenge-1"],
        ["action", "subscribe"],
        ["pubkey", pubkey],
      ],
      content: "linky-push-subscribe",
    });
    expectValidEvent(event);
    expect(verifyPushOwnershipProof(event)).toMatchObject({
      _tag: "Success",
      success: {
        action: "subscribe",
        challenge: "challenge-1",
        event: { id: event.id },
      },
    });
  });

  const proof = makePushOwnershipProof(
    { action: "subscribe", challenge: "challenge-1" },
    secretKey,
    now,
  );
  const resigned = (
    fields: Partial<Pick<SignedPlainEvent, "content">> & {
      readonly tags?: string[][];
    },
  ) =>
    finalizeEvent(
      {
        kind: proof.kind,
        created_at: proof.created_at,
        content: proof.content,
        tags: proof.tags.map((tag) => [...tag]),
        ...fields,
      },
      secretKey,
    );
  const otherPubkey = getPublicKey(new Uint8Array(32).fill(2));

  it.each([
    ["wrong-content", resigned({ content: "wrong" })],
    [
      "invalid-challenge",
      resigned({
        tags: [...proof.tags.map((tag) => [...tag]), ["challenge", "2"]],
      }),
    ],
    [
      "invalid-pubkey",
      resigned({
        tags: proof.tags.map((tag) =>
          tag[0] === "pubkey" ? ["pubkey", otherPubkey] : [...tag],
        ),
      }),
    ],
    ["invalid-signature", { ...proof, sig: "00".repeat(64) }],
  ])("rejects a push ownership proof with %s", (failure, event) => {
    expect(verifyPushOwnershipProof(event)).toMatchObject({
      _tag: "Failure",
      failure,
    });
  });

  it("preserves the NIP-98 wire shape and standard base64 encoding", () => {
    const payload = { mintUrl: "https://mint.example" };
    const header = makeNip98AuthHeader(
      {
        url: "https://npub.example/api/v1/info/mint",
        method: "PUT",
        payload,
      },
      secretKey,
      now,
    );
    const event = decodeHeader(header, "base64");

    expect(event).toEqual(
      expect.objectContaining({
        kind: HTTP_AUTH_KIND,
        tags: [
          ["u", "https://npub.example/api/v1/info/mint"],
          ["method", "PUT"],
          ["payload", nip98.hashPayload(payload)],
        ],
        content: "",
      }),
    );
    expectValidEvent(event);
  });
});
