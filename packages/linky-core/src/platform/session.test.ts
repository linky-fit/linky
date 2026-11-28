import { afterEach, describe, expect, it, vi } from "vitest";
import { testPlatformPorts } from "../testing/appRegistry";
import type { SecretRead } from "./ports";
import { loadSession } from "./session";

const mocks = vi.hoisted(() => ({
  reportAppLog: vi.fn(),
}));
vi.mock("../inspector/appLog", () => ({
  reportAppLog: mocks.reportAppLog,
}));

const NSEC = "linky.nostr_nsec";
const APP_MNEMONIC = "linky.initialMnemonic";
const CASHU_MNEMONIC = "linky.cashu_bip85_mnemonic";
const SLIP39 = "linky.nostr_slip39_seed";

/** Ports whose secure store answers from `secure` and whose localStorage holds `local`. */
const ports = (
  secure: Readonly<Record<string, SecretRead | Promise<SecretRead>>>,
  local: Readonly<Record<string, string>> = {},
) => {
  const items = new Map(Object.entries(local));
  return testPlatformPorts({
    kv: {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
      removeItem: (key) => void items.delete(key),
    },
    secrets: {
      ...testPlatformPorts().secrets,
      read: (key) =>
        Promise.resolve(secure[key] ?? { _tag: "Missing" as const }),
    },
  });
};

const found = (value: string): SecretRead => ({ _tag: "Found", value });
const unavailable: SecretRead = { _tag: "Unavailable", cause: "bridge down" };

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("loadSession", () => {
  it("is signed out without an nsec anywhere", async () => {
    await expect(loadSession(ports({}))).resolves.toEqual({
      _tag: "SignedOut",
    });
  });

  it("prefers the secure store over a diverging localStorage copy", async () => {
    const session = await loadSession(
      ports(
        {
          [NSEC]: found("nsec1secure"),
          [APP_MNEMONIC]: found("app words"),
          [SLIP39]: found("slip39 words"),
        },
        { [NSEC]: "nsec1stale", [CASHU_MNEMONIC]: "cashu words" },
      ),
    );
    expect(session).toEqual({
      _tag: "SignedIn",
      degraded: false,
      secrets: {
        nsec: "nsec1secure",
        appMnemonic: "app words",
        cashuMnemonic: "cashu words",
        slip39Seed: "slip39 words",
      },
    });
    expect(mocks.reportAppLog).not.toHaveBeenCalled();
  });

  it("runs degraded on the localStorage copy when the secure store fails", async () => {
    const session = await loadSession(
      ports(
        { [NSEC]: unavailable, [APP_MNEMONIC]: unavailable },
        { [NSEC]: "nsec1local", [APP_MNEMONIC]: "app words" },
      ),
    );
    expect(session).toMatchObject({
      _tag: "SignedIn",
      degraded: true,
      secrets: { nsec: "nsec1local", appMnemonic: "app words" },
      unreadable: new Set(),
    });
    expect(mocks.reportAppLog).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "session.secretsDegraded",
        payload: { keys: [NSEC, APP_MNEMONIC], unreadable: [] },
      }),
    );
    expect(JSON.stringify(mocks.reportAppLog.mock.calls)).not.toContain(
      "nsec1local",
    );
  });

  it("marks a failed secret without a localStorage copy unreadable, not missing", async () => {
    const session = await loadSession(
      ports(
        { [NSEC]: found("nsec1secure"), [CASHU_MNEMONIC]: unavailable },
        { [APP_MNEMONIC]: "app words" },
      ),
    );
    expect(session).toMatchObject({
      _tag: "SignedIn",
      degraded: true,
      secrets: { cashuMnemonic: null },
      unreadable: new Set(["cashuMnemonic"]),
    });
    expect(mocks.reportAppLog).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "session.secretsDegraded",
        payload: { keys: [CASHU_MNEMONIC], unreadable: [CASHU_MNEMONIC] },
      }),
    );
  });

  it("reports the secrets unavailable when the secure store fails and nothing is stored locally", async () => {
    const session = await loadSession(ports({ [NSEC]: unavailable }));
    expect(session).toEqual({
      _tag: "SecretsUnavailable",
      cause: `${NSEC}: bridge down`,
    });
    expect(mocks.reportAppLog).toHaveBeenCalledWith(
      expect.objectContaining({ tag: "session.secretsUnavailable" }),
    );
  });

  it("stops waiting for a hung secure store after five seconds", async () => {
    vi.useFakeTimers();
    const loading = loadSession(
      ports({ [NSEC]: new Promise<SecretRead>(() => {}) }, { [NSEC]: "nsec1" }),
    );
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(loading).resolves.toMatchObject({
      _tag: "SignedIn",
      degraded: true,
      cause: `${NSEC}: timed out`,
    });
  });
});
