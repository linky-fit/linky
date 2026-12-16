import {
  createId,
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
  type GroupSendDraft,
  type Pubkey,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { groupId } from "@linky-fit/linky-core/lib/groupConversations";
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import { listingOfRecord } from "@linky-fit/linky-core/lib/listings";
import { listingRecordsAtom } from "@linky-fit/linky-core/state/contacts/listingRows";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  myProfileAtom,
  profileCacheAtom,
} from "@linky-fit/linky-core/state/contacts/profiles";
import { groupMessageRowsAtom } from "@linky-fit/linky-core/state/messages/readModel";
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
import { router } from "expo-router";
import { afterEach, expect, it, vi } from "vitest";
import { byTestId, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";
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

const open = async (text = "Meet up?") => {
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
      [linkyStoreAtom, AsyncResult.success(makeTestLinkyStore().store)],
      [
        groupMessageRowsAtom,
        [
          {
            members,
            author: ben,
            text,
            subject: "Ride",
            sentAtSec,
            rumorId: RumorId.make("ab".repeat(32)),
            image: null,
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

it("keeps a failed file staged and retries only missing copies without another upload", async () => {
  await open();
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
  upload.mockResolvedValue(image);
  sendGroupMessage
    .mockResolvedValueOnce(receipt([carla]))
    .mockResolvedValue(receipt([]));
  await press(element("group-send"));
  expect(sendGroupMessage).toHaveBeenCalledTimes(1);
  expect(sendGroupMessage.mock.calls[0]?.[0]).toMatchObject({ image });
  expect(input.value).toBe("Our route");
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
  expect(input.value).toBe("");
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
