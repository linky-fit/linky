import { Result } from "effect";
import { getEventHash } from "nostr-tools";
import { encrypt, getConversationKey } from "nostr-tools/nip44";

import { ClientId, Pubkey, RumorId, UnixSeconds } from "../domain/primitives";
import { Rumor } from "../internal/nostrEvent";
import type { NostrTags } from "../internal/nostrEvent";
import {
  decodeChatDeletionRumor,
  decodeChatRumor,
  encodeDeletionRumor,
  encodeEditRumor,
  encodeImageMessageRumor,
  encodeTextMessageRumor,
  encodeTokenMessageRumor,
  isChatDeletionRumor,
} from "./codec";
import {
  CashuTokenText,
  DeleteMessageDraft,
  EditMessageDraft,
  ImageMessageDraft,
  MessageText,
  PrivateImage,
  TextMessageDraft,
  TokenMessageDraft,
} from "./domain";
import { makeIdentity } from "../testing";

vi.mock("nostr-tools/nip44", async (importOriginal) => {
  const nip44 = await importOriginal<typeof import("nostr-tools/nip44")>();
  return { ...nip44, getConversationKey: vi.fn(nip44.getConversationKey) };
});

const alice = makeIdentity();
const bob = makeIdentity();
const wrapAuthor = makeIdentity();
const sentAt = UnixSeconds.make(1_754_000_000);
const clientId = ClientId.make("client-1");
const rootId = RumorId.make("ab".repeat(32));
const replyId = RumorId.make("cd".repeat(32));
const editId = RumorId.make("ef".repeat(32));
const cashuToken = `cashuA${Buffer.from(
  JSON.stringify({
    token: [{ mint: "https://mint.test", proofs: [{ amount: 8 }] }],
    unit: "sat",
  }),
)
  .toString("base64url")
  .replace(/=+$/g, "")}`;

const image = new PrivateImage({
  url: "https://blossom.test/image",
  fileType: "image/jpeg",
  encryptionAlgorithm: "aes-gcm",
  key: "01".repeat(32),
  nonce: "02".repeat(12),
  encryptedSha256: "03".repeat(32),
  originalSha256: "04".repeat(32),
  encryptedSize: 1234,
  width: 640,
  height: 480,
  storageEncoding: "base64",
});

const withHash = (fields: {
  readonly pubkey: Pubkey;
  readonly created_at: UnixSeconds;
  readonly kind: number;
  readonly tags: NostrTags;
  readonly content: string;
}): Rumor => new Rumor({ ...fields, id: getEventHash(fields) });

