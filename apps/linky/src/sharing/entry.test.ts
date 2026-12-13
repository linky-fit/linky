import {
  encodeNsec,
  ClientId,
  RumorId,
  UnixSeconds,
  type ImageMessageDraft,
  type TextMessageDraft,
} from "@linky-fit/linkstr";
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
    ...receipt,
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
