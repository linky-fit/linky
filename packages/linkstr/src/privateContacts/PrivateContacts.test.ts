import { Effect } from "effect";
import {
  finalizeEvent,
  nip04,
  nip44,
  verifyEvent,
  type NostrEvent,
} from "nostr-tools";
import { linkstrServices } from "../composition";
import { RelayUrl } from "../domain/primitives";
import {
  makeIdentity,
  stubPlainTransport,
  type SignedPlainEvent,
} from "../testing";
import { RelayUnreachable } from "../services/NostrTransport";
import { PrivateContacts } from "./PrivateContacts";

const setup = () => {
  const owner = makeIdentity();
  const published: SignedPlainEvent[] = [];
  const relay = RelayUrl.make("wss://relay.test");
  const remote: NostrEvent[] = [];
  let offline = false;
  const services = linkstrServices({
    secretKey: owner.secretKey,
    transport: stubPlainTransport(published, undefined, {
      fetch: (source) =>
        offline && source !== relay
          ? Effect.fail(
              new RelayUnreachable({ relay: source, detail: "offline" }),
            )
          : Effect.succeed([...published, ...remote]),
    }),
    readRelays: [relay, RelayUrl.make("wss://other.test")],
    writeRelays: [relay],
  });
  const key = nip44.v2.utils.getConversationKey(owner.secretKey, owner.pubkey);
  const sign = (
    tags: string[][],
    content: string,
    kind = 30000,
    created_at = 1,
  ) => finalizeEvent({ kind, created_at, tags, content }, owner.secretKey);
  const run = <A, E>(
    f: (contacts: typeof PrivateContacts.Service) => Effect.Effect<A, E>,
  ) =>
    Effect.runPromise(
      Effect.flatMap(PrivateContacts, f).pipe(Effect.provide(services)),
    );
  return {
    published,
    key,
    owner,
    remote,
    sign,
    run,
    disconnect: () => {
      offline = true;
    },
  };
};

it("keeps every key inside self-encrypted follow sets and clears obsolete sets on withdrawal", async () => {
  const { published, key, run } = setup();
  const peers = Array.from({ length: 550 }, () => makeIdentity().pubkey);
  await run((c) => c.publish(peers));
  expect(published).toHaveLength(2);
  await run((c) => c.withdraw());
  expect(published).toHaveLength(4);
  for (const [index, event] of published.entries()) {
    expect(verifyEvent(event)).toBe(true);
    expect(event.kind).toBe(30000);
    expect(event.tags).toEqual([
      [
        "d",
        index % 2 === 0
          ? expect.stringMatching(/^[a-f0-9]{32}$/)
          : expect.stringMatching(/^[a-f0-9]{32}-1$/),
      ],
      ["title", index % 2 === 0 ? "Contacts" : "Contacts 2"],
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

it("reads the newest public follows and private sets with arbitrary names without taking them over", async () => {
  const { owner, sign, remote, run, published, key } = setup();
  const a = makeIdentity().pubkey;
  const b = makeIdentity().pubkey;
  const c = makeIdentity().pubkey;
  const ignored = makeIdentity().pubkey;
  remote.push(
    sign([["p", ignored]], "", 3),
    sign(
      [
        ["p", c],
        ["p", owner.pubkey],
      ],
      "",
      3,
      2,
    ),
    sign(
      [
        ["d", "mute"],
        ["p", ignored],
      ],
      "",
    ),
    sign(
      [
        ["d", "contacts"],
        ["p", ignored],
      ],
      "",
    ),
    sign(
      [
        ["d", "contacts"],
        ["title", "Hiking"],
      ],
      nip44.v2.encrypt(JSON.stringify([["p", a, "", "Robin"]]), key),
      30000,
      2,
    ),
    sign(
      [["d", "Chat-Friends"]],
      nip04.encrypt(owner.secretKey, owner.pubkey, JSON.stringify([["p", b]])),
    ),
  );
  const people = await run((c) => c.fetch());
  expect(people).toEqual(
    expect.arrayContaining([
      { pubkey: a, petname: "Robin", list: "Hiking" },
      { pubkey: b, list: "Chat-Friends" },
      { pubkey: c, list: null },
    ]),
  );
  expect(people).toHaveLength(3);
  await run((c) => c.withdraw());
  expect(published).toHaveLength(0);
});

it("keeps outside edits while removing a Linky contact and refuses to replace unreadable sets", async () => {
  const { published, remote, sign, key, run, disconnect } = setup();
  const alice = makeIdentity().pubkey;
  const bob = makeIdentity().pubkey;
  await run((c) => c.publish([alice]));
  const original = published[0]!;
  const publicTags = [...original.tags, ["image", "https://example.org/hike"]];
  const extra = [
    ["p", bob, "", "B"],
    ["description", "Private"],
  ];
  remote.push(
    sign(
      publicTags,
      nip44.v2.encrypt(JSON.stringify([["p", alice], ...extra]), key),
      30000,
      original.created_at + 1,
    ),
  );
  await run((c) => c.publish([], (p) => p === alice));
  expect(published[1]?.tags).toEqual(publicTags);
  expect(nip44.v2.decrypt(published[1]!.content, key)).toBe(
    JSON.stringify(extra),
  );
  remote.push(
    sign(publicTags, "unreadable", 30000, published[1]!.created_at + 1),
  );
  expect(await run((c) => Effect.flip(c.publish([alice])))).toMatchObject({
    _tag: "ContactSetConflict",
  });
  remote.push(
    sign(
      [...publicTags, ["p", alice]],
      "unreadable",
      30000,
      published[1]!.created_at + 2,
    ),
  );
  await run((c) => c.withdraw());
  expect(published[2]?.tags).toEqual(original.tags);
  expect(nip44.v2.decrypt(published[2]!.content, key)).toBe("[]");
  disconnect();
  expect(await run((c) => Effect.flip(c.publish([alice])))).toMatchObject({
    _tag: "SomeRelaysUnanswered",
  });
  expect(published).toHaveLength(3);
});