describe("chat rumor encoding", () => {
  it("encodes text tags without a reply in exact order", () => {
    const rumor = encodeTextMessageRumor(
      new TextMessageDraft({
        to: bob.pubkey,
        content: MessageText.make("hello"),
      }),
      alice.pubkey,
      sentAt,
      clientId,
    );

    expect(rumor).toEqual(
      expect.objectContaining({
        kind: 14,
        content: "hello",
        tags: [
          ["p", bob.pubkey],
          ["p", alice.pubkey],
          ["client", clientId],
        ],
      }),
    );
    expect(rumor.id).toBe(getEventHash(rumor));
  });

  it("encodes marked reply tags and falls root back to replyTo", () => {
    const explicitRoot = encodeTextMessageRumor(
      new TextMessageDraft({
        to: bob.pubkey,
        content: MessageText.make("reply"),
        replyTo: replyId,
        root: rootId,
      }),
      alice.pubkey,
      sentAt,
      clientId,
    );
    const fallbackRoot = encodeTextMessageRumor(
      new TextMessageDraft({
        to: bob.pubkey,
        content: MessageText.make("reply"),
        replyTo: replyId,
      }),
      alice.pubkey,
      sentAt,
      clientId,
    );

    expect(explicitRoot.tags.slice(3)).toEqual([
      ["e", rootId, "", "root"],
      ["e", replyId, "", "reply"],
    ]);
    expect(fallbackRoot.tags.slice(3)).toEqual([
      ["e", replyId, "", "root"],
      ["e", replyId, "", "reply"],
    ]);
  });

  it("encodes token content and tags with and without reply context", () => {
    const bare = encodeTokenMessageRumor(
      new TokenMessageDraft({
        to: bob.pubkey,
        token: CashuTokenText.make(cashuToken),
      }),
      alice.pubkey,
      sentAt,
      clientId,
    );
    const reply = encodeTokenMessageRumor(
      new TokenMessageDraft({
        to: bob.pubkey,
        token: CashuTokenText.make(cashuToken),
        replyTo: replyId,
        root: rootId,
      }),
      alice.pubkey,
      sentAt,
      clientId,
    );

    expect(bare.content).toBe(cashuToken);
    expect(bare.tags).toEqual([
      ["p", bob.pubkey],
      ["p", alice.pubkey],
      ["client", clientId],
    ]);
    expect(reply.content).toBe(cashuToken);
    expect(reply.tags).toEqual([
      ["p", bob.pubkey],
      ["p", alice.pubkey],
      ["client", clientId],
      ["e", rootId, "", "root"],
      ["e", replyId, "", "reply"],
    ]);
  });

  it("encodes image metadata in legacy order and omits encoding for raw", () => {
    const base64Rumor = encodeImageMessageRumor(
      new ImageMessageDraft({ to: bob.pubkey, image }),
      alice.pubkey,
      sentAt,
      clientId,
    );
    const rawRumor = encodeImageMessageRumor(
      new ImageMessageDraft({
        to: bob.pubkey,
        image: new PrivateImage({ ...image, storageEncoding: "raw" }),
      }),
      alice.pubkey,
      sentAt,
      clientId,
    );

    expect(base64Rumor.tags).toEqual([
      ["p", bob.pubkey],
      ["p", alice.pubkey],
      ["client", clientId],
      ["file-type", "image/jpeg"],
      ["encryption-algorithm", "aes-gcm"],
      ["decryption-key", image.key],
      ["decryption-nonce", image.nonce],
      ["x", image.encryptedSha256],
      ["ox", image.originalSha256],
      ["size", "1234"],
      ["dim", "640x480"],
      ["encoding", "base64"],
    ]);
    expect(base64Rumor.content).toBe(image.url);
    expect(base64Rumor.id).toBe(getEventHash(base64Rumor));
    expect(rawRumor.tags).not.toContainEqual(["encoding", "base64"]);
  });

  it("rejects a lone dimension on the domain model", () => {
    expect(
      () =>
        new PrivateImage({
          url: image.url,
          fileType: image.fileType,
          encryptionAlgorithm: image.encryptionAlgorithm,
          key: image.key,
          nonce: image.nonce,
          encryptedSha256: image.encryptedSha256,
          originalSha256: image.originalSha256,
          encryptedSize: image.encryptedSize,
          width: 640,
          storageEncoding: image.storageEncoding,
        }),
    ).toThrow();
  });

  it("omits dim for files without dimensions and carries their name", () => {
    const pdf = new PrivateImage({
      url: image.url,
      fileType: "application/pdf",
      encryptionAlgorithm: "aes-gcm",
      key: image.key,
      nonce: image.nonce,
      encryptedSha256: image.encryptedSha256,
      originalSha256: image.originalSha256,
      encryptedSize: 1234,
      fileName: "invoice.pdf",
      storageEncoding: "base64",
    });
    const rumor = encodeImageMessageRumor(
      new ImageMessageDraft({ to: bob.pubkey, image: pdf }),
      alice.pubkey,
      sentAt,
      clientId,
    );

    expect(rumor.tags).not.toContainEqual(["dim", expect.anything()]);
    expect(rumor.tags).toContainEqual(["name", "invoice.pdf"]);
    expect(decodeChatRumor(rumor, bob, wrapAuthor.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          body: expect.objectContaining({ _tag: "ImageBody", image: pdf }),
        }),
      ),
    );
  });

  it("encodes edits without reply tags", () => {
    const rumor = encodeEditRumor(
      new EditMessageDraft({
        to: bob.pubkey,
        editOf: editId,
        content: MessageText.make("edited"),
      }),
      alice.pubkey,
      sentAt,
      clientId,
    );

    expect(rumor.tags).toEqual([
      ["p", bob.pubkey],
      ["p", alice.pubkey],
      ["edited_from", editId],
      ["client", clientId],
    ]);
    expect(rumor.content).toBe("edited");
    expect(rumor.id).toBe(getEventHash(rumor));
  });

  it("encodes a deletion as a NIP-09 request naming the message kind", () => {
    const rumor = encodeDeletionRumor(
      new DeleteMessageDraft({
        to: bob.pubkey,
        deleteOf: editId,
        deleteOfKind: "image",
      }),
      alice.pubkey,
      sentAt,
      clientId,
    );

    expect(rumor.kind).toBe(5);
    expect(rumor.tags).toEqual([
      ["p", bob.pubkey],
      ["p", alice.pubkey],
      ["e", editId],
      ["k", "15"],
      ["client", clientId],
    ]);
    expect(rumor.content).toBe("");
    expect(rumor.id).toBe(getEventHash(rumor));
    expect(isChatDeletionRumor(rumor)).toBe(true);
  });
});

