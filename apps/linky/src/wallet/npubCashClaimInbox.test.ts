// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addToClaimInbox,
  readClaimInbox,
  removeFromClaimInbox,
} from "@linky-fit/linky-core/utils/npubCashClaimInbox";
import { localStorageKv } from "../platform/browserStorage.web";

const inboxKey = "linky.local.npubCashClaimInbox.v1.owner";

/**
 * Runs `otherTab` the moment this tab first writes to storage, after any read
 * this tab made: the interleaving that lets a read-modify-write lose a write.
 */
const interleaveAtFirstWrite = (otherTab: () => void): void => {
  const setItem = Storage.prototype.setItem;
  const removeItem = Storage.prototype.removeItem;
  let pending: (() => void) | null = otherTab;
  const runOtherTabOnce = (): void => {
    const run = pending;
    pending = null;
    vi.restoreAllMocks();
    run?.();
  };
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key: string,
    value: string,
  ) {
    runOtherTabOnce();
    setItem.call(this, key, value);
  });
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (
    this: Storage,
    key: string,
  ) {
    runOtherTabOnce();
    removeItem.call(this, key);
  });
};

describe("npubCashClaimInbox", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("keeps the tokens two tabs add at once", () => {
    interleaveAtFirstWrite(() =>
      addToClaimInbox(localStorageKv, inboxKey, ["cashuBtabB"]),
    );

    expect(addToClaimInbox(localStorageKv, inboxKey, ["cashuBtabA"])).toEqual(
      [],
    );

    expect([...readClaimInbox(localStorageKv, inboxKey)].sort()).toEqual([
      "cashuBtabA",
      "cashuBtabB",
    ]);
  });

  it("keeps a token one tab adds while another removes the one it received", () => {
    addToClaimInbox(localStorageKv, inboxKey, ["cashuBreceived"]);
    interleaveAtFirstWrite(() =>
      addToClaimInbox(localStorageKv, inboxKey, ["cashuBclaimed"]),
    );

    removeFromClaimInbox(localStorageKv, inboxKey, "cashuBreceived");

    expect(readClaimInbox(localStorageKv, inboxKey)).toEqual(["cashuBclaimed"]);
  });

  it("returns the tokens storage refused", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota exceeded", "QuotaExceededError");
    });

    expect(
      addToClaimInbox(localStorageKv, inboxKey, ["cashuBrefused"]),
    ).toEqual(["cashuBrefused"]);
    expect(readClaimInbox(localStorageKv, inboxKey)).toEqual([]);
  });

  it("keeps every token out of the storage keys", () => {
    addToClaimInbox(localStorageKv, inboxKey, ["cashuBspendable"]);

    const keys = Object.keys(localStorage);
    expect(keys).toHaveLength(1);
    expect(keys.join()).not.toContain("cashuBspendable");
    expect(readClaimInbox(localStorageKv, inboxKey)).toEqual([
      "cashuBspendable",
    ]);
  });

  it("reads only its own inbox's tokens", () => {
    addToClaimInbox(localStorageKv, inboxKey, ["cashuBmine"]);
    addToClaimInbox(localStorageKv, `${inboxKey}x`, ["cashuBother"]);
    localStorage.setItem(inboxKey, "[]");

    expect(readClaimInbox(localStorageKv, inboxKey)).toEqual(["cashuBmine"]);
  });
});
