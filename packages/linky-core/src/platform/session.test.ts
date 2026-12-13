import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSession, type SecretRead } from "../platform";
import { memoryKv, testPlatformPorts } from "../testing/index";
const log = vi.hoisted(() => vi.fn());
vi.mock("../inspector", async (orig) => ({
  ...(await orig<typeof import("../inspector")>()),
  reportAppLog: log,
}));
const NSEC = "linky.nostr_nsec";
const APP = "linky.initialMnemonic";
const CASHU = "linky.cashu_bip85_mnemonic";
const SLIP = "linky.nostr_slip39_seed";
const ports = (
  sec: Readonly<Record<string, SecretRead>>,
  loc: Readonly<Record<string, string>> = {},
) =>
  testPlatformPorts({
    kv: memoryKv(loc).kv,
    secrets: {
      ...testPlatformPorts().secrets,
      read: (k) => Promise.resolve(sec[k] ?? { _tag: "Missing" }),
    },
  });
const ok = (value: string): SecretRead => ({ _tag: "Found", value });
const bad: SecretRead = { _tag: "Unavailable", cause: "bridge down" };
afterEach(() => vi.clearAllMocks());
describe("loadSession", () => {
  it("prefers the secure store over a diverging localStorage copy", async () => {
    const s = await loadSession(
      ports(
        {
          [NSEC]: ok("nsec1secure"),
          [APP]: ok("app words"),
          [SLIP]: ok("slip39 words"),
        },
        { [NSEC]: "nsec1stale", [CASHU]: "cashu words" },
      ),
    );
    expect(s).toEqual({
      _tag: "SignedIn",
      degraded: false,
      secrets: {
        nsec: "nsec1secure",
        appMnemonic: "app words",
        cashuMnemonic: "cashu words",
        slip39Seed: "slip39 words",
      },
    });
    expect(log).not.toHaveBeenCalled();
  });
  it("runs degraded on the localStorage copy when the secure store fails", async () => {
    const s = await loadSession(
      ports(
        { [NSEC]: bad, [APP]: bad },
        { [NSEC]: "nsec1local", [APP]: "app words" },
      ),
    );
    expect(s).toMatchObject({
      _tag: "SignedIn",
      degraded: true,
      secrets: { nsec: "nsec1local", appMnemonic: "app words" },
      unreadable: new Set(),
    });
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "session.secretsDegraded",
        payload: { keys: [NSEC, APP], unreadable: [] },
      }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("nsec1local");
  });
  it("marks a failed secret without a localStorage copy unreadable, not missing", async () => {
    const s = await loadSession(
      ports(
        { [NSEC]: ok("nsec1secure"), [CASHU]: bad },
        { [APP]: "app words" },
      ),
    );
    expect(s).toMatchObject({
      _tag: "SignedIn",
      degraded: true,
      secrets: { cashuMnemonic: null },
      unreadable: new Set(["cashuMnemonic"]),
    });
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "session.secretsDegraded",
        payload: { keys: [CASHU], unreadable: [CASHU] },
      }),
    );
  });
});
