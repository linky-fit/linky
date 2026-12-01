import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { describe, expect, it, vi } from "vitest";
import { boot } from "./boot";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "./settings/identity/storedIdentitySwitch";

/** The phone's secure store: a pending switch record the keychain cannot read now, and a readable nsec. */
const phone = vi.hoisted(() => ({
  secrets: new Map<string, string>(),
  unreadable: new Set<string>(),
  removed: new Array<string>(),
  opened: 0,
}));

const read = async (key: string): Promise<SecretRead> => {
  if (phone.unreadable.has(key))
    return { _tag: "Unavailable", cause: "keychain locked" };
  const value = phone.secrets.get(key);
  return value === undefined ? { _tag: "Missing" } : { _tag: "Found", value };
};

vi.mock("./platform/ports", () => ({
  makePlatformPorts: () =>
    testPlatformPorts({
      secrets: { ...testPlatformPorts().secrets, read },
    }),
}));

vi.mock("./platform/secretStore", () => ({
  deviceSecretStore: {
    read: async () => null,
    writeSet: async () => {},
    remove: async (key: string) => void phone.removed.push(key),
  },
}));

vi.mock("./platform/deviceData", () => ({
  finishPendingSignOut: async () => "none",
}));

vi.mock("./platform/appLanguage", () => ({ showAppLanguage: () => {} }));

vi.mock("./inspector/appInspector", () => ({
  appInspector: { configure: () => {} },
}));

vi.mock(
  "@linky-fit/linky-core/state/session/evolu",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/state/session/evolu")
    >()),
    openSessionEvolu: async () => void (phone.opened += 1),
  }),
);

describe("boot", () => {
  it("shows the secure store as unavailable while it cannot read a pending switch, and keeps the switch", async () => {
    phone.secrets = new Map([
      [NOSTR_NSEC_STORAGE_KEY, "nsec1old"],
      [IDENTITY_SWITCH_PENDING_STORAGE_KEY, "{}"],
    ]);
    phone.unreadable = new Set([IDENTITY_SWITCH_PENDING_STORAGE_KEY]);

    const booted = await boot();

    expect(booted?.session).toEqual({
      _tag: "SecretsUnavailable",
      cause: "identity switch pending: keychain locked",
    });
    expect(phone.opened).toBe(0);
    expect(phone.removed).toEqual([]);
  });
});
