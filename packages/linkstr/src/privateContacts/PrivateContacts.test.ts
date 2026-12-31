import { Effect } from "effect";
import { nip44, verifyEvent } from "nostr-tools";
import { linkstrServices } from "../composition";
import { RelayUrl } from "../domain/primitives";
import {
  makeIdentity,
  stubPlainTransport,
  type SignedPlainEvent,
} from "../testing";
import { PrivateContacts } from "./PrivateContacts";

it("keeps every key inside self-encrypted follow sets and clears obsolete sets on withdrawal", async () => {
  const owner = makeIdentity();
  const published: SignedPlainEvent[] = [];
  const relay = RelayUrl.make("wss://relay.test");
  const peers = Array.from({ length: 550 }, () => makeIdentity().pubkey);
  const services = linkstrServices({
    secretKey: owner.secretKey,
    transport: stubPlainTransport(published, undefined, {
      fetch: () => Effect.succeed([...published]),
    }),
    readRelays: [relay],
    writeRelays: [relay],
  });
  const publish = (keys: typeof peers) =>
    Effect.runPromise(
      Effect.flatMap(PrivateContacts, (contacts) =>
        contacts.publish(keys),
      ).pipe(Effect.provide(services)),
    );
  const key = nip44.v2.utils.getConversationKey(owner.secretKey, owner.pubkey);
  await publish(peers);
  expect(published).toHaveLength(2);
  await publish([]);
  expect(published).toHaveLength(4);
  for (const [index, event] of published.entries()) {
    expect(verifyEvent(event)).toBe(true);
    expect(event.kind).toBe(30000);
    expect(event.tags).toEqual([
      ["d", index % 2 === 0 ? "linky.contacts" : "linky.contacts:1"],
    ]);
    expect(JSON.stringify(event).length).toBeLessThan(60_000);
    const members = peers.slice(index * 500, (index + 1) * 500);
    expect(nip44.v2.decrypt(event.content, key)).toEqual(
      JSON.stringify(members.map((p) => ["p", p])),
    );
    if (index >= 2)
      expect(event.created_at).toBeGreaterThan(
        published[index - 2]?.created_at ?? 0,
      );
  }
});
