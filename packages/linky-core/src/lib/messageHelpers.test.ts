import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import {
  derivePubkey,
  encodeNprofile,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";
import type { LocalNostrMessage } from "../types/appTypes";
import {
  dedupeChatMessages,
  dedupeNostrMessagesByPriority,
} from "./messageHelpers";

const makeMessage = (
  id: string,
  overrides?: Partial<LocalNostrMessage>,
): LocalNostrMessage => ({
  id,
  contactId: "contact-1",
  content: `message-${id}`,
  createdAtSec: Number(id) || 1,
  direction: "in",
  pubkey: "pub-1",
  rumorId: `rumor-${id}`,
  wrapId: `wrap-${id}`,
  ...overrides,
});

describe("dedupeNostrMessagesByPriority", () => {
  it("drops a deletion of a message carrying a payment", () => {
    const request = buildCashuPaymentRequestMessage({
      amount: 21,
      mintUrls: [],
      recipientNprofile: encodeNprofile(
        derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(1))),
        [],
      ),
      requestId: PaymentRequestId.make("request-1"),
    });
    const placeholder = (id: string, rumorId: string) =>
      makeMessage(id, {
        content: "[deleted]",
        deletedAtSec: 5,
        rumorId,
        wrapId: rumorId,
      });

    const deduped = dedupeNostrMessagesByPriority([
      makeMessage("1", { content: request, direction: "out" }),
      makeMessage("2", { content: request }),
      placeholder("3", "rumor-1"),
      placeholder("4", "rumor-2"),
    ]);

    expect(
      deduped.map(({ content, deletedAtSec }) => ({ content, deletedAtSec })),
    ).toEqual([
      { content: request, deletedAtSec: undefined },
      { content: request, deletedAtSec: undefined },
    ]);
  });
});

describe("dedupeChatMessages", () => {
  it("collapses a client id only within one conversation and direction", () => {
    const shared = { clientId: "client-fixed" };
    const deduped = dedupeChatMessages([
      makeMessage("1", shared),
      makeMessage("2", shared),
      makeMessage("3", { ...shared, contactId: "contact-2" }),
      makeMessage("4", { ...shared, direction: "out" }),
    ]);

    expect(deduped.map((message) => message.id)).toEqual(["1", "3", "4"]);
  });
});
