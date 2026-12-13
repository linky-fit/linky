import {
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import {
  NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
  NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import { afterEach, describe, expect, it, vi } from "vitest";

const forgetSystemLinks = vi.hoisted(() => vi.fn());
vi.mock("../links/systemLinks", () => ({ forgetSystemLinks }));

import { FORGET_CACHED_LINK_STORAGE_KEY } from "../links/forgetInboundLinks";
import { inboundLinks } from "../links/pendingLinks";
import { adoptSyncedIdentity } from "./adoptSyncedIdentity";

afterEach(() => {
  inboundLinks.reset();
  forgetSystemLinks.mockClear();
});

const NEW_KEY = NostrSecretKey.make(createSecretKey(3));
const NEW_NSEC = encodeNsec(NEW_KEY);
const NEW_NPUB = encodeNpub(derivePubkey(NEW_KEY));
const identity = {
  nsec: NEW_NSEC,
  npub: null,
  source: "custom",
  switchedAtSec: 1_700_000_000,
} as const;
const keptMarkers: Readonly<Record<string, string>> = {
  [NOSTR_IDENTITY_SOURCE_STORAGE_KEY]: "custom",
  [NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY]: "1700000000",
};
const keptNsec: SecretRead = { _tag: "Found", value: NEW_NSEC };
const oldNsec: SecretRead = { _tag: "Found", value: "nsec1old" };

const adopt = async (
  persist: () => Promise<void>,
  stored: SecretRead,
  markers = keptMarkers,
) => {
  const reload = vi.fn();
  const recorded = new Map<string, string>();
  inboundLinks.offer({
    link: { _tag: "Text", text: "cashu:cashuBwaiting" },
    source: "url",
  });
  const restarts = await adoptSyncedIdentity(
    {
      secrets: {
        persistActiveNsec: persist,
        read: () => Promise.resolve(stored),
      },
      kv: {
        getItem: (k) => markers[k] ?? null,
        setItem: () => undefined,
        removeItem: (k) => void recorded.delete(k),
        trySetItem: (k, v) => {
          recorded.set(k, v);
          return true;
        },
      },
      lifecycle: { reload },
    },
    identity,
  );
  return { reload, restarts, recorded };
};

describe("adoptSyncedIdentity", () => {
  it("restarts once nsec and markers read back and forgets old links", async () => {
    const { reload, restarts, recorded } = await adopt(
      () => Promise.resolve(),
      keptNsec,
    );
    expect(inboundLinks.take(() => true)).toBeNull();
    expect(forgetSystemLinks).toHaveBeenCalledOnce();
    expect(recorded.get(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(NEW_NPUB);
    expect(reload).toHaveBeenCalledOnce();
    expect(restarts).toBe(true);
  });

  it("stays when old nsec reads back after success", async () => {
    const { reload, restarts, recorded } = await adopt(
      () => Promise.resolve(),
      oldNsec,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(restarts).toBe(false);
    expect(recorded.has(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(false);
  });

  it.each([
    ["withdraws record on old nsec", oldNsec, false],
    ["keeps record on new nsec", keptNsec, true],
  ])("%s after rejected write", async (_, stored, kept) => {
    const { recorded } = await adopt(
      () => Promise.reject(new Error("refused")),
      stored,
    );
    expect(recorded.has(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(kept);
  });

  it.each([
    [
      "source",
      { ...keptMarkers, [NOSTR_IDENTITY_SOURCE_STORAGE_KEY]: "derived" },
    ],
    [
      "switch time",
      { ...keptMarkers, [NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY]: "1" },
    ],
  ])("stays when %s marker did not persist", async (_, markers) => {
    const { reload, recorded } = await adopt(
      () => Promise.resolve(),
      keptNsec,
      markers,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(recorded.get(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(NEW_NPUB);
  });
});
