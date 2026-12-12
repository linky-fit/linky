import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { encodeNprofile, Pubkey } from "@linky-fit/linkstr";
import { getPublicKey, nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";
import type { Translate } from "../i18n/index";
import { createSecretKey } from "../testing/nostrKeys";
import type { LocalNostrMessage, LocalNostrReaction } from "../types/appTypes";
import {
  buildChatMessageViewModels,
  createChatMessageViewModelsBuilder,
  type ChatMessageViewModel,
  type ChatMessageViewModelInputs,
} from "./chatMessageViewModels";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";

const peerPubkey = getPublicKey(createSecretKey(2));
const ownPubkey = getPublicKey(createSecretKey(3));
const NOON = Date.UTC(2026, 4, 12, 12) / 1000;
const t: Translate = (key) => key;

const msg = (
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

const conv = (): LocalNostrMessage[] => [
  msg("a", NOON, "out"),
  msg("b", NOON + 600, "in"),
  msg("request", NOON + 1200, "in", requestContent),
  msg("c", NOON + 1800, "out"),
];

const inputs = (
  ov: Partial<ChatMessageViewModelInputs> = {},
): ChatMessageViewModelInputs => ({
  bankPaymentOfferMessages: [],
  cashuBalanceAfterMelt: 100,
  cashuIsBusy: false,
  chatMessages: conv(),
  chatOwnPubkeyHex: ownPubkey,
  formatDisplayedAmountText: (amount) => `${amount} sat`,
  lang: "en",
  peerSeenSinceSec: 0,
  peerSeenUpToSec: 0,
  reactionsByMessageId: new Map(),
  receivedSatByRequestId: new Map(),
  t,
  ...ov,
});

const replacedIds = (
  prev: readonly ChatMessageViewModel[],
  next: readonly ChatMessageViewModel[],
): string[] => {
  const before = new Map(prev.map((vm) => [vm.message.id, vm]));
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

describe("buildChatMessageViewModels", () => {
  it("reuses unchanged rows across rebuilds, reactions, appends, status, seen, wallet, and language", () => {
    const build = createChatMessageViewModelsBuilder();
    const first = build(inputs());
    expect(buildChatMessageViewModels(inputs(), first)).toBe(first);

    expect(
      replacedIds(
        first,
        build(
          inputs({
            reactionsByMessageId: new Map([["rumor-b", [reaction("rumor-b")]]]),
          }),
        ),
      ),
    ).toEqual(["b"]);

    const appended = buildChatMessageViewModels(
      inputs({ chatMessages: [...conv(), msg("d", NOON + 2400, "in")] }),
      first,
    );
    expect(replacedIds(first, appended)).toEqual(["d"]);

    const joined = buildChatMessageViewModels(
      inputs({ chatMessages: [...conv(), msg("d", NOON + 1810, "out")] }),
      first,
    );
    expect(replacedIds(first, joined)).toEqual(["c", "d"]);
    expect(joined.at(-2)).toMatchObject({
      groupPosition: "first",
      showTime: false,
    });

    const pending = conv().map((m) =>
      m.id === "a" ? { ...m, status: "pending" as const } : m,
    );
    const pendingFirst = buildChatMessageViewModels(
      inputs({ chatMessages: pending }),
    );
    expect(
      replacedIds(
        pendingFirst,
        buildChatMessageViewModels(inputs(), pendingFirst),
      ),
    ).toEqual(["a"]);

    const seen = buildChatMessageViewModels(
      inputs({ peerSeenSinceSec: NOON - 1, peerSeenUpToSec: NOON + 1 }),
      first,
    );
    expect(replacedIds(first, seen)).toEqual(["a"]);
    expect(seen[0]?.isSeen).toBe(true);

    const busy = buildChatMessageViewModels(
      inputs({ cashuIsBusy: true }),
      first,
    );
    expect(replacedIds(first, busy)).toEqual(["request"]);
    expect(
      buildChatMessageViewModels(
        inputs({ cashuIsBusy: true, cashuBalanceAfterMelt: 1 }),
        busy,
      ),
    ).toBe(busy);

    const cs = buildChatMessageViewModels(inputs({ lang: "cs" }), first);
    expect(replacedIds(first, cs)).toEqual(["a", "b", "request", "c"]);
    expect(cs[0]?.timeText).not.toBe(first[0]?.timeText);
  });

  it("parses inline entities, drops preview on deleted messages, and marks identity changes", () => {
    const npub = nip19.npubEncode(peerPubkey);
    const [vm] = buildChatMessageViewModels(
      inputs({
        chatMessages: [
          msg(
            "a",
            NOON,
            "in",
            `see https://example.com/a, ${npub} cashuAbc end`,
          ),
        ],
      }),
    );
    expect(vm?.inlineEntities).toEqual([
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
    expect(vm?.linkPreviewUrl).toBe("https://example.com/a");

    const [del] = buildChatMessageViewModels(
      inputs({
        chatMessages: [
          msg("a", NOON, "in", "https://example.com", {
            deletedAtSec: NOON + 1,
          }),
        ],
      }),
    );
    expect(del?.linkPreviewUrl).toBeNull();

    const [idChange] = buildChatMessageViewModels(
      inputs({
        chatMessages: [
          msg("a", NOON, "in", "[[linky:identity-change:custom:100]]"),
        ],
      }),
    );
    expect(idChange).toMatchObject({ isIdentityChange: true, showTime: false });
  });

  it("sets day separators, run positions, and edited/pending times", () => {
    const vms = buildChatMessageViewModels(
      inputs({
        chatMessages: [
          msg("a", NOON, "out"),
          msg("b", NOON + 10, "out", "edited", { isEdited: true }),
          msg("c", NOON + 70, "out", "pending", { status: "pending" }),
          msg("d", NOON + 80, "in"),
          msg("e", NOON + 86_400, "in"),
        ],
      }),
    );
    expect(
      vms.map(({ daySeparatorLabel, groupPosition, showTime }) => ({
        day: daySeparatorLabel !== null,
        groupPosition,
        showTime,
      })),
    ).toEqual([
      { day: true, groupPosition: "first", showTime: false },
      { day: false, groupPosition: "middle", showTime: true },
      { day: false, groupPosition: "last", showTime: true },
      { day: false, groupPosition: "single", showTime: true },
      { day: true, groupPosition: "single", showTime: true },
    ]);
    expect(vms[0]?.timeText).toBe("");
    expect(vms[1]?.timeText).toMatch(/ · chatEdited$/);
    expect(vms[2]?.timeText).toMatch(/ · chatPendingShort$/);
  });
});
