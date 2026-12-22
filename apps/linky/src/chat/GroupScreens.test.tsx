import { encodeNpub, RumorId } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { buildLoreleiAvatarUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { groupConversations } from "@linky-fit/linky-core/lib/groupConversations";
import { profileCacheAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { router } from "expo-router";
import { act, useEffect } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { byTestId, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { ContactsList } from "../contacts/ContactsList";
import { GroupConversationRow } from "../contacts/GroupConversations";
import { NewGroupButton } from "../contacts/NewGroupButton";
import { useGroupRows } from "../contacts/groupRows";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId, pathOf } from "../navigation/routes";
import { useLocalReadCursor } from "./localReadCursor";
import { GroupConversationScreen, NewGroupScreen } from "./GroupScreens";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  return () => {
    conversation = groupOf(null);
    testRoute.params = {};
    testRoute.pathname = "/contacts";
    vi.unstubAllGlobals();
  };
});

const contacts = Array.from({ length: 10 }, (_, i) => {
  const pubkey = makeIdentity().pubkey;
  return { pubkey, npub: encodeNpub(pubkey), name: `Contact ${i}` };
});
const start = vi.fn(() => "group");
const me = makeIdentity().pubkey;
const blocked = makeIdentity().pubkey;
const send = vi.fn();
const rename = vi.fn(async () => true);
const [ben, carla] = contacts;
if (!ben || !carla) throw new Error("Missing test participants");
const members = [me, ben.pubkey, carla.pubkey];
const groupOf = (replyTo: RumorId | null) =>
  groupConversations(
    [ben, ben, ben, carla, ben].map(({ pubkey }, i) => ({
      members: JSON.stringify(members),
      author: pubkey,
      subject: "Ride",
      sentAtSec: 100 + i,
      text: "Message " + i,
      rumorId: RumorId.make(String(i).repeat(64)),
      image: null,
      action: null,
      replyTo: i === 4 ? replyTo : null,
      root: null,
    })),
    me,
    new Set(),
  )[0]!;
let conversation = groupOf(null);

vi.mock("@linky-fit/linky-core/react/messages/useGroupConversations", () => ({
  useGroupConversations: () => ({
    contacts,
    groups: [
      ...(testRoute.params.id ? [conversation] : []),
      {
        id: "existing",
        recipients: [blocked, contacts[0]?.pubkey],
        messages: [],
      },
    ],
    me,
    blocked: new Set([blocked]),
    start,
    chatIdOf: (pubkey: string) => `chat-${pubkey}`,
    savedNpubOf: (pubkey: string) =>
      contacts.find((c) => c.pubkey === pubkey)?.npub,
    nameOf: (pubkey: string) =>
      contacts.find((c) => c.pubkey === pubkey)?.name ?? "Unknown",
  }),
  useGroupComposer: () => ({ draft: "Ready to send", send, files: [] }),
  useGroupRename: () => ({ rename }),
}));

it("opens a new group conversation without opting in", async () => {
  const registry = makeTestAppRegistry();
  const container = await render(<NewGroupButton />, registry);
  await press(byTestId(container, "new-group"));
  expect(router.replace).toHaveBeenLastCalledWith(
    pathOf({ kind: "newGroup" }, registry.get(deviceSaltAtom)),
  );
});

it("requires two contacts and caps the picker at nine", async () => {
  const registry = makeTestAppRegistry();
  const container = await render(<NewGroupScreen />, registry);
  const pressButton = (id: string) => press(byTestId(container, id));
  const pick = (index: number) =>
    pressButton(`group-contact-${contacts[index]?.npub}`);
  await pick(0);
  await pressButton("group-start");
  expect(start).not.toHaveBeenCalled();
  for (let i = 1; i < 10; i++) await pick(i);
  await pressButton("group-start");
  expect(start).toHaveBeenCalledWith(
    contacts.slice(0, 9).map((c) => c.pubkey),
    "",
  );
});

it("keeps a group read-only when one of the recipients is blocked", async () => {
  const registry = makeTestAppRegistry();
  testRoute.params = {
    id: paramId(
      "groupConversation",
      "id",
      "existing",
      registry.get(deviceSaltAtom),
    ),
  };
  const container = await render(<GroupConversationScreen />, registry);
  const button = container.querySelector<HTMLButtonElement>(
    '[data-testid="group-send"]',
  );
  expect(button?.disabled).toBe(true);
  expect(container.textContent).toContain("a participant is blocked");
  expect(container.textContent).not.toContain("Older versions of Linky");
  await press(byTestId(container, "group-participants"));
  expect(document.body.textContent).toContain("Older versions of Linky");
});

function GroupRows() {
  return useGroupRows(null).map((entry) => (
    <GroupConversationRow key={entry.id} entry={entry} pinned={false} />
  ));
}

const openGroup = (registry: ReturnType<typeof makeTestAppRegistry>) => {
  testRoute.params = {
    id: paramId(
      "groupConversation",
      "id",
      conversation.id,
      registry.get(deviceSaltAtom),
    ),
  };
};

it("highlights only the group open beside the list", async () => {
  const registry = makeTestAppRegistry();
  openGroup(registry);
  const salt = registry.get(deviceSaltAtom);
  testRoute.pathname = pathOf(
    { kind: "groupConversation", id: conversation.id },
    salt,
  );
  const pane = await render(<ContactsList inPane />, registry);
  const current = '[data-testid="group-row"] [aria-current="true"]';
  expect(pane.querySelector(current)).not.toBeNull();
  testRoute.pathname = pathOf({ kind: "chat", id: conversation.id }, salt);
  const direct = await render(<ContactsList inPane />, registry);
  expect(byTestId(direct, "group-row")).not.toBeNull();
  expect(direct.querySelector(current)).toBeNull();
});