describe("chat deletion decoding", () => {
  const deletion = (author: typeof alice, to: typeof bob) =>
    encodeDeletionRumor(
      new DeleteMessageDraft({
        to: to.pubkey,
        deleteOf: editId,
        deleteOfKind: "text",
      }),
      author.pubkey,
      sentAt,
      clientId,
    );

  it("tells a message deletion from a reaction retraction by its k tag", () => {
    const retraction = withHash({
      pubkey: bob.pubkey,
      created_at: sentAt,
      kind: 5,
      tags: [
        ["p", alice.pubkey],
        ["e", editId],
      ],
      content: "",
    });
    expect(isChatDeletionRumor(retraction)).toBe(false);
    expect(
      isChatDeletionRumor(
        withHash({ ...retraction, tags: [...retraction.tags, ["k", "7"]] }),
      ),
    ).toBe(false);
  });

  it("decodes a peer's deletion with the deleted rumor id", () => {
    const rumor = deletion(bob, alice);
    expect(decodeChatDeletionRumor(rumor, alice.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          _tag: "ChatMessageDeleted",
          deletionId: rumor.id,
          deleteOf: editId,
          from: bob.pubkey,
          sentAt,
        }),
      ),
    );
  });

  it("decodes an own deletion echo with its peer and client id", () => {
    const rumor = deletion(alice, bob);
    expect(decodeChatDeletionRumor(rumor, alice.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          _tag: "OwnChatMessageDeletionConfirmed",
          deletionId: rumor.id,
          deleteOf: editId,
          to: bob.pubkey,
          clientId,
          sentAt,
        }),
      ),
    );
  });

  it("drops a deletion that names no rumor id or is not addressed to me", () => {
    const noTarget = withHash({
      pubkey: bob.pubkey,
      created_at: sentAt,
      kind: 5,
      tags: [
        ["p", alice.pubkey],
        ["e", "not-a-rumor-id"],
        ["k", "14"],
      ],
      content: "",
    });
    expect(decodeChatDeletionRumor(noTarget, alice.pubkey)).toEqual(
      Result.fail("invalid-deletion"),
    );
    expect(
      decodeChatDeletionRumor(deletion(bob, alice), wrapAuthor.pubkey),
    ).toEqual(Result.fail("invalid-message"));
  });
});

