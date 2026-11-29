import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import {
  NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
  NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import { describe, expect, it, vi } from "vitest";
import { adoptSyncedIdentity } from "./adoptSyncedIdentity";

const identity = {
  nsec: "nsec1new",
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
) => {
  const reload = vi.fn();
  await adoptSyncedIdentity(
    {
      secrets: { persistActiveNsec, read: () => Promise.resolve(stored) },
      kv: {
        getItem: (key) => markers[key] ?? null,
        setItem: () => undefined,
        removeItem: () => undefined,
      },
      lifecycle: { reload },
    },
    identity,
  );
  return reload;
};

const keptNsec: SecretRead = { _tag: "Found", value: "nsec1new" };

describe("adoptSyncedIdentity", () => {
  it("restarts once the new nsec and both identity markers read back", async () => {
    const reload = await adopt(() => Promise.resolve(), keptNsec);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("stays on a store that reported success but kept the old nsec, as a browser refusing the write does", async () => {
    const reload = await adopt(() => Promise.resolve(), {
      _tag: "Found",
      value: "nsec1old",
    });
    expect(reload).not.toHaveBeenCalled();
  });

  it("stays when the write is rejected", async () => {
    const reload = await adopt(
      () => Promise.reject(new Error("refused")),
      keptNsec,
    );
    expect(reload).not.toHaveBeenCalled();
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
    },
  );
});
