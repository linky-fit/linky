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

/** The markers a store that kept the whole write reads back. */
const keptMarkers: Readonly<Record<string, string>> = {
  [NOSTR_IDENTITY_SOURCE_STORAGE_KEY]: "custom",
  [NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY]: "1700000000",
};

const adopt = async (
  persistActiveNsec: () => Promise<void>,
  stored: SecretRead,
  markers: Readonly<Record<string, string>> = keptMarkers,
  keepsRecord = true,
) => {
  const reload = vi.fn();
  recorded.clear();
  inboundLinks.offer({
    link: { _tag: "Text", text: "cashu:cashuBwaiting" },
    source: "url",
  });
  restarts = await adoptSyncedIdentity(
    {
      secrets: { persistActiveNsec, read: () => Promise.resolve(stored) },
      kv: {
        getItem: (key) => markers[key] ?? null,
        setItem: () => undefined,
        removeItem: (key) => void recorded.delete(key),
        trySetItem: (key, value) => {
          if (keepsRecord) recorded.set(key, value);
          return keepsRecord;
        },
      },
      lifecycle: { reload },
    },
    identity,
  );
  return reload;
};

/** What the last adoption answered. */
let restarts: boolean | undefined;

/** What the device storage kept of the adoption's own writes. */
const recorded = new Map<string, string>();

const keptNsec: SecretRead = { _tag: "Found", value: NEW_NSEC };
const oldNsec: SecretRead = { _tag: "Found", value: "nsec1old" };

describe("adoptSyncedIdentity", () => {
  it("restarts once the new nsec and both identity markers read back, forgetting the links waiting for the old identity", async () => {
    const reload = await adopt(() => Promise.resolve(), keptNsec);
    expect(inboundLinks.take(() => true)).toBeNull();
    expect(forgetSystemLinks).toHaveBeenCalledOnce();
    expect(recorded.get(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(NEW_NPUB);
    expect(reload).toHaveBeenCalledOnce();
    expect(restarts).toBe(true);
  });

  it("stays, keeping its links and writing no nsec, when the device storage refuses the record that has the next start discard the system's link", async () => {
    const persistActiveNsec = vi.fn(() => Promise.resolve());
    const reload = await adopt(persistActiveNsec, keptNsec, keptMarkers, false);
    expect(persistActiveNsec).not.toHaveBeenCalled();
    expect(inboundLinks.take(() => true)).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("stays on a store that reported success but kept the old nsec, as a browser refusing the write does", async () => {
    const reload = await adopt(() => Promise.resolve(), oldNsec);
    expect(reload).not.toHaveBeenCalled();
    expect(restarts).toBe(false);
    expect(recorded.has(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(false);
  });

  it("keeps a waiting link when it stays on the old identity", async () => {
    await adopt(() => Promise.reject(new Error("refused")), keptNsec);
    expect(inboundLinks.take(() => true)).not.toBeNull();
    expect(forgetSystemLinks).not.toHaveBeenCalled();
  });

  it("stays when the write is rejected", async () => {
    const reload = await adopt(
      () => Promise.reject(new Error("refused")),
      keptNsec,
    );
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    ["withdraws the record when the old nsec", oldNsec, false],
    ["keeps the record when the new nsec", keptNsec, true],
  ])("%s reads back after a rejected write", async (_, stored, kept) => {
    await adopt(() => Promise.reject(new Error("refused")), stored);
    expect(recorded.has(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(kept);
  });

  it.each([
    [
      "identity source",
      { ...keptMarkers, [NOSTR_IDENTITY_SOURCE_STORAGE_KEY]: "derived" },
    ],
    [
      "switch time",
      { ...keptMarkers, [NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY]: "1" },
    ],
  ])(
    "stays when the store kept the nsec but refused the %s, which boot would adopt again",
    async (_marker, markers) => {
      const reload = await adopt(() => Promise.resolve(), keptNsec, markers);
      expect(reload).not.toHaveBeenCalled();
      // Boot runs on the stored nsec, so the next start settles the record.
      expect(recorded.get(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(NEW_NPUB);
    },
  );
});