it("marks the first new group message after the last visit", async () => {
  const registry = makeTestAppRegistry();
  function LastVisit() {
    const { observe } = useLocalReadCursor(conversation.id, "previous", 102);
    useEffect(() => observe(["previous"]), [observe]);
    return null;
  }
  await render(<LastVisit />, registry);
  openGroup(registry);
  const container = await render(<GroupConversationScreen />, registry);
  const divider = byTestId(container, "chat-unread-divider");
  expect(divider?.parentElement?.textContent).toContain("Message 3");
});

it("shows the same participant pictures in the group list and header", async () => {
  const registry = makeTestAppRegistry();
  const picture = "https://example.com/ben.jpg";
  registry.set(profileCacheAtom, {
    ...registry.get(profileCacheAtom),
    pictureByNpub: { [ben.npub]: picture },
  });
  openGroup(registry);
  const container = await render(
    <>
      <GroupRows />
      <GroupConversationScreen />
    </>,
    registry,
  );
  const expected = conversation.recipients.map((key) =>
    key === ben.pubkey ? picture : buildLoreleiAvatarUrl(carla.npub),
  );
  for (const id of ["group-participants", "group-row"]) {
    const images = container.querySelectorAll<HTMLImageElement>(
      `[data-testid="${id}"] img`,
    );
    expect(
      Array.from(images, (image) => image.src),
      id,
    ).toEqual(expected);
  }
});

it("returns to the latest group message without animation after sending", async () => {
  const registry = makeTestAppRegistry();
  openGroup(registry);
  const container = await render(<GroupConversationScreen />, registry);
  const list = byTestId(container, "group-messages")!;
  const scroll = vi.fn();
  list.scroll = scroll;
  await act(async () => {
    list.scrollTop = 300;
    list.dispatchEvent(new Event("scroll"));
  });
  send.mockResolvedValueOnce(true);
  await press(byTestId(container, "group-send"));
  expect(scroll).toHaveBeenLastCalledWith(
    expect.objectContaining({ top: 0, behavior: "auto" }),
  );
});

it("scrolls to the quoted message and highlights it, without its day separator, for a moment when its quote is pressed", async () => {
  conversation = groupOf(RumorId.make("0".repeat(64)));
  const registry = makeTestAppRegistry();
  openGroup(registry);
  const container = await render(<GroupConversationScreen />, registry);
  const list = byTestId(container, "group-messages")!;
  const scroll = vi.fn();
  list.scroll = scroll;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await press(byTestId(container, "chat-reply-quote"));
  expect(scroll).toHaveBeenCalled();
  const highlighted = byTestId(container, "list-row-highlight")!.parentElement!;
  expect(highlighted.textContent).toContain("Message 0");
  // Message 0 starts the day, so its cell holds the day separator above the highlighted part.
  expect(highlighted.parentElement!.textContent).not.toBe(
    highlighted.textContent,
  );
  await act(async () => vi.advanceTimersByTime(2000));
  expect(byTestId(container, "list-row-highlight")).toBeNull();
  vi.useRealTimers();
});

it("shows one avatar and name per sender run and keeps every bubble", async () => {
  const registry = makeTestAppRegistry();
  openGroup(registry);
  const container = await render(<GroupConversationScreen />, registry);
  const list = container.querySelector('[data-testid="group-messages"]');
  expect(list?.querySelectorAll('[data-testid="chat-bubble"]')).toHaveLength(5);
  expect(
    list?.querySelectorAll('[role="img"][aria-label="Contact 0"]'),
  ).toHaveLength(2);
  expect(
    list?.querySelectorAll('[role="img"][aria-label="Contact 1"]'),
  ).toHaveLength(1);
  expect(list?.textContent?.match(/Contact 0/g)).toHaveLength(2);
});

it("opens a participant's own conversation from their message or the participant list", async () => {
  const registry = makeTestAppRegistry();
  openGroup(registry);
  const container = await render(<GroupConversationScreen />, registry);
  expect(container.textContent).not.toContain("To Contact");
  await press(byTestId(container, "group-sender-name"));
  expect(router.push).toHaveBeenLastCalledWith(
    pathOf(
      { kind: "chat", id: `chat-${ben.pubkey}` },
      registry.get(deviceSaltAtom),
    ),
  );
  await press(byTestId(container, "group-participants"));
  const rows = document.body.querySelectorAll<HTMLElement>(
    '[data-testid="group-participant"]',
  );
  await press(
    Array.from(rows)
      .find((row) => row.textContent?.includes(carla.name))
      ?.querySelector<HTMLElement>('[role="button"]') ?? null,
  );
  expect(router.push).toHaveBeenLastCalledWith(
    pathOf(
      { kind: "chat", id: `chat-${carla.pubkey}` },
      registry.get(deviceSaltAtom),
    ),
  );
});

it("renames the group for everyone from the participant list", async () => {
  const registry = makeTestAppRegistry();
  openGroup(registry);
  const container = await render(<GroupConversationScreen />, registry);
  await press(byTestId(container, "group-participants"));
  expect(document.body.querySelector('[data-testid="group-name"]')).toBeNull();
  expect(document.body.textContent).not.toContain(ben.npub);
  await press(
    document.body.querySelector<HTMLElement>(
      '[data-testid="group-rename-edit"]',
    ),
  );
  const field = document.body.querySelector<HTMLInputElement>(
    '[data-testid="group-name"] input, input[data-testid="group-name"]',
  );
  expect(field?.value).toBe("Ride");
  await typeInto(field, "Bike ride");
  await press(
    document.body.querySelector<HTMLElement>('[data-testid="group-rename"]'),
  );
  expect(rename).toHaveBeenCalledWith(
    "Bike ride",
    "Renamed the group to “Bike ride”",
  );
});
