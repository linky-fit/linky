import { describe, expect, it } from "vitest";
import { translations } from "../i18n/index";
import { buildCashuToken } from "../testing/cashuToken";
import type { LocalNostrMessage } from "../types/appTypes";
import {
  buildChatMessageViewModels,
  continuesRun,
} from "./chatMessageViewModels";

const AT = 1_790_000_000;
const message = (
  id: string,
  fields: Partial<LocalNostrMessage> = {},
): LocalNostrMessage => ({
  id,
  contactId: "contact-1",
  direction: "out",
  content: `text of ${id}`,
  wrapId: `wrap-${id}`,
  rumorId: id.padEnd(64, "0"),
  pubkey: "a".repeat(64),
  createdAtSec: AT,
  ...fields,
});

const build = (
  chatMessages: LocalNostrMessage[],
  peerSeenUpToSec = 0,
  tailCount?: number,
) =>
  buildChatMessageViewModels({
    bankPaymentOfferMessages: [],
    cashuBalanceAfterMelt: 0,
    cashuIsBusy: false,
    chatMessages,
    chatOwnPubkeyHex: "a".repeat(64),
    formatDisplayedAmountText: (amount) => `${amount} sat`,
    peerSeenSinceSec: peerSeenUpToSec > 0 ? AT - 1 : 0,
    peerSeenUpToSec,
    reactionsByMessageId: new Map(),
    receivedSatByRequestId: new Map(),
    t: (key) => translations.en[key],
    ...(tailCount === undefined ? {} : { tailCount }),
  });

describe("buildChatMessageViewModels", () => {
  it("lets an own text message be edited and deleted, a token only be replied to, and a deleted one nothing", () => {
    const [text, token, deleted] = build([
      message("m1"),
      message("m2", { content: buildCashuToken({}) }),
      message("m3", { deletedAtSec: AT }),
    ]);
    expect([text?.canEdit, text?.canDelete, text?.canReplyOrReact]).toEqual([
      true,
      true,
      true,
    ]);
    expect([token?.canEdit, token?.canReplyOrReact]).toEqual([false, true]);
    expect([
      deleted?.canEdit,
      deleted?.canDelete,
      deleted?.canReplyOrReact,
    ]).toEqual([false, false, false]);
  });

  it("marks own messages inside the peer's seen window and quotes the replied message", () => {
    const first = message("m1", { direction: "in" });
    const [, seen, unseen] = build(
      [
        first,
        message("m2", { createdAtSec: AT, replyToId: first.rumorId }),
        message("m3", { createdAtSec: AT + 60 }),
      ],
      AT,
    );
    expect(seen?.isSeen).toBe(true);
    expect(seen?.replyQuoteText).toBe("text of m1");
    expect(unseen?.isSeen).toBe(false);
  });

  it("builds only the newest tailCount view models while keeping previousMessage and older reply quotes", () => {
    const first = message("m1", { direction: "in", createdAtSec: AT });
    const second = message("m2", { createdAtSec: AT + 10 });
    const third = message("m3", {
      createdAtSec: AT + 20,
      replyToId: first.rumorId,
    });
    const tail = build([first, second, third], 0, 1);
    expect(tail).toHaveLength(1);
    expect(tail[0]?.message.id).toBe("m3");
    expect(tail[0]?.previousMessage?.id).toBe("m2");
    expect(tail[0]?.nextMessage).toBeNull();
    expect(tail[0]?.replyQuoteText).toBe("text of m1");
  });
});

describe("continuesRun", () => {
  it("joins messages of one sender a few minutes apart, and not across senders or longer gaps", () => {
    const first = message("m1");
    expect(continuesRun(first, message("m2", { createdAtSec: AT + 60 }))).toBe(
      true,
    );
    expect(
      continuesRun(first, message("m2", { createdAtSec: AT + 60 * 10 })),
    ).toBe(false);
    expect(
      continuesRun(first, message("m2", { direction: "in", createdAtSec: AT })),
    ).toBe(false);
  });
});
