import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import {
  memoryKv,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { boot } from "./boot";
import { FORGET_CACHED_LINK_STORAGE_KEY } from "./links/forgetInboundLinks";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "./settings/identity/storedIdentitySwitch";

/** The phone's secure store: what the keychain reads, refusing every write. */
const phone = vi.hoisted(() => ({
  secrets: new Map<string, string>(),
  unreadable: new Set<string>(),
  removed: new Array<string>(),
  opened: 0,
  signOutPending: false,
  forgetSystemLinks: vi.fn(),
}));

/** The device storage every start of a test reads. */
const device = memoryKv();

const read = async (key: string): Promise<SecretRead> => {
  if (phone.unreadable.has(key))
    return { _tag: "Unavailable", cause: "keychain locked" };
  const value = phone.secrets.get(key);
  return value === undefined ? { _tag: "Missing" } : { _tag: "Found", value };
};

vi.mock("./platform/ports", () => ({
  makePlatformPorts: () =>
    testPlatformPorts({
      kv: device.kv,
      secrets: { ...testPlatformPorts().secrets, read },
    }),
}));

vi.mock("./platform/secretStore", () => ({
  deviceSecretStore: {
    read: async () => null,
    writeSet: async () => {
      throw new Error("keychain refused the write");
    },
    remove: async (key: string) => void phone.removed.push(key),
  },
}));

vi.mock("./platform/deviceData", () => ({
  finishPendingSignOut: async () => "none",
  isSignOutPending: () => phone.signOutPending,
}));

vi.mock("./links/systemLinks", () => ({
  forgetSystemLinks: phone.forgetSystemLinks,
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

beforeEach(() => {
  phone.removed = [];
  phone.opened = 0;
  phone.signOutPending = false;
  phone.forgetSystemLinks.mockClear();
  device.items.clear();
});

const pendingSwitch = (from: string, to: string) =>
  JSON.stringify({
    from: { nsec: from, attached: null, source: "derived", switchedAt: null },
    to: {
      nsec: to,
      attached: null,
      source: "custom",
      switchedAt: "1700000000",
    },
  });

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

  it.each([
    ["undoing", "nsec1old"],
    ["finishing", "nsec1new"],
  ])(
    "shows the secure store as unavailable when %s a pending switch fails, and keeps the switch",
    async (_, activeNsec) => {
      phone.secrets = new Map([
        [NOSTR_NSEC_STORAGE_KEY, activeNsec],
        [
          IDENTITY_SWITCH_PENDING_STORAGE_KEY,
          pendingSwitch("nsec1old", "nsec1new"),
        ],
      ]);
      phone.unreadable = new Set();

      const booted = await boot();

      expect(booted?.session).toEqual({
        _tag: "SecretsUnavailable",
        cause: "identity switch pending: a store refused to settle it",
      });
      expect(phone.opened).toBe(0);
      expect(phone.removed).toEqual([]);
    },
  );

  it.each([
    ["an identity switch recorded it", false],
    ["a sign-out is pending", true],
  ])(
    "discards the link the system cached before this start when %s, once",
    async (_, signOutPending) => {
      phone.secrets = new Map();
      phone.signOutPending = signOutPending;
      if (!signOutPending)
        device.items.set(FORGET_CACHED_LINK_STORAGE_KEY, "1");

      await boot();
      phone.signOutPending = false;
      await boot();

      expect(phone.forgetSystemLinks).toHaveBeenCalledOnce();
      expect(device.items.has(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(false);
    },
  );

  it("keeps the system's link at a start nothing asked to discard it", async () => {
    phone.secrets = new Map();
    await boot();
    expect(phone.forgetSystemLinks).not.toHaveBeenCalled();
  });
});
