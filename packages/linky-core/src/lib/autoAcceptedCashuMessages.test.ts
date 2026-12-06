import { beforeEach, describe, expect, it } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import {
  isCashuAutoAcceptResolved,
  markCashuAutoAcceptResolved,
  readResolvedCashuAutoAcceptKeys,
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

  it("persists a resolved message and reports it across reads", () => {
    expect(isCashuAutoAcceptResolved(kv, message("msg-1"))).toBe(false);
    markCashuAutoAcceptResolved(kv, message("msg-1"));
    expect(isCashuAutoAcceptResolved(kv, message("msg-1"))).toBe(true);
    expect(isCashuAutoAcceptResolved(kv, message("msg-2"))).toBe(false);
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

  it("ignores blank ids and is idempotent", () => {
    markCashuAutoAcceptResolved(kv, message("   "));
    expect(isCashuAutoAcceptResolved(kv, message(""))).toBe(false);
    markCashuAutoAcceptResolved(kv, message("msg-1"));
    markCashuAutoAcceptResolved(kv, message("msg-1"));
    expect(isCashuAutoAcceptResolved(kv, message("msg-1"))).toBe(true);
  });

  it("reads the resolved keys as a set in one pass", () => {
    markCashuAutoAcceptResolved(kv, message("row-1", "rumor-1"));
    markCashuAutoAcceptResolved(kv, message("row-2"));
    const keys = readResolvedCashuAutoAcceptKeys(kv);
    expect(keys.has("rumor-1")).toBe(true);
    expect(keys.has("row-2")).toBe(true);
    expect(keys.has("unknown")).toBe(false);
  });

  it("keeps the newest entries when the bound is exceeded", () => {
    for (let i = 0; i < 1005; i += 1)
      markCashuAutoAcceptResolved(kv, message(`msg-${i}`));
    expect(isCashuAutoAcceptResolved(kv, message("msg-0"))).toBe(false);
    expect(isCashuAutoAcceptResolved(kv, message("msg-1004"))).toBe(true);
  });
});
