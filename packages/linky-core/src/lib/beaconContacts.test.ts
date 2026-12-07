import {
  derivePubkey,
  encodeNpub,
  NostrSecretKey,
  type Pubkey,
} from "@linky-fit/linkstr";
import { createIdFromString, type ContactId } from "@linky-fit/linksync";
import { describe, expect, it } from "vitest";
import { beaconContactsFrom } from "./beaconContacts";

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
