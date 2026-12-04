import {
  derivePubkey,
  encodeNpub,
  NostrSecretKey,
  type Pubkey,
} from "@linky-fit/linkstr";
import {
  createIdFromString,
  directConversationIdFor,
  type ContactId,
  type MessageRecord,
} from "@linky-fit/linksync";
import { describe, expect, it } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import { beaconContactsFrom, beaconKeyTableFor } from "./beaconContacts";
import { deriveBeaconKeyHex } from "./beaconKeys";

const secretOf = (fill: number) =>
  NostrSecretKey.make(new Uint8Array(32).fill(fill));
const [me, alice, bob, mallory] = [1, 2, 3, 4].map((fill) =>
  derivePubkey(secretOf(fill)),
);
const idOf = (name: string): ContactId => createIdFromString<"Contact">(name);

const row = (
  name: string,
  pubkey: Pubkey | null,
  extra: { readonly archivedAtSec?: number; readonly named?: boolean } = {},
) => ({
  id: idOf(name),
  npub: pubkey ? encodeNpub(pubkey) : "not an npub",
  name: extra.named === false ? null : name,
  archivedAtSec: extra.archivedAtSec ?? null,
});

describe("beaconContactsFrom", () => {
  it("keeps saved contacts with an npub, never the user, a blocked or a deleted one", () => {
    expect(
      beaconContactsFrom(
        [
          row("alice", alice),
          row("me", me),
          row("mallory", mallory),
          row("deleted", bob, { archivedAtSec: 1 }),
          row("invalid", null),
          row("bob", bob, { named: false }),
        ],
        [mallory],
        me,
      ),
    ).toEqual([
      { id: idOf("alice"), pubkey: alice, name: "alice" },
      {
        id: idOf("bob"),
        pubkey: bob,
        name: expect.stringMatching(/^npub1/),
      },
    ]);
  });
});

describe("beaconKeyTableFor", () => {
  it("gives the most recently messaged contact priority 0", () => {
    const contacts = beaconContactsFrom(
      [row("alice", alice), row("bob", bob)],
      [],
      me,
    );
    const message = (contact: string, createdAtSec: number) =>
      ({
        conversationId: directConversationIdFor(idOf(contact)),
        createdAtSec,
      }) satisfies Pick<MessageRecord, "conversationId" | "createdAtSec">;

    const table = beaconKeyTableFor(
      memoryKv().kv,
      secretOf(1),
      contacts,
      [],
      [message("alice", 10), message("bob", 20), message("alice", 5)],
    );

    expect(table).toEqual([
      {
        pubkey: bob,
        beaconKeyHex: deriveBeaconKeyHex(secretOf(1), bob),
        priority: 0,
        name: "bob",
      },
      {
        pubkey: alice,
        beaconKeyHex: deriveBeaconKeyHex(secretOf(1), alice),
        priority: 1,
        name: "alice",
      },
    ]);
  });
});
