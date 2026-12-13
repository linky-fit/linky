import { encodeNpub, RumorId } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { buildLoreleiAvatarUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { groupConversations } from "@linky-fit/linky-core/lib/groupConversations";
import { profileCacheAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { showNewGroupConversationAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { GroupConversations } from "../contacts/GroupConversations";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";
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
const [ben, carla] = contacts;
if (!ben || !carla) throw new Error("Missing test participants");
const members = [me, ben.pubkey, carla.pubkey];
const conversation = groupConversations(
  [ben, ben, ben, carla, ben].map(({ pubkey }, i) => ({
    members: JSON.stringify(members),
    author: pubkey,
    subject: "Ride",
    sentAtSec: 100 + i,
    text: "Message " + i,
    rumorId: RumorId.make(String(i).repeat(64)),
    action: null,
    replyTo: null,
    root: null,
  })),
  me,
  new Set(),
)[0]!;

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
    savedNpubOf: (pubkey: string) =>
      contacts.find((c) => c.pubkey === pubkey)?.npub,
    nameOf: (pubkey: string) =>
      contacts.find((c) => c.pubkey === pubkey)?.name ?? "Unknown",
  }),
  useGroupComposer: () => ({ draft: "Ready to send", send }),
}));

it("shows the empty group section only when the create button is visible", async () => {
  const registry = makeTestAppRegistry();
  const container = await render(<GroupConversations />, registry);
  expect(container.textContent).toBe("");
  await act(async () => registry.set(showNewGroupConversationAtom, true));
  expect(container.querySelector('[data-testid="new-group"]')).not.toBeNull();
  await act(async () => registry.set(showNewGroupConversationAtom, false));
  expect(container.textContent).toBe("");
});

it("requires two contacts and caps the picker at nine", async () => {
  const registry = makeTestAppRegistry();
  const container = await render(<NewGroupScreen />, registry);
  const press = async (id: string) =>
    act(async () => {
      container.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click();
    });
  const pick = (index: number) =>
    press(`group-contact-${contacts[index]?.npub}`);
  await pick(0);
  await press("group-start");
  expect(start).not.toHaveBeenCalled();
  for (let i = 1; i < 10; i++) await pick(i);
  await press("group-start");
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
  testRoute.params = {};
});

it("shows the same participant pictures in the group list and header", async () => {
  const registry = makeTestAppRegistry();
  const picture = "https://example.com/ben.jpg";
  registry.set(profileCacheAtom, {
    ...registry.get(profileCacheAtom),
    pictureByNpub: { [ben.npub]: picture },
  });
  testRoute.params = {
    id: paramId(
      "groupConversation",
      "id",
      conversation.id,
      registry.get(deviceSaltAtom),
    ),
  };
  const container = await render(
    <>
      <GroupConversations />
      <GroupConversationScreen />
    </>,
    registry,
  );
  testRoute.params = {};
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

it("shows one avatar and name per sender run and keeps every bubble", async () => {
  const registry = makeTestAppRegistry();
  testRoute.params = {
    id: paramId(
      "groupConversation",
      "id",
      conversation.id,
      registry.get(deviceSaltAtom),
    ),
  };
  const container = await render(<GroupConversationScreen />, registry);
  testRoute.params = {};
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
