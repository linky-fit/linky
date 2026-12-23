import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { encodeNprofile, encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { buildCashuPaymentRequestMessage } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { formatContactMessageTimestamp } from "@linky-fit/linky-core/utils/formatting";
import { createIdFromString } from "@linky-fit/linksync";
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { GroupConversationRow } from "./GroupConversations";
import { useGroupRows } from "./groupRows";

const me = makeIdentity().pubkey;
const ben = makeIdentity().pubkey;
const carla = makeIdentity().pubkey;
const sentAt = new Date(2020, 4, 6).getTime() / 1000;

const latest = { text: "" };

vi.mock("@linky-fit/linky-core/react/messages/useGroupConversations", () => ({
  useGroupConversations: () => ({
    me,
    blocked: new Set(),
    savedNpubOf: () => undefined,
    nameOf: (key: string) => (key === ben ? "Ben" : "Carla"),
    groups: [
      {
        id: "ride",
        recipients: [ben, carla],
        subject: "Weekend ride",
        messages: [
          {
            from: ben,
            sentAt,
            text: latest.text,
            image: null,
            renamedTo: null,
          },
        ],
      },
    ],
  }),
}));
vi.mock(
  "@linky-fit/linky-core/state/contacts/readModel",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/readModel")
      >()),
      contactsAtom: Atom.make(() => [
        {
          id: createIdFromString<"Contact">("carla"),
          name: "Carla",
          npub: encodeNpub(carla),
        },
      ]),
    };
  },
);

function Rows() {
  return useGroupRows(null).map((entry) => (
    <GroupConversationRow key={entry.id} entry={entry} pinned={false} />
  ));
}

const request = (payable: boolean) =>
  buildCashuPaymentRequestMessage({
    amount: payable ? 21 : 0,
    mintUrls: ["https://mint.example"],
    requestId: PaymentRequestId.make("request-1"),
    recipientNprofile: encodeNprofile(ben, []),
  });

it.each([
  [`Ask nostr:${encodeNpub(carla)}`, "Ask Carla"],
  [request(true), "Requesting 21 sat"],
  [request(false), "Payment request"],
])(
  "tells a screen reader a group's unread state, last message and time (%s)",
  async (text, spoken) => {
    latest.text = text;
    const container = await render(<Rows />);
    expect(container.querySelector("button")?.getAttribute("aria-label")).toBe(
      `Weekend ride, New messages, Ben: ${spoken}, ${formatContactMessageTimestamp(sentAt)}`,
    );
  },
);
