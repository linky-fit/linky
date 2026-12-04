import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SecretStore } from "@linky-fit/linky-core/platform/identitySecrets";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { mirroringActiveNsec, mirrorPushNsec } from "./pushNsecMirror.web";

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

describe("mirroringActiveNsec", () => {
  beforeEach(() => vi.clearAllMocks());
  const order: string[] = [];
  const store = (): SecretStore => ({
    read: vi.fn(async () => null),
    writeSet: vi.fn(async (entries: Readonly<Record<string, string>>) => {
      order.push(`write ${Object.keys(entries).join(",")}`);
    }),
    remove: vi.fn(async (key: string) => {
      order.push(`remove ${key}`);
    }),
  });
  beforeEach(() => {
    order.length = 0;
    mocks.clearStoredPushNsec.mockImplementation(async () => {
      order.push("revoke");
    });
    mocks.setStoredPushNsec.mockImplementation(async () => {
      order.push("mirror");
    });
  });

  it("takes the worker's copy away before the active nsec changes, and hands it the new one after", async () => {
    await mirroringActiveNsec(store()).writeSet({
      [NOSTR_NSEC_STORAGE_KEY]: "nsec1next",
    });
    expect(order).toEqual([
      "revoke",
      `write ${NOSTR_NSEC_STORAGE_KEY}`,
      "mirror",
    ]);
    expect(mocks.setStoredPushNsec).toHaveBeenCalledWith("nsec1next");
  });

  it("takes the worker's copy away before the active nsec goes", async () => {
    await mirroringActiveNsec(store()).remove(NOSTR_NSEC_STORAGE_KEY);
    expect(order).toEqual(["revoke", `remove ${NOSTR_NSEC_STORAGE_KEY}`]);
  });

  it("leaves the copy alone for the other secrets", async () => {
    const mirrored = mirroringActiveNsec(store());
    await mirrored.writeSet({ "linky.cashu_bip85_mnemonic": "words" });
    await mirrored.remove("linky.cashu_bip85_mnemonic");
    expect(order).toEqual([
      "write linky.cashu_bip85_mnemonic",
      "remove linky.cashu_bip85_mnemonic",
    ]);
  });
});
