import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { createId, directConversationIdFor } from "@linky-fit/linksync";
import {
  derivePubkey,
  encodeNprofile,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import type { LocalNostrMessage } from "../types/appTypes";
import {
  dedupeChatMessages,
  dedupeNostrMessagesByPriority,
} from "./messageHelpers";
import {
  normalizeLegacyLocalMessage,
  toMessagePatch,
  toMessageWriteRow,
} from "./messageRows";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";

const msg = (
  id: string,
  ov?: Partial<LocalNostrMessage>,
): LocalNostrMessage => ({
  id,
  contactId: "contact-1",
  content: `message-${id}`,
  createdAtSec: Number(id) || 1,
  direction: "in",
  pubkey: "pub-1",
  rumorId: `rumor-${id}`,
  wrapId: `wrap-${id}`,
  ...ov,
});

describe("messageHelpers & messageRows", () => {
  it("drops deletions of payment messages and scopes client id dedupe per conversation/direction", () => {
    const request = buildCashuPaymentRequestMessage({
      amount: 21,
      mintUrls: [],
      recipientNprofile: encodeNprofile(
        derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(1))),
        [],
      ),
      requestId: PaymentRequestId.make("request-1"),
    });
    const del = (id: string, rumorId: string) =>
      msg(id, {
        content: "[deleted]",
        deletedAtSec: 5,
        rumorId,
        wrapId: rumorId,
      });
    expect(
      dedupeNostrMessagesByPriority([
        msg("1", { content: request, direction: "out" }),
        msg("2", { content: request }),
        del("3", "rumor-1"),
        del("4", "rumor-2"),
      ]).map(({ content, deletedAtSec }) => ({ content, deletedAtSec })),
    ).toEqual([
      { content: request, deletedAtSec: undefined },
      { content: request, deletedAtSec: undefined },
    ]);

    const shared = { clientId: "client-fixed" };
    expect(
      dedupeChatMessages([
        msg("1", shared),
        msg("2", shared),
        msg("3", { ...shared, contactId: "contact-2" }),
        msg("4", { ...shared, direction: "out" }),
      ]).map((m) => m.id),
    ).toEqual(["1", "3", "4"]);
  });

  it("drops unsafe integer timestamps and normalizes legacy local messages", () => {
    const contactId = createId<"Contact">();
    const convId = directConversationIdFor(contactId);
    const unsafe = Number.MAX_SAFE_INTEGER + 2;
    const base = {
      contactId,
      direction: "in" as const,
      content: "hi",
      wrapId: "w",
      rumorId: null,
      pubkey: "",
    };
    expect(
      toMessageWriteRow(
        createId<"Message">(),
        convId,
        { ...base, createdAtSec: unsafe },
        "w",
      ),
    ).toBeNull();
    const row = toMessageWriteRow(
      createId<"Message">(),
      convId,
      {
        ...base,
        createdAtSec: 1_700_000_001,
        editedAtSec: unsafe,
        deletedAtSec: unsafe,
      },
      "w",
    );
    expect(row).not.toBeNull();
    expect(row?.editedAtSec).toBeUndefined();
    expect(row?.deletedAtSec).toBeUndefined();
    expect(toMessagePatch({ id: "m", editedAtSec: unsafe })).toEqual({
      editedAtSec: null,
    });

    const legacy = normalizeLegacyLocalMessage({
      contactId,
      direction: "out",
      content: "old",
      createdAtSec: "7",
    });
    expect(legacy?.wrapId.startsWith("legacy:")).toBe(true);
    expect(legacy?.createdAtSec).toBe(7);
    expect(normalizeLegacyLocalMessage({ direction: "out" })).toBeNull();
  });
});
