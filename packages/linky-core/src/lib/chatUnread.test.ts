import { describe, expect, it } from "vitest";
import {
  collectUnreadNewestIncomingByContactId,
  contactsToRestore,
} from "./chatUnread";

const message = (direction: "in" | "out", createdAtSec: number) => ({
  direction,
  createdAtSec,
});

describe("collectUnreadNewestIncomingByContactId", () => {
  it("counts messages up to the oldest visible shard as read", () => {
    const unread = collectUnreadNewestIncomingByContactId(
      [
        { ...message("in", 50), contactId: "forgotten" },
        { ...message("in", 50), contactId: "revived" },
        { ...message("in", 150), contactId: "revived" },
        { ...message("in", 150), contactId: "brandNew" },
      ],
      new Map(),
      100,
    );

    expect(unread).toEqual(
      new Map([
        ["revived", 150],
        ["brandNew", 150],
      ]),
    );
  });
});

describe("contactsToRestore", () => {
  const deleted = (id: string, archivedAtSec: number | null) => ({
    id,
    archivedAtSec,
  });

  it("restores a deleted contact only for unread messages newer than the deletion", () => {
    const unread = collectUnreadNewestIncomingByContactId(
      [
        { ...message("in", 80), contactId: "quiet" },
        { ...message("in", 80), contactId: "writes" },
        { ...message("in", 200), contactId: "writes" },
        { ...message("in", 200), contactId: "active" },
      ],
      new Map(),
      100,
    );

    expect(
      contactsToRestore(
        [deleted("quiet", 90), deleted("writes", 150), deleted("active", null)],
        unread,
      ).map((contact) => contact.id),
    ).toEqual(["writes"]);
  });

  it("keeps a contact deleted when its chat has no visible cursor and only older messages", () => {
    const unread = collectUnreadNewestIncomingByContactId(
      [{ ...message("in", 120), contactId: "old" }],
      new Map(),
      null,
    );

    expect(unread.get("old")).toBe(120);
    expect(contactsToRestore([deleted("old", 130)], unread)).toEqual([]);
  });
});
