import { getPublicKey, nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";
import type { Translate } from "../i18n/index";
import { createSecretKey } from "../testing/nostrKeys";
import type { LocalNostrMessage } from "../types/appTypes";
import {
  buildChatMessageViewModels,
  type ChatMessageViewModelInputs,
} from "./chatMessageViewModels";

const peerPubkey = getPublicKey(createSecretKey(2));
const ownPubkey = getPublicKey(createSecretKey(3));
// Noon UTC stays on one local day in every time zone the suite runs in.
const NOON = Date.UTC(2026, 4, 12, 12) / 1000;
const t: Translate = (key) => key;

const message = (
  id: string,
  createdAtSec: number,
  direction: "in" | "out",
  content = "",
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

const inputs = (
  overrides: Partial<ChatMessageViewModelInputs> = {},
): ChatMessageViewModelInputs => ({
  bankPaymentOfferMessages: [],
  cashuBalanceAfterMelt: 100,
  chatMessages: [],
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

describe("buildChatMessageViewModels", () => {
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
});
