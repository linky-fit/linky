import { describe, expect, it } from "vitest";
import { buildMessageUpdate, type StoredMessageFields } from "./messageUpdates";

const message: StoredMessageFields = {
  clientId: null,
  content: "original",
  createdAtSec: 100,
  deletedAtSec: null,
  editedAtSec: 123,
  editedFromId: null,
  isEdited: null,
  localOnly: null,
  originalContent: null,
  pubkey: "pubkey",
  replyToContent: null,
  replyToId: "reply",
  rootMessageId: null,
  rumorId: null,
  status: "pending",
  wrapId: "pending:message",
};

describe("message updates", () => {
  it("keeps a deleted message's text out, whatever update was queued before", () => {
    expect(
      buildMessageUpdate(
        "message",
        {
          content: "edited",
          originalContent: "original",
          replyToContent: "quoted",
          status: "sent",
        },
        { ...message, content: "[deleted]", deletedAtSec: 200 },
      ),
    ).toEqual({ id: "message", status: "sent" });
  });

  it("writes an acknowledgment once, and keeps the first sent wrap", () => {
    expect(
      buildMessageUpdate(
        "message",
        { wrapId: "sent-wrap", status: "sent" },
        message,
      ),
    ).toEqual({ id: "message", wrapId: "sent-wrap", status: "sent" });
    expect(
      buildMessageUpdate(
        "message",
        { wrapId: "different-sent-wrap", status: "sent" },
        { ...message, wrapId: "sent-wrap", status: "sent" },
      ),
    ).toBeNull();
  });
  it("ignores empty optional values and false-only writes while retaining content whitespace", () => {
    expect(
      buildMessageUpdate(
        "message",
        {
          replyToId: null,
          content: " ",
          localOnly: false,
          isEdited: false,
          editedAtSec: null,
        },
        message,
      ),
    ).toBeNull();
    expect(
      buildMessageUpdate(
        "message",
        {
          content: "  edited  ",
          localOnly: true,
          isEdited: true,
          editedAtSec: 234,
        },
        message,
      ),
    ).toEqual({
      id: "message",
      content: "  edited  ",
      localOnly: "1",
      isEdited: "1",
      editedAtSec: 234,
    });
  });
});
