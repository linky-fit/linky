import {
  createId,
  makeGroupMessagesRepository,
  OwnerId,
  type ContactId,
  type ListingRecord,
} from "@linky-fit/linksync";
import {
  encodeNpub,
  encodeNsec,
  parseSharedListingMessage,
  SharedListing,
  sharedListingMessageText,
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
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import { listingOfRecord } from "@linky-fit/linky-core/lib/listings";
import { listingRecordsAtom } from "@linky-fit/linky-core/state/contacts/listingRows";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  myProfileAtom,
  profileCacheAtom,
} from "@linky-fit/linky-core/state/contacts/profiles";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNsecAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { LocalizedError } from "@linky-fit/linky-core/utils/localizedError";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { Exit } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { router } from "expo-router";
import { afterEach, expect, it, vi } from "vitest";
import { byTestId, press, typeInto } from "../../test/dom";
import { render, settle, unmountAll } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId, pathOf } from "../navigation/routes";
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

vi.mock(
  "@linky-fit/linky-core/lib/groupConversations",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@linky-fit/linky-core/lib/groupConversations")
      >();
    return {
      ...original,
      storeGroupMessage: vi.fn(original.storeGroupMessage),
    };
  },
);

const upload = vi.fn<() => Promise<PrivateImage>>();
vi.mock("../files/privateFileUpload", () => ({
  uploadStagedFile: () => upload(),
}));

afterEach(() => {
  upload.mockReset();
  vi.restoreAllMocks();
  testRoute.params = {};
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sendGroupMessage.mockReset();
});

const dana = makeIdentity().pubkey;
const otherMembers = groupId([me, ben, dana]);
const danaId: ContactId = createId<"Contact">();
const ownListing: ListingRecord = {
  id: createId<"Listing">(),
  createdAtSec: 1,
  side: "offer",
  title: "Farm eggs",
  amount: "90",
  currency: "CZK",
  unit: "10 pcs",
  priceByAgreement: null,
  description: null,
  image: null,
  audience: null,
  pausedAtSec: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ownerId: OwnerId.orThrow(createId()),
};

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
      [
        contactsAtom,
        [
          {
            id: danaId,
            name: "Dana",
            npub: encodeNpub(dana),
          },
        ],
      ],
      [listingRecordsAtom, [ownListing]],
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
const nameInput = () =>
  document.body.querySelector<HTMLInputElement>(
    '[data-testid="group-name"] input, input[data-testid="group-name"]',
  );
const rename = async () => {
  await press(element("group-participants"));
  await press(element("group-rename-edit"));
  await typeInto(nameInput(), "Weekend");
  await press(element("group-rename"));
};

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

