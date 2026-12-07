import { beforeEach, describe, expect, it } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import {
  isCashuAutoAcceptResolved,
  markCashuAutoAcceptResolved,
} from "./autoAcceptedCashuMessages";

const message = (id: string, rumorId: string | null = null) => ({
  id,
  rumorId,
});

describe("autoAcceptedCashuMessages", () => {
  let kv = memoryKv().kv;
  beforeEach(() => {
    kv = memoryKv().kv;
  });

  it("knows a message by its rumor id whatever row holds it", () => {
    markCashuAutoAcceptResolved(kv, message("row-on-this-device", "rumor-1"));
    expect(
      isCashuAutoAcceptResolved(kv, message("row-synced-later", "rumor-1")),
    ).toBe(true);
  });

  it("still knows a message recorded by its row id", () => {
    kv.setItem(
      "linky.cashu.auto_accepted_message_ids.v1",
      JSON.stringify(["row-1"]),
    );
    expect(isCashuAutoAcceptResolved(kv, message("row-1", "rumor-1"))).toBe(
      true,
    );
  });
});
