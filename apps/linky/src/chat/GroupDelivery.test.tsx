import {
  encodeNpub,
  RumorId,
  GroupMessageReceipt,
  type GroupMessageDraft,
  type Pubkey,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  pinnedConversationKeysAtom,
  pinnedConversationPeers,
} from "@linky-fit/linky-core/react/contacts/usePinnedConversations";
import { groupId } from "@linky-fit/linky-core/lib/groupConversations";
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import {
  myProfileAtom,
  profileCacheAtom,
} from "@linky-fit/linky-core/state/contacts/profiles";
import { groupMessageRowsAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { Exit } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { router } from "expo-router";
import { afterEach, expect, it, vi } from "vitest";
import { byTestId, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId, pathOf } from "../navigation/routes";
import { GroupConversationScreen } from "./GroupScreens";

const me = makeIdentity().pubkey;
const ben = makeIdentity().pubkey;
const carla = makeIdentity().pubkey;
const members = groupId([me, ben, carla]);
const sendGroupMessage =
  vi.fn<
    (draft: GroupMessageDraft) => Promise<Exit.Exit<GroupMessageReceipt, Error>>
  >();
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({ sendGroupMessage }),
}));

afterEach(() => {
  testRoute.params = {};
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sendGroupMessage.mockReset();
});

const open = async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.setSystemTime(new Date("2026-01-03T12:00:00Z"));
  const sentAtSec = nowSeconds();
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [currentPubkeyAtom, me],
      [linkyStoreAtom, AsyncResult.success(makeTestLinkyStore().store)],
      [
        groupMessageRowsAtom,
        [
          {
            members,
            author: ben,
            text: "Meet up?",
            subject: "Ride",
            sentAtSec,
            rumorId: RumorId.make("ab".repeat(32)),
            action: null,
            replyTo: null,
            root: null,
          },
        ],
      ],
    ],
  });
  const salt = registry.get(deviceSaltAtom);
  testRoute.params = { id: paramId("groupConversation", "id", members, salt) };
  await render(<GroupConversationScreen />, registry);
  return { registry, salt, sentAtSec };
};

const element = (id: string) => byTestId(document.body, id);
const rename = async () => {
  await press(element("group-participants"));
  await press(element("group-rename-edit"));
  await typeInto(
    document.body.querySelector(
      '[data-testid="group-name"] input, input[data-testid="group-name"]',
    ),
    "Weekend",
  );
  await press(element("group-rename"));
};

it("pins and unpins the group from the header without a swipe", async () => {
  const { registry } = await open();
  const pin = () => element("conversation-pin");
  const isPinned = () =>
    registry
      .get(pinnedConversationKeysAtom)
      .has(pinnedConversationPeers([ben, carla]));
  expect(pin()?.getAttribute("aria-label")).toBe("Pin");
  await press(pin());
  expect(isPinned()).toBe(true);
  expect(pin()?.getAttribute("aria-label")).toBe("Unpin");
  await press(pin());
  expect(isPinned()).toBe(false);
});

it("registers an unsaved participant before opening their first direct conversation", async () => {
  const { registry, salt } = await open();
  await press(element("group-sender-avatar"));
  expect(router.push).toHaveBeenLastCalledWith(
    pathOf({ kind: "chat", id: `unknown:${ben}` }, salt),
  );
  expect(registry.get(unknownNamesAtom)).toHaveProperty(encodeNpub(ben));
});

it("shows profile names and pictures for the user and unsaved participants", async () => {
  const { registry } = await open();
  const picture = "https://example.com/ben.jpg";
  await act(async () => {
    registry.set(myProfileAtom, {
      ...registry.get(myProfileAtom),
      name: "Anna",
    });
    registry.set(unknownNamesAtom, { [encodeNpub(ben)]: "Ben" });
    registry.set(profileCacheAtom, {
      ...registry.get(profileCacheAtom),
      pictureByNpub: { [encodeNpub(ben)]: picture },
    });
  });
  await press(element("group-participants"));
  expect(document.body.textContent).toContain("Anna");
  expect(document.body.textContent).not.toContain("npub1");
  const participant = document.querySelector(
    `[data-testid="group-participant"] img[src="${picture}"]`,
  );
  expect(
    participant?.closest('[data-testid="group-participant"]')?.textContent,
  ).toContain("Ben");
});

const receipt = (failed: readonly Pubkey[]) =>
  Exit.succeed(
    new GroupMessageReceipt({
      rumorId: RumorId.make("cd".repeat(32)),
      failed,
      missingRelays: [],
    }),
  );

it("retries a partial rename only for the missing peer", async () => {
  const { sentAtSec } = await open();
  sendGroupMessage
    .mockResolvedValueOnce(receipt([carla]))
    .mockResolvedValueOnce(receipt([]));
  await rename();
  const first = sendGroupMessage.mock.calls[0]![0];
  expect(first.sentAt).toBeGreaterThan(sentAtSec);
  expect(element("group-rename-error")?.textContent).toContain(
    "Delivery unconfirmed",
  );
  await press(element("group-rename"));
  expect(sendGroupMessage.mock.calls[1]?.[0]).toMatchObject({
    ...first,
    retryOnly: [carla],
  });
});

it("does not substitute a failed rename for the user's draft", async () => {
  await open();
  const input = document.body.querySelector<HTMLTextAreaElement>("textarea")!;
  Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set?.call(input, "See you there");
  await act(async () => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  sendGroupMessage
    .mockResolvedValueOnce(Exit.fail(new Error("offline")))
    .mockResolvedValueOnce(receipt([]));
  await rename();
  await press(element("group-send"));
  expect(sendGroupMessage.mock.calls[1]?.[0].content).toBe("See you there");
});
