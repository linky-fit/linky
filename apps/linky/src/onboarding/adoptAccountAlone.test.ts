// @vitest-environment jsdom
import {
  makeIdentitySecrets,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWebLocks } from "../../test/webLocks";
import { localStorageKv } from "../platform/browserStorage.web";
import {
  readBrowserSecretOrFailure,
  strictBrowserSecretStore,
} from "../platform/secrets.web";
import { adoptAccountAlone } from "./adoptAccountAlone";

const identity = {
  appMnemonic: "app",
  cashuMnemonic: "cashu",
  identitySource: "derived",
  nsec: "nsec1same",
  slip39Seed: "slip39",
  switchedAtSec: null,
} as const;

// Each tab has its own ports over the origin's one localStorage.
const tabPorts = (store: SecretStore = strictBrowserSecretStore) => ({
  kv: localStorageKv,
  secrets: {
    read: (key: string) => Promise.resolve(readBrowserSecretOrFailure(key)),
    ...makeIdentitySecrets({
      store,
      kv: localStorageKv,
      wipeSeedBoundState: () => Promise.resolve(),
    }),
  },
});

// A tab whose nsec write fails, as when the service worker's copy cannot be removed first.
const failingNsecWrites: SecretStore = {
  ...strictBrowserSecretStore,
  writeSet: (entries) =>
    "linky.nostr_nsec" in entries
      ? Promise.reject(new Error("push copy not removed"))
      : strictBrowserSecretStore.writeSet(entries),
};

describe("adoptAccountAlone", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("navigator", { locks: makeWebLocks() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ends two tabs restoring the same seed at once on one whole identity", async () => {
    const outcomes = await Promise.allSettled([
      adoptAccountAlone(tabPorts(), identity, false),
      adoptAccountAlone(tabPorts(failingNsecWrites), identity, false),
    ]);

    expect(outcomes).toEqual([
      { status: "fulfilled", value: { _tag: "Adopted" } },
      { status: "fulfilled", value: { _tag: "AlreadySignedIn" } },
    ]);
    expect({ ...localStorage }).toEqual({
      "linky.nostr_nsec": "nsec1same",
      "linky.nostr_slip39_seed": "slip39",
      "linky.cashu_bip85_mnemonic": "cashu",
      "linky.initialMnemonic": "app",
      "linky.nostr_identity_source.v1": "derived",
    });
  });
});
