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

  it("reads the same from known rows as from fresh ones, whatever changes, arrives late or is blocked", () => {
    let seed = 1;
    const below = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const pick = <T>(items: readonly T[]) => items[below(items.length)]!;
    const people = [me, alice, bob, carol];
    const audiences = [
      [alice, me, bob],
      [me, bob, alice],
      [me, alice, carol],
      people,
    ];
    let rows: Parameters<typeof groupConversations>[0] = [];
    let reader = me;
    let blocked = new Set<Pubkey>();
    let nextId = 1;
    const anyRow = () => {
      const target = rows.length
        ? pick(rows).rumorId
        : RumorId.make("0".repeat(64));
      const name = pick(["Trip", "Weekend"]);
      const actions = [
        { kind: "edit", target, text: pick(["fixed", "fixed again"]) },
        { kind: "reaction", target, emoji: pick(["👍", "🔥"]) },
        { kind: "retract", target },
        { kind: "delete", target },
      ];
      const content = pick([
        { text: pick(["hello", "see you"]) },
        { subject: name, text: `Gruppe in „${name}“ umbenannt` },
        { text: "a reply", replyTo: target, root: target },
        ...actions.map((action) => ({
          text: null,
          action: JSON.stringify(action),
        })),
      ]);
      return {
        ...row(nextId++, pick(people), null, pick(audiences)),
        // Few distinct times, so rows arrive late and share a second.
        sentAtSec: 1 + below(30),
        ...content,
      };
    };
    const steps = [
      () => (rows = [...rows, anyRow()]),
      () => (rows = [...rows, anyRow()]),
      () => {
        const changed = pick(rows);
        const { rumorId } = changed;
        rows = rows.map((r) => (r === changed ? { ...anyRow(), rumorId } : r));
      },
      () => {
        const removed = pick(rows);
        rows = rows.filter((r) => r !== removed);
      },
      () => (blocked = new Set(people.filter(() => below(6) === 0))),
      () => (reader = pick(people)),
    ];
    for (let i = 0; i < 60; i += 1) rows = [...rows, anyRow()];
    for (let i = 0; i < 300; i += 1) {
      pick(steps)();
      expect(groupConversations(rows, reader, blocked)).toEqual(
        groupConversations(structuredClone(rows), reader, blocked),
      );
    }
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
