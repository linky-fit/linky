import { createId, directConversationIdFor } from "@linky-fit/linksync";
import { describe, expect, it } from "vitest";
import {
  normalizeLegacyLocalMessage,
  toMessagePatch,
  toMessageWriteRow,
} from "./messageRows";

const contactId = createId<"Contact">();
const conversationId = directConversationIdFor(contactId);

describe("patches", () => {
  it("drops unsafe integer timestamps so Evolu PositiveInt validation never rejects the row", () => {
    const unsafeSec = Number.MAX_SAFE_INTEGER + 2;
    expect(
      toMessageWriteRow(
        createId<"Message">(),
        conversationId,
        {
          contactId,
          direction: "in",
          content: "hi",
          wrapId: "wrap-unsafe",
          rumorId: null,
          pubkey: "",
          createdAtSec: unsafeSec,
        },
        "wrap-unsafe",
      ),
    ).toBeNull();
    const row = toMessageWriteRow(
      createId<"Message">(),
      conversationId,
      {
        contactId,
        direction: "in",
        content: "hi",
        wrapId: "wrap-unsafe-opt",
        rumorId: null,
        pubkey: "",
        createdAtSec: 1_700_000_001,
        editedAtSec: unsafeSec,
        deletedAtSec: unsafeSec,
      },
      "wrap-unsafe-opt",
    );
    expect(row).not.toBeNull();
    expect(row?.editedAtSec).toBeUndefined();
    expect(row?.deletedAtSec).toBeUndefined();
    expect(
      toMessagePatch({
        id: "m",
        editedAtSec: unsafeSec,
      }),
    ).toEqual({ editedAtSec: null });
  });
});

describe("local messages", () => {
  it("normalizes a legacy localStorage record and invents a wrap for one without", () => {
    const legacy = normalizeLegacyLocalMessage({
      contactId,
      direction: "out",
      content: "old",
      createdAtSec: "7",
    });
    expect(legacy?.wrapId.startsWith("legacy:")).toBe(true);
    expect(legacy?.createdAtSec).toBe(7);
    expect(normalizeLegacyLocalMessage({ direction: "out" })).toBeNull();
  });
});