describe("chat rumor decoding", () => {
  it("decodes an own text echo with its peer and clientId", () => {
    const rumor = encodeTextMessageRumor(
      new TextMessageDraft({
        to: bob.pubkey,
        content: MessageText.make("hello"),
      }),
      alice.pubkey,
      sentAt,
      clientId,
    );

    expect(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          _tag: "OwnChatMessageConfirmed",
          messageId: rumor.id,
          to: bob.pubkey,
          body: expect.objectContaining({ _tag: "TextBody", text: "hello" }),
          clientId,
          replyTo: null,
          root: null,
          editOf: null,
          sentAt,
        }),
      ),
    );
  });

  it("decodes an addressed incoming text from the rumor author, with its client id", () => {
    const rumor = encodeTextMessageRumor(
      new TextMessageDraft({
        to: alice.pubkey,
        content: MessageText.make("incoming"),
      }),
      bob.pubkey,
      sentAt,
      clientId,
    );

    expect(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          _tag: "ChatMessageReceived",
          from: bob.pubkey,
          body: expect.objectContaining({ text: "incoming" }),
          clientId,
        }),
      ),
    );
  });

  it("roundtrips a private image", () => {
    const rumor = encodeImageMessageRumor(
      new ImageMessageDraft({ to: alice.pubkey, image }),
      bob.pubkey,
      sentAt,
      clientId,
    );
    const decoded = decodeChatRumor(rumor, alice, wrapAuthor.pubkey);

    expect(decoded).toEqual(
      Result.succeed(
        expect.objectContaining({
          body: expect.objectContaining({ _tag: "ImageBody", image }),
        }),
      ),
    );
  });

  it.each([
    { name: "bare token", content: cashuToken },
    { name: "cashu URI", content: `cashu:${cashuToken}` },
  ])("classifies a $name as TokenBody", ({ content }) => {
    const rumor = withHash({
      pubkey: bob.pubkey,
      created_at: sentAt,
      kind: 14,
      tags: [["p", alice.pubkey]],
      content,
    });

    expect(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          body: expect.objectContaining({
            _tag: "TokenBody",
            token: cashuToken,
          }),
        }),
      ),
    );
  });

  it("keeps a NUT-18 payment payload from another wallet as TextBody", () => {
    const content = JSON.stringify({
      id: "pay-1",
      mint: "https://mint.test",
      unit: "sat",
      proofs: [{ id: "009a1f293253e41e", amount: 8, secret: "s", C: "02ab" }],
    });
    const rumor = withHash({
      pubkey: bob.pubkey,
      created_at: sentAt,
      kind: 14,
      tags: [["p", alice.pubkey]],
      content,
    });

    expect(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          _tag: "ChatMessageReceived",
          from: bob.pubkey,
          body: expect.objectContaining({ _tag: "TextBody", text: content }),
        }),
      ),
    );
  });

  it("keeps an embedded token as TextBody", () => {
    const content = `here is ${cashuToken} thanks`;
    const rumor = withHash({
      pubkey: bob.pubkey,
      created_at: sentAt,
      kind: 14,
      tags: [["p", alice.pubkey]],
      content,
    });

    expect(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          body: expect.objectContaining({ _tag: "TextBody", text: content }),
        }),
      ),
    );
  });

  it("classifies token edit content and preserves editOf", () => {
    const rumor = encodeEditRumor(
      new EditMessageDraft({
        to: alice.pubkey,
        editOf: editId,
        content: MessageText.make(cashuToken),
      }),
      bob.pubkey,
      sentAt,
      clientId,
    );

    expect(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          editOf: editId,
          body: expect.objectContaining({
            _tag: "TokenBody",
            token: cashuToken,
          }),
        }),
      ),
    );
  });

  it("decodes edits and ignores any reply tags on them", () => {
    const encoded = encodeEditRumor(
      new EditMessageDraft({
        to: alice.pubkey,
        editOf: editId,
        content: MessageText.make("edited"),
      }),
      bob.pubkey,
      sentAt,
      clientId,
    );
    const rumor = new Rumor({
      ...encoded,
      tags: [...encoded.tags, ["e", replyId, "", "reply"]],
    });

    expect(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({ editOf: editId, replyTo: null, root: null }),
      ),
    );
  });

  it.each([
    {
      name: "marked root and reply",
      tags: [
        ["e", rootId, "", "root"],
        ["e", replyId, "", "reply"],
      ],
      root: rootId,
      replyTo: replyId,
    },
    {
      name: "two unmarked tags",
      tags: [
        ["e", rootId],
        ["e", replyId],
      ],
      root: rootId,
      replyTo: replyId,
    },
    {
      name: "a valueless tag and one unmarked tag",
      tags: [["e"], ["e", rootId]],
      root: rootId,
      replyTo: rootId,
    },
    {
      name: "one unmarked tag",
      tags: [["e", rootId]],
      root: rootId,
      replyTo: null,
    },
  ])("extracts reply context from $name", ({ tags, root, replyTo }) => {
    const rumor = withHash({
      pubkey: bob.pubkey,
      created_at: sentAt,
      kind: 14,
      tags: [["p", alice.pubkey], ...tags],
      content: "reply",
    });

    expect(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)).toEqual(
      Result.succeed(expect.objectContaining({ root, replyTo })),
    );
  });

  it.each([
    {
      name: "missing recipient",
      rumor: withHash({
        pubkey: bob.pubkey,
        created_at: sentAt,
        kind: 14,
        tags: [],
        content: "hello",
      }),
      reason: "invalid-message",
    },
    {
      name: "empty text",
      rumor: withHash({
        pubkey: bob.pubkey,
        created_at: sentAt,
        kind: 14,
        tags: [["p", alice.pubkey]],
        content: "   ",
      }),
      reason: "empty-message",
    },
    {
      name: "a valueless edit before a valid edit reference",
      rumor: withHash({
        pubkey: bob.pubkey,
        created_at: sentAt,
        kind: 14,
        tags: [["p", alice.pubkey], ["edited_from"], ["edited_from", editId]],
        content: "edited",
      }),
      reason: "invalid-edit",
    },
    {
      name: "invalid edit reference",
      rumor: withHash({
        pubkey: bob.pubkey,
        created_at: sentAt,
        kind: 14,
        tags: [
          ["p", alice.pubkey],
          ["edited_from", "bad"],
        ],
        content: "edited",
      }),
      reason: "invalid-edit",
    },
    {
      name: "missing image tags",
      rumor: withHash({
        pubkey: bob.pubkey,
        created_at: sentAt,
        kind: 15,
        tags: [["p", alice.pubkey]],
        content: image.url,
      }),
      reason: "invalid-image",
    },
    {
      name: "wrong image encryption",
      rumor: withHash({
        pubkey: bob.pubkey,
        created_at: sentAt,
        kind: 15,
        tags: [
          ["p", alice.pubkey],
          ["file-type", image.fileType],
          ["encryption-algorithm", "aes-cbc"],
          ["decryption-key", image.key],
          ["decryption-nonce", image.nonce],
          ["x", image.encryptedSha256],
          ["ox", image.originalSha256],
          ["size", "1234"],
          ["dim", "640x480"],
        ],
        content: image.url,
      }),
      reason: "invalid-image",
    },
  ])("drops $name", ({ rumor, reason }) => {
    expect(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)).toEqual(
      Result.fail(reason),
    );
  });

  it.each([
    ["as sent", (payload: string) => payload],
    ["between whitespace", (payload: string) => `\n ${payload} \n`],
  ])("drops a real nested NIP-44 payload %s", (_, around) => {
    const content = around(
      encrypt("nested", getConversationKey(bob.secretKey, alice.pubkey)),
    );
    const rumor = withHash({
      pubkey: bob.pubkey,
      created_at: sentAt,
      kind: 14,
      tags: [["p", alice.pubkey]],
      content,
    });

    expect(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)).toEqual(
      Result.fail("nested-payload"),
    );
  });

  it.each([
    ["short text", "hello there"],
    ["long text", "a long message with spaces, ".repeat(10)],
    ["long base64 without padding rules", `${"A".repeat(140)}===`],
  ])("derives no conversation key to read %s", (_, content) => {
    vi.mocked(getConversationKey).mockClear();
    const rumor = withHash({
      pubkey: bob.pubkey,
      created_at: sentAt,
      kind: 14,
      tags: [["p", alice.pubkey]],
      content,
    });

    expect(
      Result.isSuccess(decodeChatRumor(rumor, alice, wrapAuthor.pubkey)),
    ).toBe(true);
    expect(getConversationKey).not.toHaveBeenCalled();
  });
});
