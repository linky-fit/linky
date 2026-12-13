import { Pubkey, RumorId } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { describe, expect, it } from "vitest";
import { groupConversations, isGroupPayment } from "./groupConversations";

const me = Pubkey.make(makeIdentity().pubkey);
const alice = Pubkey.make(makeIdentity().pubkey);
const bob = Pubkey.make(makeIdentity().pubkey);
const carol = Pubkey.make(makeIdentity().pubkey);

const row = (
  time: number,
  author: Pubkey,
  subject: string | null,
  members = [alice, me, bob],
) => {
  const rumorId = RumorId.make(String(time).repeat(64));
  return {
    author,
    members: JSON.stringify(members),
    subject,
    text: "hello",
    sentAtSec: time,
    rumorId,
  };
};

describe("group conversations", () => {
  it("uses the participant set across authors and tag order, and the newest supplied subject across backfill", () => {
    const groups = groupConversations(
      [
        row(2, bob, "Weekend"),
        row(1, alice, "Friday"),
        row(4, me, null, [bob, alice, me]),
        row(3, me, "Weekend", [me, carol, alice]),
      ],
      me,
      new Set(),
    );
    expect(
      groups.map((g) => [g.subject, g.messages.map((m) => m.from)]),
    ).toEqual([
      ["Weekend", [me, bob, alice]],
      ["Weekend", [me]],
    ]);
    expect(groups[0]?.recipients).toEqual([alice, bob].sort());
  });

  it("keeps other identities, partial rows and blocked authors out without changing the audience", () => {
    const groups = groupConversations(
      [
        row(1, bob, "Trip"),
        row(2, alice, "Ignored"),
        row(3, bob, null, [alice, bob, carol]),
        { ...row(4, me, null), members: null },
        row(5, me, null, [me, bob, bob]),
      ],
      me,
      new Set([alice]),
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.messages).toHaveLength(1);
    expect(groups[0]?.subject).toBe("Trip");
    expect(groups[0]?.recipients).toContain(alice);
  });

  it("does not share a bearer token in a note or an encoded payment payload", () => {
    expect(isGroupPayment("Meet up for coffee?")).toBe(false);
    expect(isGroupPayment("Coffee cashuB" + "x".repeat(80))).toBe(true);
    expect(
      isGroupPayment(
        '{"mint":"https://mint.example","unit":"sat","proofs":[{}]}',
      ),
    ).toBe(true);
  });
});
