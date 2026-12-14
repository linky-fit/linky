import { RelayUrl, RumorId } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { publicationKey } from "@linky-fit/linky-core/lib/messagePublications";
import { messagePublicationsAtom } from "@linky-fit/linky-core/react/messages/useMessagePublications";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { expect, it } from "vitest";
import { render } from "../../test/render";
import { MessageDetails } from "./MessageDetails";

it("keeps read status independent of relay history for each recipient", async () => {
  const id = RumorId.make("ab".repeat(32));
  const ben = makeIdentity().pubkey;
  const carla = makeIdentity().pubkey;
  const registry = makeTestAppRegistry();
  registry.set(messagePublicationsAtom, {
    [publicationKey(id, carla)]: {
      accepted: [RelayUrl.make("wss://accepted.test")],
      rejected: [RelayUrl.make("wss://other.test")],
    },
  });
  await render(
    <MessageDetails
      onClose={() => {}}
      data={{
        id,
        sentAt: 123,
        edited: false,
        recipients: [
          { name: "Ben", pubkey: ben, seen: true },
          { name: "Carla", pubkey: carla, seen: false },
        ],
      }}
    />,
    registry,
  );
  const [first, second] = document.body.querySelectorAll(
    '[data-testid="message-recipient"]',
  );
  expect(first.textContent).toContain("Ben");
  expect(first.textContent).toContain("Read");
  expect(first.textContent).toContain(
    "Relay history unavailable on this device",
  );
  expect(first.textContent).not.toContain("wss://");
  expect(second.textContent).toContain("Carla");
  expect(second.textContent).toContain("No receipt");
  expect(second.textContent).toContain("Published towss://accepted.test");
  expect(second.textContent).toContain(
    "Publication unconfirmedwss://other.test",
  );
});
