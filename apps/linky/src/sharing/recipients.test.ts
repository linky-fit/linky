import { makeIdentity } from "@linky-fit/linkstr/testing";
import { encodeNpub, Pubkey, RumorId } from "@linky-fit/linkstr";
import { createId } from "@linky-fit/linksync";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { expect, it } from "vitest";
import {
  iosGroups,
  iosRecipients,
  recentInteractions,
  shareRecipients,
  suggestionsFor,
} from "./recipients";

const me = Pubkey.make("01".repeat(32));
const peer = Pubkey.make("02".repeat(32));
const contact = {
  id: createId<"Contact">(),
  npub: encodeNpub(peer),
  name: "Ana",
};
const latest = new Map([[contact.id, { createdAtSec: 5_000_000 }]]);
const recipients = shareRecipients([contact], [], latest, me, "salt");

it("only suggests recent conversations when enabled, with identity-specific opaque ids", () => {
  expect(suggestionsFor(recipients, false, 5_000_001)).toEqual([]);
  expect(suggestionsFor(recipients, true, 9_000_000)).toEqual([]);
  const targets = suggestionsFor(recipients, true, 5_000_001);
  expect(targets).toEqual([
    { name: "Ana", id: expect.stringMatching(/^[a-f0-9]{16}$/) },
  ]);
  expect(
    shareRecipients([contact], [], latest, makeIdentity().pubkey, "salt")[0]
      ?.id,
  ).not.toBe(targets[0]?.id);
});
it("never resolves a deleted or blocked peer, the sender or a contact without a key", () => {
  expect(shareRecipients([contact], [peer], latest, me, "salt")).toEqual([]);
  expect(
    shareRecipients(
      [
        { ...contact, archivedAtSec: 1 },
        { ...contact, npub: null },
        { ...contact, npub: encodeNpub(me) },
      ],
      [],
      latest,
      me,
      "salt",
    ),
  ).toEqual([]);
});

it("gives the iOS picker the profile photo and a single display label", () => {
  const picture = "https://example.org/ana.jpg";
  expect(iosRecipients(recipients, { [contact.npub]: picture })).toEqual([
    { id: recipients[0]?.id, pubkey: peer, name: "Ana", picture },
  ]);
});

it("uses the same generated avatar as contacts in a format iOS can draw", () => {
  const [person] = iosRecipients(recipients, {});
  const url = new URL(person?.picture ?? "");
  expect(url.pathname).toBe("/9.x/lorelei/png");
  expect(url.searchParams.get("seed")).toBe(contact.npub);
  const shuffled = "https://api.dicebear.com/9.x/lorelei/svg?seed=other";
  expect(
    iosRecipients(recipients, { [contact.npub]: shuffled })[0]?.picture,
  ).toBe("https://api.dicebear.com/9.x/lorelei/png?seed=other");
});

it("keeps the short npub for nameless contacts and disambiguates matching names", () => {
  const unnamed = shareRecipients(
    [{ ...contact, name: "" }],
    [],
    latest,
    me,
    "salt",
  );
  expect(iosRecipients(unnamed, {})[0]?.name).toMatch(/^npub1/);
  const other = {
    ...contact,
    id: createId<"Contact">(),
    npub: encodeNpub(makeIdentity().pubkey),
  };
  const namesakes = shareRecipients([contact, other], [], latest, me, "salt");
  const names = iosRecipients(namesakes, {}).map(({ name }) => name);
  expect(names).toHaveLength(2);
  expect(names[0]).toMatch(/^Ana \(npub1/);
  expect(names[0]).not.toBe(names[1]);
});

it("offers only recent real messages to iOS, preserving their date and direction without content", () => {
  const now = 5_000_001;
  const interactions = (message: Partial<LocalNostrMessage>) =>
    recentInteractions(
      recipients,
      new Map([
        [
          contact.id,
          {
            createdAtSec: now - 1,
            direction: "out" as const,
            content: "private",
            ...message,
          },
        ],
      ]),
      now,
    );
  expect(interactions({})).toEqual([
    { id: recipients[0]?.id, at: now - 1, incoming: false },
  ]);
  expect(interactions({ direction: "in" })).toEqual([
    { id: recipients[0]?.id, at: now - 1, incoming: true },
  ]);
  expect(interactions({ localOnly: true })).toEqual([]);
  expect(interactions({ deletedAtSec: now })).toEqual([]);
  expect(interactions({ status: "pending" })).toEqual([]);
  expect(interactions({ createdAtSec: now - 30 * 86400 })).toEqual([]);
  expect(interactions({ createdAtSec: now + 1 })).toEqual([]);
  expect(recentInteractions(recipients, new Map(), now)).toEqual([]);
});

it("offers the eight most recent eligible conversations in order", () => {
  const contacts = Array.from({ length: 10 }, (_, index) => ({
    id: createId<"Contact">(),
    npub: encodeNpub(makeIdentity().pubkey),
    name: String(index),
  }));
  const messages = new Map(
    contacts.map(({ id }, index) => [
      id,
      {
        createdAtSec: index + 1,
        direction: "out" as const,
        localOnly: index === 8,
      },
    ]),
  );
  const people = shareRecipients(contacts, [], messages, me, "salt");
  expect(recentInteractions(people, messages, 10).map(({ at }) => at)).toEqual([
    10, 8, 7, 6, 5, 4, 3, 2,
  ]);
});

it("ranks established groups alongside contacts and excludes a whole group when a member is blocked", () => {
  const other = makeIdentity().pubkey;
  const group = {
    id: JSON.stringify([me, peer, other].sort()),
    recipients: [peer, other],
    subject: "Garden",
    messages: [
      {
        from: peer,
        sentAt: 5_000_001,
        deleted: false,
        text: "private",
        image: null,
        messageId: RumorId.make("ab".repeat(32)),
        edited: false,
        reactions: [],
        reactionEvents: [],
        myReactionId: null,
        replyTo: null,
        root: null,
        lastActionAt: 0,
        renamedTo: null,
      },
    ],
  };
  const names = (key: Pubkey) => (key === peer ? "Ana" : "Sam");
  const groups = iosGroups(
    [group, { ...group, messages: [] }],
    me,
    [],
    names,
    "salt",
  );
  expect(groups).toHaveLength(1);
  expect(groups[0].recipient).toMatchObject({
    name: "Garden",
    participants: "Ana, Sam",
    members: group.recipients,
  });
  expect(iosGroups([group], me, [other], names, "salt")).toEqual([]);
  const recent = recentInteractions(
    recipients,
    new Map([[contact.id, { createdAtSec: 5_000_000, direction: "out" }]]),
    5_000_003,
    groups,
  );
  expect(recent).toEqual([
    { id: groups[0].recipient.id, at: 5_000_001, incoming: true },
    { id: recipients[0].id, at: 5_000_000, incoming: false },
  ]);
});
