import { makeIdentity } from "@linky-fit/linkstr/testing";
import { encodeNpub, Pubkey } from "@linky-fit/linkstr";
import { createId } from "@linky-fit/linksync";
import { expect, it } from "vitest";
import { shareRecipients, suggestionsFor } from "./recipients";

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