it("renames on Enter only when the Rename button would", async () => {
  await open();
  sendGroupMessage.mockResolvedValue(receipt([]));
  await press(element("group-participants"));
  await press(element("group-rename-edit"));
  const pressEnter = () =>
    act(async () => {
      nameInput()?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
  await pressEnter();
  await typeInto(nameInput(), " ");
  await pressEnter();
  expect(sendGroupMessage).not.toHaveBeenCalled();
  await typeInto(nameInput(), "Weekend");
  await pressEnter();
  expect(sendGroupMessage).toHaveBeenCalledTimes(1);
  expect(sendGroupMessage.mock.calls[0]?.[0]).toMatchObject({
    subject: "Weekend",
  });
});

it("does not substitute a failed rename for the user's draft", async () => {
  await open();
  await typeDraft("See you there");
  sendGroupMessage
    .mockResolvedValueOnce(Exit.fail(new Error("offline")))
    .mockResolvedValueOnce(receipt([]));
  await rename();
  await press(element("group-send"));
  expect(sendGroupMessage.mock.calls[1]?.[0]).toMatchObject({
    content: "See you there",
  });
});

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

it("accepts the next draft while delivery is pending and keeps it after success", async () => {
  await open();
  const finish = holdDelivery();
  const input = await typeDraft("First");
  await press(element("group-send"));
  expect(input.disabled).toBe(false);
  expect(input.value).toBe("");
  await typeDraft("Second");
  await press(element("group-send"));
  expect(sendGroupMessage).toHaveBeenCalledTimes(1);
  await finish([]);
  expect(input.value).toBe("Second");
});

it("retries a partial send separately from the next draft", async () => {
  await open();
  const finish = holdDelivery();
  sendGroupMessage.mockResolvedValueOnce(receipt([]));
  const input = await typeDraft("First");
  await press(element("group-send"));
  await typeDraft("Second");
  await finish([carla]);
  expect(input.value).toBe("Second");
  await press(element("group-send"));
  expect(sendGroupMessage).toHaveBeenCalledTimes(1);
  expect(element("group-error")?.textContent).toContain("First");
  await press(element("group-retry"));
  expect(sendGroupMessage.mock.calls[1]?.[0]).toMatchObject({
    ...sendGroupMessage.mock.calls[0]![0],
    retryOnly: [carla],
  });
  expect(input.value).toBe("Second");
});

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

it("keeps a reply's target with its draft", async () => {
  const group = await open();
  await openActions();
  await press(actionNamed("Reply"));
  await typeDraft("At nine");
  await leaveAndReturn(group);
  sendGroupMessage.mockResolvedValue(receipt([]));
  await press(element("group-send"));
  expect(sendGroupMessage.mock.calls[0]?.[0]).toMatchObject({
    content: "At nine",
    replyTo: RumorId.make("ab".repeat(32)),
  });
  await leaveAndReturn(group);
  expect(draftText()).toBe("");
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

it("keeps a failed message when ArrowUp would edit the last one", async () => {
  await open("My plan", me);
  sendGroupMessage.mockResolvedValueOnce(receipt([carla]));
  const input = await typeDraft("First");
  await press(element("group-send"));
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }),
    );
  });
  expect(input.value).toBe("");
  expect(element("group-error")?.textContent).toContain("First");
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

it("keeps saying a sent file was not saved while the text after it is", async () => {
  const group = await open();
  await typeDraftAndPastePhoto();
  upload.mockResolvedValue(image);
  sendGroupMessage.mockResolvedValueOnce(receipt([]));
  const finishText = holdDelivery();
  vi.mocked(storeGroupMessage).mockResolvedValueOnce({
    ok: false,
    error: "disk full",
  });
  await press(element("group-send"));
  await typeDraft("Next");
  await finishText([]);
  // The composer animates its old header out; a remounted one shows only what holds now.
  await leaveAndReturn(group);

  expect(sendGroupMessage).toHaveBeenCalledTimes(2);
  expect(element("group-error")?.textContent).toContain("Sent, but");

  sendGroupMessage.mockResolvedValueOnce(receipt([]));
  await press(element("group-send"));
  await leaveAndReturn(group);
  expect(element("group-error")).toBeNull();
});

it("says why a file could not be sent, and keeps it with the draft", async () => {
  await open();
  const input = await typeDraftAndPastePhoto();
  upload.mockRejectedValueOnce(
    new LocalizedError("chatAttachmentUnreadable", "image-load-failed"),
  );
  await press(element("group-send"));

  expect(element("group-error")?.textContent).toBe(
    "File not sent because Linky can't open it. Choose it again or try a different one.",
  );
  expect(sendGroupMessage).not.toHaveBeenCalled();
  expect(input.value).toBe("Our route");
  expect(
    document.body.querySelector('[aria-label^="Remove attachment"]'),
  ).not.toBeNull();
});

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

it("mentions a contact and attaches a listing from the @ suggestions", async () => {
  await open();
  sendGroupMessage.mockResolvedValue(receipt([]));
  await typeDraft("Ask @Da");
  await press(element("chat-mention-suggestion"));
  const input = await typeDraft(`Ask ${encodeNpub(dana)} about @eggs`);
  await press(element("chat-mention-listing"));
  expect(input.value).toBe(`Ask ${encodeNpub(dana)} about `);
  await press(element("group-send"));
  const draft = sendGroupMessage.mock.calls[0]![0];
  const sent =
    "content" in draft ? parseSharedListingMessage(draft.content) : null;
  expect(sent?.note).toBe(`Ask ${encodeNpub(dana)} about`);
  expect(sent?.shared).toMatchObject({
    author: me,
    listing: { title: "Farm eggs" },
  });
});

it("shows a mentioned contact as a pill and a shared listing as its card", async () => {
  const shared = new SharedListing({
    author: ben,
    listing: listingOfRecord(ownListing)!,
  });
  const { salt } = await open(
    sharedListingMessageText(shared, `Ask ${encodeNpub(dana)} first`),
  );
  const bubble = element("chat-bubble")!;
  expect(bubble.textContent).toContain("Farm eggs");
  expect(bubble.textContent).toContain("Ask Dana first");
  expect(bubble.textContent).not.toContain(encodeNpub(dana));
  await press(bubble.querySelector<HTMLElement>('[aria-label="Dana"]'));
  expect(router.push).toHaveBeenLastCalledWith(
    pathOf({ kind: "contact", id: danaId }, salt),
  );
});
