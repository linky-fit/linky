import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { showNewGroupConversationAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { GroupConversations } from "../contacts/GroupConversations";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";
import { GroupConversationScreen, NewGroupScreen } from "./GroupScreens";

const contacts = Array.from({ length: 10 }, (_, i) => {
  const pubkey = makeIdentity().pubkey;
  return { pubkey, npub: encodeNpub(pubkey), name: `Contact ${i}` };
});
const start = vi.fn(() => "group");
const me = makeIdentity().pubkey;
const blocked = makeIdentity().pubkey;
const send = vi.fn();
vi.mock("@linky-fit/linky-core/react/messages/useGroupConversations", () => ({
  useGroupConversations: () => ({
    contacts,
    groups: [
      {
        id: "existing",
        recipients: [blocked, contacts[0]?.pubkey],
        messages: [],
      },
    ],
    me,
    blocked: new Set([blocked]),
    start,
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
