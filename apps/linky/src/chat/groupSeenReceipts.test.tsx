import {
  AppMessageReceived,
  groupSeenReceipts,
  RumorId,
  WrapDelivery,
  WrapId,
  RelayUrl,
  UnixSeconds,
  type Pubkey,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { groupConversations } from "@linky-fit/linky-core/lib/groupConversations";
import { seenReceiptsEnabledAtSecAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { Exit } from "effect";
import { SEEN_RECEIPT_RETRY_DELAYS_MS } from "@linky-fit/linky-core/lib/seenReceiptSender";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { useGroupSeen, useGroupSeenInbox } from "./groupSeenReceipts";

const sendAppMessage = vi.fn(
  async (): Promise<Exit.Exit<{ recipientCopy: WrapDelivery }, string>> =>
    Exit.succeed({
      recipientCopy: new WrapDelivery({
        wrapId: WrapId.make("ce".repeat(32)),
        acceptedBy: [RelayUrl.make("wss://reader.test")],
        acceptedInMs: [12],
        rejectedBy: [],
      }),
    }),
);
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({ sendAppMessage }),
}));

const me = makeIdentity().pubkey;
const ben = makeIdentity().pubkey;
const carla = makeIdentity().pubkey;
const outsider = makeIdentity().pubkey;
const group = groupConversations(
  [me, ben, ben, carla, ben].map((author, i) => ({
    author,
    members: JSON.stringify([me, ben, carla]),
    sentAtSec: 100 + i,
    text: "Hello",
    image: null,
    rumorId: String(i).repeat(64),
    subject: null,
    action: null,
    replyTo: null,
    root: null,
  })),
  me,
  new Set(),
)[0]!;
const id = (n: number) => RumorId.make(String(n).repeat(64));

it("reports only visible, eligible messages to their author once", async () => {
  const registry = makeTestAppRegistry();
  registry.set(seenReceiptsEnabledAtSecAtom, null);
  const visible = [id(0), id(1), id(2), id(4)];
  function Probe({ blocked }: { blocked: boolean }) {
    useGroupSeen(group, me, visible, blocked);
    return null;
  }
  await render(<Probe blocked={false} />, registry);
  expect(sendAppMessage).not.toHaveBeenCalled();
  const blockedRegistry = makeTestAppRegistry();
  blockedRegistry.set(seenReceiptsEnabledAtSecAtom, 101);
  await render(<Probe blocked />, blockedRegistry);
  expect(sendAppMessage).not.toHaveBeenCalled();
  await act(async () => registry.set(seenReceiptsEnabledAtSecAtom, 101));
  expect(sendAppMessage).toHaveBeenCalledTimes(1);
  expect(sendAppMessage).toHaveBeenCalledWith(
    groupSeenReceipts.draft(ben, [id(4), id(2)]),
  );
});

it("requires every participant's own receipt for the original group message", async () => {
  const receipt = (from: Pubkey, target: RumorId) =>
    new AppMessageReceived({
      from,
      app: groupSeenReceipts.app,
      content: groupSeenReceipts.draft(me, [target]).content,
      messageId: id(9),
      clientId: null,
      sentAt: UnixSeconds.make(109),
    });
  function Probe() {
    const receive = useGroupSeenInbox(me);
    const seen = useGroupSeen(group, me, [], false);
    return (
      <button
        onClick={() => {
          void receive(receipt(ben, id(0)));
          void receive(receipt(outsider, id(0)));
          void receive(receipt(carla, id(1)));
        }}
        onDoubleClick={() => void receive(receipt(carla, id(0)))}
      >
        {[ben, carla]
          .map((reader) => String(seen(group.messages.at(-1)!, reader)))
          .join(",")}
      </button>
    );
  }
  const container = await render(<Probe />);
  const button = container.querySelector("button")!;
  await act(async () => button.click());
  expect(button.textContent).toBe("true,false");
  await act(async () => {
    button.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  expect(button.textContent).toBe("true,true");
});

it("retries a failed receipt only while sharing is enabled", async () => {
  vi.useFakeTimers();
  try {
    const registry = makeTestAppRegistry();
    registry.set(seenReceiptsEnabledAtSecAtom, 101);
    const visible = [id(4)];
    function Probe() {
      useGroupSeen(group, me, visible, false);
      return null;
    }
    sendAppMessage
      .mockClear()
      .mockResolvedValueOnce(Exit.fail("offline"))
      .mockResolvedValueOnce(Exit.fail("offline"));
    await render(<Probe />, registry);
    expect(sendAppMessage).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEEN_RECEIPT_RETRY_DELAYS_MS[0]);
    });
    expect(sendAppMessage).toHaveBeenCalledTimes(2);
    await act(async () => registry.set(seenReceiptsEnabledAtSecAtom, null));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEEN_RECEIPT_RETRY_DELAYS_MS[1]);
    });
    expect(sendAppMessage).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
