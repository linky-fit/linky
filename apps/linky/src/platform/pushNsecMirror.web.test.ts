import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IdentitySecrets } from "@linky-fit/linky-core/platform/identitySecrets";
import { mirroringPushNsec, mirrorPushNsec } from "./pushNsecMirror.web";

const mocks = vi.hoisted(() => ({
  setStoredPushNsec: vi.fn(() => Promise.resolve()),
  clearStoredPushNsec: vi.fn(() => Promise.resolve()),
}));
vi.mock("./pushNsecStorage.web", () => ({
  setStoredPushNsec: mocks.setStoredPushNsec,
  clearStoredPushNsec: mocks.clearStoredPushNsec,
}));

describe("mirrorPushNsec", () => {
  beforeEach(() => vi.clearAllMocks());

  it("mirrors a signed-in nsec and clears it once signed out", async () => {
    mirrorPushNsec({
      _tag: "SignedIn",
      degraded: false,
      secrets: {
        nsec: "nsec1",
        appMnemonic: null,
        cashuMnemonic: null,
        slip39Seed: null,
      },
    });
    mirrorPushNsec({ _tag: "SignedOut" });
    await vi.waitFor(() => {
      expect(mocks.setStoredPushNsec).toHaveBeenCalledWith("nsec1");
      expect(mocks.clearStoredPushNsec).toHaveBeenCalledTimes(1);
    });
  });

  it("leaves the mirror alone when the secrets could not be read", async () => {
    mirrorPushNsec({ _tag: "SecretsUnavailable", cause: "bridge down" });
    await Promise.resolve();
    expect(mocks.setStoredPushNsec).not.toHaveBeenCalled();
    expect(mocks.clearStoredPushNsec).not.toHaveBeenCalled();
  });
});

describe("mirroringPushNsec", () => {
  beforeEach(() => vi.clearAllMocks());
  const secrets = (): IdentitySecrets => ({
    readCashuMnemonic: vi.fn(async () => null),
    writeCashuMnemonic: vi.fn(async () => {}),
    persistIdentity: vi.fn(async () => {}),
    adoptIdentity: vi.fn(async () => {}),
    persistActiveNsec: vi.fn(async () => {}),
    clearIdentity: vi.fn(async () => {}),
  });

  it("hands the service worker the nsec a switch made active", async () => {
    const inner = secrets();
    await mirroringPushNsec(inner).persistActiveNsec({
      nsec: "nsec1",
      identitySource: "custom",
      switchedAtSec: 1,
    });
    expect(inner.persistActiveNsec).toHaveBeenCalledOnce();
    expect(mocks.setStoredPushNsec).toHaveBeenCalledWith("nsec1");
  });

  it("takes the service worker's nsec away with the identity", async () => {
    const inner = secrets();
    await mirroringPushNsec(inner).clearIdentity();
    expect(inner.clearIdentity).toHaveBeenCalledOnce();
    expect(mocks.clearStoredPushNsec).toHaveBeenCalledOnce();
  });
});
