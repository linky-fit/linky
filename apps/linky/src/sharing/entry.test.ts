import {
  RelayUrl,
  WrapId,
  WrapDelivery,
  encodeNsec,
  ClientId,
  RumorId,
  UnixSeconds,
  GroupMessageReceipt,
  type GroupMessageDraft,
  type ImageMessageDraft,
  type TextMessageDraft,
} from "@linky-fit/linkstr";
import { publicationKey } from "@linky-fit/linky-core/lib/messagePublications";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { expect, it, vi } from "vitest";
import { Schema } from "effect";
import { SentShare } from "./sent";
import { prepareShare } from "./entry";
const sender = makeIdentity();
const peer = makeIdentity();
const input = {
  nsec: encodeNsec(sender.secretKey),
  owner: sender.pubkey,
  to: peer.pubkey,
  relays: ["wss://relay.example"],
  allowInsecureLocalhost: false,
  blossom: "https://blossom.example",
  proxy: null,
  text: "  cashu://test  ",
  files: [],
};
it("rejects a stale extension context before preparing anything", async () => {
  await expect(
    prepareShare({ ...input, owner: peer.pubkey }, vi.fn()),
  ).rejects.toThrow();
});
it("retries only unconfirmed messages with the same draft and treats shared links as text", async () => {
  const receipt = {
    recipientCopy: new WrapDelivery({
      wrapId: WrapId.make("aa".repeat(32)),
      acceptedBy: [RelayUrl.make("wss://relay.example")],
      rejectedBy: [],
    }),
    clientId: ClientId.make("local"),
    rumorId: RumorId.make("ef".repeat(32)),
    sentAt: UnixSeconds.make(42),
  };
  const save = vi
    .fn<(json: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error("locked"))
    .mockResolvedValue(undefined);
  const deliver = vi
    .fn<
      (draft: TextMessageDraft | ImageMessageDraft) => Promise<typeof receipt>
    >()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(receipt);
  const send = await prepareShare(input, save, deliver);
  await expect(send()).rejects.toThrow("offline");
  await expect(send()).rejects.toThrow("locked");
  await send();
  await send();
  expect(Schema.decodeUnknownSync(SentShare)(save.mock.calls[1][0])).toEqual({
    rumorId: receipt.rumorId,
    clientId: receipt.clientId,
    sentAt: receipt.sentAt,
    publications: {
      [publicationKey(receipt.rumorId, null)]: {
        accepted: ["wss://relay.example"],
        rejected: [],
      },
    },
    owner: input.owner,
    to: input.to,
    content: "cashu://test",
  });
  expect(deliver).toHaveBeenCalledTimes(2);
  expect(deliver.mock.calls[0][0]).toBe(deliver.mock.calls[1][0]);
  expect(deliver.mock.calls[0][0]).toMatchObject({
    to: peer.pubkey,
    content: "cashu://test",
  });
});

it("retries only failed group copies and records one group message after delivery", async () => {
  const members = [peer.pubkey, makeIdentity().pubkey];
  const rumorId = RumorId.make("ab".repeat(32));
  const save = vi
    .fn<(json: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error("locked"))
    .mockResolvedValue(undefined);
  const deliver = vi
    .fn<(draft: GroupMessageDraft) => Promise<GroupMessageReceipt>>()
    .mockResolvedValueOnce(
      new GroupMessageReceipt({
        rumorId,
        missingRelays: [],
        failed: [peer.pubkey],
      }),
    )
    .mockResolvedValue(
      new GroupMessageReceipt({ rumorId, missingRelays: [], failed: [] }),
    );
  const text = "https://linky.fit\nFor everyone";
  const send = await prepareShare(
    { ...input, to: members, text },
    save,
    undefined,
    deliver,
  );
  await expect(send()).rejects.toThrow();
  expect(save).not.toHaveBeenCalled();
  await expect(send()).rejects.toThrow("locked");
  await send();
  expect(deliver).toHaveBeenCalledTimes(2);
  const draft = deliver.mock.calls[0][0];
  expect(draft.recipients).toEqual(members);
  expect(deliver.mock.calls[1][0]).toEqual({
    ...draft,
    retryOnly: [peer.pubkey],
  });
  expect(Schema.decodeUnknownSync(SentShare)(save.mock.calls[1][0])).toEqual({
    owner: sender.pubkey,
    to: members,
    rumorId,
    content: text,
    clientId: draft.clientId,
    sentAt: draft.sentAt,
  });
});

it("keeps attachments and payments out of group shares", async () => {
  const to = [peer.pubkey, makeIdentity().pubkey];
  await expect(
    prepareShare({ ...input, to, text: "cashuA" + "x".repeat(40) }, vi.fn()),
  ).rejects.toThrow();
  await expect(
    prepareShare(
      {
        ...input,
        to,
        files: [{ name: "photo.jpg", type: "image/jpeg", data: "" }],
      },
      vi.fn(),
    ),
  ).rejects.toThrow();
});
