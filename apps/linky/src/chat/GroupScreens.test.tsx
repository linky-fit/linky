import { makeIdentity } from "@linky-fit/linkstr/testing";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";
import { GroupConversationScreen } from "./GroupScreens";

const [me, ben, blocked] = [makeIdentity(), makeIdentity(), makeIdentity()].map(
  ({ pubkey }) => pubkey,
);

vi.mock("@linky-fit/linky-core/react/messages/useGroupConversations", () => ({
  useGroupConversations: () => ({
    contacts: [],
    groups: [{ id: "existing", recipients: [blocked, ben], messages: [] }],
    me,
    blocked: new Set([blocked]),
    chatIdOf: () => "chat",
    savedNpubOf: () => undefined,
    nameOf: () => "Unknown",
  }),
  useGroupComposer: () => ({
    draft: "Ready to send",
    send: vi.fn(),
    files: [],
  }),
  useGroupRename: () => ({ rename: vi.fn() }),
}));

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
});
