import { makeGroupMessagesRepository } from "@linky-fit/linksync";
import {
  encodeNsec,
  PrivateImage,
  RumorId,
  GroupMessageReceipt,
  GroupMessageReceived,
  UnixSeconds,
  type GroupSendDraft,
  type Pubkey,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  groupId,
  storeGroupMessage,
} from "@linky-fit/linky-core/lib/groupConversations";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNsecAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { Exit } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render, settle, unmountAll } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";
import { GroupConversationScreen } from "./GroupScreens";

const { pubkey: me, secretKey } = makeIdentity();
const ben = makeIdentity().pubkey;
const carla = makeIdentity().pubkey;
const members = groupId([me, ben, carla]);
const sendGroupMessage =
  vi.fn<
    (draft: GroupSendDraft) => Promise<Exit.Exit<GroupMessageReceipt, Error>>
  >();
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({ sendGroupMessage }),
}));

const upload = vi.fn<() => Promise<PrivateImage>>();
vi.mock("../files/privateFileUpload", () => ({
  uploadStagedFile: () => upload(),
}));

afterEach(() => {
  upload.mockReset();
  vi.restoreAllMocks();
  testRoute.params = {};
  vi.unstubAllGlobals();
  sendGroupMessage.mockReset();
});

const dana = makeIdentity().pubkey;
const otherMembers = groupId([me, ben, dana]);
const open = async (text = "Meet up?", author = ben) => {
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
  const { store } = makeTestLinkyStore();
  const groupMessages = makeGroupMessagesRepository(store);
  for (const [messageId, from, content, subject, others] of [
    [RumorId.make("ab".repeat(32)), author, text, "Ride", [ben, carla]],
    [RumorId.make("ef".repeat(32)), ben, "Lunch?", "Lunch", [ben, dana]],
  ] as const)
    await storeGroupMessage(
      groupMessages,
      new GroupMessageReceived({
        messageId,
        from,
        text: content,
        subject,
        members: [me, ...others],
        sentAt: UnixSeconds.make(sentAtSec),
      }),
    );
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [currentPubkeyAtom, me],
      [currentNsecAtom, encodeNsec(secretKey)],
      [contactsAtom, []],
      [linkyStoreAtom, AsyncResult.success(store)],
    ],
  });
  // Mounted so these seeds outlive the screen, as the app shell keeps them.
  registry.mount(contactsAtom);
  registry.mount(currentPubkeyAtom);
  registry.mount(currentNsecAtom);
  registry.mount(linkyStoreAtom);
  const salt = registry.get(deviceSaltAtom);
  testRoute.params = { id: paramId("groupConversation", "id", members, salt) };
  await render(<GroupConversationScreen />, registry);
  await settle();
  return { registry, salt, sentAtSec };
};

const element = (id: string) => byTestId(document.body, id);

const receipt = (failed: readonly Pubkey[]) =>
  Exit.succeed(
    new GroupMessageReceipt({
      rumorId: RumorId.make("cd".repeat(32)),
      failed,
      missingRelays: [],
    }),
  );

const openActions = () =>
  act(async () => {
    element("chat-bubble")?.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
  });
const actionNamed = (name: string) =>
  [
    ...document.body.querySelectorAll<HTMLElement>(
      '[data-testid="message-action"]',
    ),
  ].find((action) => action.textContent?.includes(name)) ?? null;

const holdDelivery = () => {
  let finish!: (result: ReturnType<typeof receipt>) => void;
  sendGroupMessage.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  return (failed: readonly Pubkey[]) =>
    act(async () => finish(receipt(failed)));
};

