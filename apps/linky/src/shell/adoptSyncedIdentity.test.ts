import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { describe, expect, it, vi } from "vitest";
import { adoptSyncedIdentity } from "./adoptSyncedIdentity";

const identity = {
  nsec: "nsec1new",
  npub: null,
  source: "custom",
  switchedAtSec: 1_700_000_000,
} as const;

const adopt = async (
  persistActiveNsec: () => Promise<void>,
  stored: SecretRead,
) => {
  const reload = vi.fn();
  await adoptSyncedIdentity(
    {
      secrets: { persistActiveNsec, read: () => Promise.resolve(stored) },
      lifecycle: { reload },
    },
    identity,
  );
  return reload;
};

describe("adoptSyncedIdentity", () => {
  it("restarts once the new nsec reads back", async () => {
    const reload = await adopt(() => Promise.resolve(), {
      _tag: "Found",
      value: "nsec1new",
    });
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
    const reload = await adopt(() => Promise.reject(new Error("refused")), {
      _tag: "Found",
      value: "nsec1new",
    });
    expect(reload).not.toHaveBeenCalled();
  });
});
