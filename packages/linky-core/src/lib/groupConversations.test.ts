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
  const rumorId = RumorId.make(time.toString(16).padStart(64, "0"));
  return {
    author,
    members: JSON.stringify(members),
    subject,
    text: "hello",
    image: null,
    action: null,
    replyTo: null,
    root: null,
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

  it("keeps ordinary text visible when a subject changes and recognizes localized rename announcements", () => {
    const [group] = groupConversations(
      [
        row(1, alice, "Friday"),
        row(2, bob, "Friday"),
        row(3, me, null),
        { ...row(4, me, "Weekend"), text: "Gruppe in „Weekend“ umbenannt" },
        row(5, bob, "Sunday"),
      ],
      me,
      new Set(),
    );
    expect(group?.subject).toBe("Sunday");
    expect(group?.messages.map((m) => m.renamedTo)).toEqual([
      null,
      "Weekend",
      null,
      null,
      null,
    ]);
  });

  it("recognizes a rename even if earlier messages were forgotten", () => {
    const [group] = groupConversations(
      [{ ...row(1, bob, "Ride"), text: "Renamed the group to “Ride”" }],
      me,
      new Set(),
    );
    expect(group?.messages[0]?.renamedTo).toBe("Ride");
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

  it("folds actions into the original message across backfill, scoped by author and audience", () => {
    const original = row(1, alice, "Trip");
    const target = original.rumorId;
    const action = (
      time: number,
      author: Pubkey,
      fields: object,
      members?: Pubkey[],
    ) => ({
      ...row(time, author, "Ignored", members),
      text: null,
      action: JSON.stringify({ target, ...fields }),
    });
    const rows = [
      action(2, alice, { kind: "edit", text: "old" }),
      action(3, alice, { kind: "edit", text: "new" }),
      action(4, me, { kind: "reaction", emoji: "👍" }),
      action(5, bob, { kind: "reaction", emoji: "👍" }),
      action(6, bob, { kind: "edit", text: "spoof" }),
      action(7, bob, { kind: "delete" }),
      action(8, alice, { kind: "delete" }, [me, alice, carol]),
      action(9, alice, { kind: "retract", target: row(4, me, null).rumorId }),
      original,
    ];
    const read = () => groupConversations(rows, me, new Set());
    expect(read()).toHaveLength(1);
    expect(read()[0]).toMatchObject({
      subject: "Trip",
      messages: [
        {
          messageId: target,
          sentAt: 1,
          text: "new",
          edited: true,
          reactions: [{ emoji: "👍", count: 2, reactedByMe: true }],
        },
      ],
    });
    rows.push(
      action(10, me, { kind: "retract", target: row(4, me, null).rumorId }),
    );
    expect(read()[0]?.messages[0]?.reactions).toEqual([
      { emoji: "👍", count: 1, reactedByMe: false },
    ]);
    rows.push(action(11, alice, { kind: "delete" }));
    expect(read()[0]?.messages).toMatchObject([
      { deleted: true, text: "", reactions: [] },
    ]);
  });

  it("does not restore a replaced reaction when its replacement is retracted", () => {
    const original = row(1, bob, null);
    const target = original.rumorId;
    const reaction = (time: number, emoji: string) => ({
      ...row(time, me, null),
      text: null,
      action: JSON.stringify({ kind: "reaction", target, emoji }),
    });
    const latest = reaction(3, "🔥");
    const rows = [latest, original, reaction(2, "👍")];
    const read = () => groupConversations(rows, me, new Set())[0]?.messages[0];
    expect(read()).toMatchObject({
      myReactionId: latest.rumorId,
      reactions: [{ emoji: "🔥", count: 1, reactedByMe: true }],
    });
    rows.push({
      ...row(4, me, null),
      text: null,
      action: JSON.stringify({ kind: "retract", target: latest.rumorId }),
    });
    expect(read()).toMatchObject({ myReactionId: null, reactions: [] });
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
