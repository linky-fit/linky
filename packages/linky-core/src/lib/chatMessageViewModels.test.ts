import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { encodeNprofile, Pubkey } from "@linky-fit/linkstr";
import { getPublicKey, nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";
import type { Translate } from "../i18n/index";
import { createSecretKey } from "../testing/nostrKeys";
import type { LocalNostrMessage, LocalNostrReaction } from "../types/appTypes";
import {
  buildChatMessageViewModels,
  messageLayout,
  createChatMessageViewModelsBuilder,
  type ChatMessageViewModel,
  type ChatMessageViewModelInputs,
} from "./chatMessageViewModels";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";

const peerPubkey = getPublicKey(createSecretKey(2));
const ownPubkey = getPublicKey(createSecretKey(3));
// Noon UTC stays on one local day in every time zone the suite runs in.
const NOON = Date.UTC(2026, 4, 12, 12) / 1000;
const t: Translate = (key) => key;

const message = (
  id: string,
  createdAtSec: number,
  direction: "in" | "out",
  content = `text ${id}`,
  extra: Partial<LocalNostrMessage> = {},
): LocalNostrMessage => ({
  contactId: "contact-1",
  content,
  createdAtSec,
  direction,
  id,
  pubkey: direction === "out" ? ownPubkey : peerPubkey,
  rumorId: `rumor-${id}`,
  status: "sent",
  wrapId: `wrap-${id}`,
  ...extra,
});

const requestContent = buildCashuPaymentRequestMessage({
  amount: 10,
  mintUrls: [],
  recipientNprofile: encodeNprofile(Pubkey.make(peerPubkey), []),
  requestId: PaymentRequestId.make("request-1"),
});

// Sender runs apart by ten minutes, so no message joins its neighbours.
const conversation = (): LocalNostrMessage[] => [
  message("a", NOON, "out"),
  message("b", NOON + 600, "in"),
  message("request", NOON + 1200, "in", requestContent),
  message("c", NOON + 1800, "out"),
];

const inputs = (
  overrides: Partial<ChatMessageViewModelInputs> = {},
): ChatMessageViewModelInputs => ({
  bankPaymentOfferMessages: [],
  cashuBalanceAfterMelt: 100,
  cashuIsBusy: false,
  chatMessages: conversation(),
  chatOwnPubkeyHex: ownPubkey,
  formatDisplayedAmountText: (amount) => `${amount} sat`,
  lang: "en",
  peerSeenSinceSec: 0,
  peerSeenUpToSec: 0,
  reactionsByMessageId: new Map(),
  receivedSatByRequestId: new Map(),
  t,
  ...overrides,
});

/** The ids whose view model is a new object in `next`. */
const replacedIds = (
  previous: readonly ChatMessageViewModel[],
  next: readonly ChatMessageViewModel[],
): string[] => {
  const before = new Map(previous.map((vm) => [vm.message.id, vm]));
  return next
    .filter((vm) => before.get(vm.message.id) !== vm)
    .map((vm) => vm.message.id);
};

const reaction = (messageId: string): LocalNostrReaction => ({
  createdAtSec: NOON + 2000,
  emoji: "👍",
  id: `reaction-${messageId}`,
  messageId,
  reactorPubkey: peerPubkey,
  wrapId: `reaction-wrap-${messageId}`,
});

describe("buildChatMessageViewModels sharing", () => {
  it("returns the previous result when nothing changed, even for rebuilt equal messages", () => {
    const first = buildChatMessageViewModels(inputs());
    expect(buildChatMessageViewModels(inputs(), first)).toBe(first);
  });

  it("replaces only the row an unrelated reaction lands on", () => {
    const build = createChatMessageViewModelsBuilder();
    const first = build(inputs());
    const next = build(
      inputs({
        reactionsByMessageId: new Map([["rumor-b", [reaction("rumor-b")]]]),
      }),
    );
    expect(replacedIds(first, next)).toEqual(["b"]);
  });

  it("keeps every earlier row when a message apart from the last run arrives", () => {
    const first = buildChatMessageViewModels(inputs());
    const next = buildChatMessageViewModels(
      inputs({
        chatMessages: [...conversation(), message("d", NOON + 2400, "in")],
      }),
      first,
    );
    expect(replacedIds(first, next)).toEqual(["d"]);
  });

  it("replaces the last row too when the new message joins its run and minute", () => {
    const first = buildChatMessageViewModels(inputs());
    const next = buildChatMessageViewModels(
      inputs({
        chatMessages: [...conversation(), message("d", NOON + 1810, "out")],
      }),
      first,
    );
    expect(replacedIds(first, next)).toEqual(["c", "d"]);
    expect(next.at(-2)).toMatchObject({
      groupPosition: "first",
      showTime: false,
    });
  });

  it("replaces only the message whose status flipped", () => {
    const pending = conversation().map((m) =>
      m.id === "a" ? { ...m, status: "pending" as const } : m,
    );
    const first = buildChatMessageViewModels(inputs({ chatMessages: pending }));
    const next = buildChatMessageViewModels(inputs(), first);
    expect(replacedIds(first, next)).toEqual(["a"]);
  });

  it("replaces only the rows a seen receipt marks", () => {
    const first = buildChatMessageViewModels(inputs());
    const next = buildChatMessageViewModels(
      inputs({ peerSeenSinceSec: NOON - 1, peerSeenUpToSec: NOON + 1 }),
      first,
    );
    expect(replacedIds(first, next)).toEqual(["a"]);
    expect(next[0]?.isSeen).toBe(true);
  });

  it("keeps check marks on either side of an unseen gap", () => {
    const rows = buildChatMessageViewModels(
      inputs({
        chatMessages: [0, 1, 2].map((n) => message(String(n), NOON + n, "out")),
        previousSeenWindows: [{ sinceSec: NOON - 1, seenUpToSec: NOON }],
        peerSeenSinceSec: NOON + 1,
        peerSeenUpToSec: NOON + 2,
      }),
    );
    expect(rows.map((row) => row.isSeen)).toEqual([true, false, true]);
  });

  it("replaces only the payment request when the wallet turns busy or its balance drops", () => {
    const first = buildChatMessageViewModels(inputs());
    const busy = buildChatMessageViewModels(
      inputs({ cashuIsBusy: true }),
      first,
    );
    expect(replacedIds(first, busy)).toEqual(["request"]);
    const poorer = buildChatMessageViewModels(
      inputs({ cashuIsBusy: true, cashuBalanceAfterMelt: 1 }),
      busy,
    );
    expect(poorer).toBe(busy);
  });

  it("replaces the rows whose texts a language change rewrites", () => {
    const first = buildChatMessageViewModels(inputs());
    const next = buildChatMessageViewModels(inputs({ lang: "cs" }), first);
    expect(replacedIds(first, next)).toEqual(["a", "b", "request", "c"]);
    expect(next[0]?.timeText).not.toBe(first[0]?.timeText);
  });
});

describe("buildChatMessageViewModels precomputed row fields", () => {
  it("parses links, npubs and tokens into inline entities with the preview link", () => {
    const npub = nip19.npubEncode(peerPubkey);
    const content = `see https://example.com/a, ${npub} cashuAbc end`;
    const [viewModel] = buildChatMessageViewModels(
      inputs({ chatMessages: [message("a", NOON, "in", content)] }),
    );
    expect(viewModel?.inlineEntities).toEqual([
      { kind: "text", text: "see " },
      {
        kind: "link",
        start: 4,
        url: "https://example.com/a",
        displayText: "https://example.com/a",
        trailingText: ",",
      },
      { kind: "text", text: " " },
      { kind: "npub", start: 27, text: npub, npub },
      { kind: "text", text: " " },
      { kind: "token", start: 28 + npub.length, text: "cashuAbc" },
      { kind: "text", text: " end" },
    ]);
    expect(viewModel?.linkPreviewUrl).toBe("https://example.com/a");
  });

  it("points a reply at its quoted message while the conversation holds it, even outside the loaded tail", () => {
    const viewModels = buildChatMessageViewModels(
      inputs({
        chatMessages: [
          message("a", NOON, "in"),
          message("b", NOON + 600, "out", "yes", { replyToId: "rumor-a" }),
          message("c", NOON + 1200, "out", "no", { replyToId: "rumor-gone" }),
        ],
        tailCount: 2,
      }),
    );
    expect(viewModels.map((vm) => vm.repliedMessageId)).toEqual(["a", null]);
  });

  it("drops the preview link of a deleted message", () => {
    const [viewModel] = buildChatMessageViewModels(
      inputs({
        chatMessages: [
          message("a", NOON, "in", "https://example.com", {
            deletedAtSec: NOON + 1,
          }),
        ],
      }),
    );
    expect(viewModel?.linkPreviewUrl).toBeNull();
  });

  it("sets the day separator, run positions and times from the neighbours", () => {
    const viewModels = buildChatMessageViewModels(
      inputs({
        chatMessages: [
          message("a", NOON, "out"),
          message("b", NOON + 10, "out", "edited", { isEdited: true }),
          message("c", NOON + 70, "out", "pending", { status: "pending" }),
          message("d", NOON + 80, "in"),
        ],
      }),
    );
    expect(
      viewModels.map(({ daySeparatorLabel, groupPosition, showTime }) => ({
        day: daySeparatorLabel !== null,
        groupPosition,
        showTime,
      })),
    ).toEqual([
      { day: true, groupPosition: "first", showTime: false },
      { day: false, groupPosition: "middle", showTime: true },
      { day: false, groupPosition: "last", showTime: true },
      { day: false, groupPosition: "single", showTime: true },
    ]);
    expect(viewModels[0]?.timeText).toBe("");
    expect(viewModels[1]?.timeText).toMatch(/ · chatEdited$/);
    expect(viewModels[2]?.timeText).toMatch(/ · chatPendingShort$/);
  });

  it("starts a new day and run on the next day", () => {
    const viewModels = buildChatMessageViewModels(
      inputs({
        chatMessages: [
          message("a", NOON, "out"),
          message("b", NOON + 86_400, "out"),
        ],
      }),
    );
    expect(viewModels[1]?.daySeparatorLabel).not.toBeNull();
    expect(viewModels[1]?.groupPosition).toBe("single");
  });

  it("marks an identity change notice and shows no time on it", () => {
    const [viewModel] = buildChatMessageViewModels(
      inputs({
        chatMessages: [
          message("a", NOON, "in", "[[linky:identity-change:custom:100]]"),
        ],
      }),
    );
    expect(viewModel).toMatchObject({
      isIdentityChange: true,
      showTime: false,
    });
  });
});

it("joins only consecutive messages by the same participant within five minutes and one day", () => {
  const first = { from: "alice", sentAt: NOON };
  const second = { from: "alice", sentAt: NOON + 1 };
  const third = { from: "alice", sentAt: NOON + 2 };
  const other = { from: "bob", sentAt: NOON + 3 };
  const rename = { ...second, renamedTo: "Weekend" };
  expect(messageLayout(null, first, rename).groupPosition).toBe("single");
  expect(messageLayout(rename, third, null)).toMatchObject({
    startsDay: false,
    groupPosition: "single",
  });
  expect(messageLayout(null, first, second).groupPosition).toBe("first");
  expect(messageLayout(first, second, third)).toMatchObject({
    groupPosition: "middle",
    showTime: false,
  });
  expect(messageLayout(second, third, other).groupPosition).toBe("last");
  expect(messageLayout(third, other, null).groupPosition).toBe("single");
  expect(
    messageLayout(first, { ...first, sentAt: NOON + 300 }, null).groupPosition,
  ).toBe("single");
  const midnight = new Date(2026, 1, 1).getTime() / 1000;
  expect(
    messageLayout(
      { ...first, sentAt: midnight - 1 },
      { ...first, sentAt: midnight },
      null,
    ),
  ).toMatchObject({ startsDay: true, groupPosition: "single" });
});