const typeDraft = async (value: string) => {
  const input = document.body.querySelector<HTMLTextAreaElement>("textarea")!;
  Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set?.call(input, value);
  await act(async () => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
};

const leaveAndReturn = async (
  {
    registry,
    salt,
  }: Pick<Awaited<ReturnType<typeof open>>, "registry" | "salt">,
  returnTo = members,
) => {
  await unmountAll();
  testRoute.params = { id: paramId("groupConversation", "id", returnTo, salt) };
  await render(<GroupConversationScreen />, registry);
  await settle();
};
const draftText = () => document.body.querySelector("textarea")?.value;

it("keeps each group's draft while the user is elsewhere", async () => {
  const group = await open();
  await typeDraft("See you there");
  await leaveAndReturn(group, otherMembers);
  expect(draftText()).toBe("");
  await typeDraft("Other plans");
  await leaveAndReturn(group);
  expect(draftText()).toBe("See you there");
  await leaveAndReturn(group, otherMembers);
  expect(draftText()).toBe("Other plans");
});

it("keeps the draft apart from an edit", async () => {
  const group = await open("My plan", me);
  await typeDraft("See you there");
  await openActions();
  await press(actionNamed("Edit"));
  await typeDraft("My new plan");
  await leaveAndReturn(group);
  expect(draftText()).toBe("My new plan");
  sendGroupMessage.mockResolvedValue(receipt([]));
  await press(element("group-send"));
  expect(sendGroupMessage.mock.calls[0]?.[0]).toMatchObject({
    action: { kind: "edit", text: "My new plan" },
  });
  expect(draftText()).toBe("See you there");
});

it("keeps a message that failed while the user was elsewhere and retries it once", async () => {
  const group = await open();
  const failFirst = holdDelivery();
  await typeDraft("First");
  await press(element("group-send"));
  await leaveAndReturn(group);
  await typeDraft("Second");
  await press(element("group-send"));
  expect(sendGroupMessage).toHaveBeenCalledTimes(1);
  await unmountAll();
  await failFirst([carla]);
  await leaveAndReturn(group);
  expect(element("group-error")?.textContent).toContain("First");
  expect(draftText()).toBe("Second");

  const finishRetry = holdDelivery();
  await press(element("group-retry"));
  await leaveAndReturn(group);
  await press(element("group-retry"));
  expect(sendGroupMessage).toHaveBeenCalledTimes(2);
  expect(sendGroupMessage.mock.calls[1]?.[0]).toMatchObject({
    ...sendGroupMessage.mock.calls[0]![0],
    retryOnly: [carla],
  });
  await finishRetry([]);
  sendGroupMessage.mockResolvedValueOnce(receipt([]));
  await press(element("group-send"));
  expect(sendGroupMessage.mock.calls[2]?.[0]).toMatchObject({
    content: "Second",
  });
});

const image = new PrivateImage({
  url: "https://blossom.test/ride",
  fileType: "image/jpeg",
  encryptionAlgorithm: "aes-gcm",
  key: "01".repeat(32),
  nonce: "02".repeat(12),
  encryptedSha256: "03".repeat(32),
  originalSha256: "04".repeat(32),
  encryptedSize: 1234,
  storageEncoding: "raw",
});

const typeDraftAndPastePhoto = async () => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const input = await typeDraft("Our route");
  const paste = new Event("paste", { bubbles: true });
  Object.defineProperty(paste, "clipboardData", {
    value: { files: [new File(["photo"], "ride.jpg", { type: "image/jpeg" })] },
  });
  await act(async () => {
    input.dispatchEvent(paste);
  });
  return input;
};

it("keeps a failed file staged and retries only missing copies without another upload", async () => {
  const group = await open();
  const input = await typeDraftAndPastePhoto();
  upload.mockResolvedValue(image);
  sendGroupMessage
    .mockResolvedValueOnce(receipt([carla]))
    .mockResolvedValue(receipt([]));
  await press(element("group-send"));
  expect(sendGroupMessage).toHaveBeenCalledTimes(1);
  expect(sendGroupMessage.mock.calls[0]?.[0]).toMatchObject({ image });
  expect(input.value).toBe("Our route");
  await leaveAndReturn(group);
  expect(draftText()).toBe("Our route");
  await press(element("group-send"));
  expect(upload).toHaveBeenCalledTimes(1);
  expect(sendGroupMessage.mock.calls[1]?.[0]).toMatchObject({
    ...sendGroupMessage.mock.calls[0]![0],
    retryOnly: [carla],
  });
  expect(sendGroupMessage.mock.calls[2]?.[0]).toMatchObject({
    content: "Our route",
  });
  expect(sendGroupMessage.mock.calls[2]![0].sentAt).toBeGreaterThan(
    sendGroupMessage.mock.calls[1]![0].sentAt,
  );
  expect(draftText()).toBe("");
});
