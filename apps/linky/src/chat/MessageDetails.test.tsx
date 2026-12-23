import { RelayUrl, RumorId } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { publicationKey } from "@linky-fit/linky-core/lib/messagePublications";
import { messagePublicationsAtom } from "@linky-fit/linky-core/react/messages/useMessagePublications";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { nip19 } from "nostr-tools";
import { expect, it } from "vitest";
import { render } from "../../test/render";
import { signedInSession } from "../../test/webAppRegistry";
import { MessageDetails } from "./MessageDetails";

it("shows each person's latest reaction while an older one's retraction is missing", async () => {
  const { pubkey: me, secretKey } = makeIdentity();
  const ben = makeIdentity().pubkey;
  const registry = makeTestAppRegistry();
  registry.set(
    sessionAtom,
    signedInSession({ nsec: nip19.nsecEncode(secretKey) }),
  );
  const reaction = (
    id: string | null,
    emoji: string,
    reactorPubkey: string,
    createdAtSec: number,
  ) => ({
    id: id === null ? null : RumorId.make(id.repeat(32)),
    emoji,
    reactorPubkey,
    createdAtSec,
  });
  await render(
    <MessageDetails
      onClose={() => {}}
      data={{
        id: RumorId.make("ab".repeat(32)),
        sentAt: 123,
        edited: false,
        reactions: [
          reaction("01", "👍", ben, 1),
          reaction("02", "❤️", ben, 2),
          reaction("03", "😂", me, 1),
          reaction(null, "🔥", me, 2),
        ],
        recipients: [{ name: "Ben", pubkey: ben, seen: true }],
      }}
    />,
    registry,
  );
  const details = document.body.textContent;
  expect(details).toContain("❤️ Reaction · Ben → You");
  expect(details).toContain("🔥 Reaction · You → Ben");
  expect(details).not.toMatch(/👍|😂/);
});

it("distinguishes missing relay history from an unconfirmed publication", async () => {
  const id = RumorId.make("ab".repeat(32));
  const ben = makeIdentity().pubkey;
  const carla = makeIdentity().pubkey;
  const registry = makeTestAppRegistry();
  registry.set(messagePublicationsAtom, {
    [publicationKey(id, carla)]: {
      accepted: [RelayUrl.make("wss://accepted.test")],
      rejected: [RelayUrl.make("wss://other.test")],
      acceptedInMs: [0],
    },
  });
  await render(
    <MessageDetails
      onClose={() => {}}
      data={{
        id,
        sentAt: 123,
        edited: false,
        group: true,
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
  expect(first.textContent).toContain(
    "Relay history unavailable on this device",
  );
  expect(first.textContent).not.toContain("wss://");
  expect(second.textContent).toContain("wss://accepted.test0 ms");
  expect(second.textContent).toContain(
    "Publication unconfirmedwss://other.test",
  );
});
