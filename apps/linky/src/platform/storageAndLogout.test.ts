// @vitest-environment jsdom
import { encodeNsec, OutboxJobId, OutboxStore } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  IDENTITY_SECRET_KEYS,
  makeIdentitySecrets,
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import {
  makeTestAppRegistry,
  memoryKv,
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import {
  createSlip39Seed,
  deriveNostrKeysFromSlip39,
} from "@linky-fit/linky-core/utils/slip39Nostr";
import { Effect, Exit } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { walletWithMove } from "../../test/walletMove";
import { makeWebLocks } from "../../test/webLocks";
import { switchStoredIdentity } from "../settings/identity/storedIdentitySwitch";
import { finishPendingSignOut, wipeDeviceData } from "./deviceData";
import { linkstrStorage } from "./linkstrStorage";
import {
  finishPendingLogout,
  isLogoutPending,
  markLogoutPending,
} from "./logoutWipe.web";
import { mirroringActiveNsec } from "./pushNsecMirror";
import {
  readBrowserSecretOrFailure,
  strictBrowserSecretStore,
} from "./secrets.web";
import { triggerPasswordManagerSeedSave } from "./seedPasswordSave";

vi.mock("./config", () => ({ appConfig: { appVersion: "test" } }));
vi.mock("./buildInfo", () => ({ appCommit: "0123abc" }));
const pushCopy = vi.hoisted(() => ({
  clear: vi.fn(async () => {}),
  set: vi.fn<(n: string) => Promise<void>>(async () => {}),
}));
vi.mock("./pushNsecStorage.web", () => ({
  clearStoredPushNsec: pushCopy.clear,
  setStoredPushNsec: pushCopy.set,
}));

const NSEC = "nsec1signedin";
const opfs = new Set<string>();
const idbs = new Set<string>();
let opfsLocked = false;
const nsecAtRemove: Array<string | null> = [];
const signIn = () => {
  for (const k of IDENTITY_SECRET_KEYS) localStorage.setItem(k, `${k} val`);
  localStorage.setItem(NOSTR_NSEC_STORAGE_KEY, NSEC);
};
const browserReg = () => {
  const wipeSeed = vi.fn(async () => {});
  const ports = testPlatformPorts();
  return {
    wipeSeed,
    reg: makeTestAppRegistry({
      ports: {
        ...ports,
        secrets: {
          ...ports.secrets,
          ...makeIdentitySecrets({
            store: mirroringActiveNsec(strictBrowserSecretStore),
            kv: memoryKv().kv,
            wipeSeedBoundState: wipeSeed,
          }),
        },
      },
    }),
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  opfs.clear();
  idbs.clear();
  opfs.add(".linky-db");
  opfsLocked = false;
  nsecAtRemove.length = 0;
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: makeWebLocks(),
  });
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: {
      getDirectory: async () => ({
        keys: async function* () {
          yield* [...opfs];
        },
        removeEntry: async (n: string) => {
          nsecAtRemove.push(localStorage.getItem(NOSTR_NSEC_STORAGE_KEY));
          if (opfsLocked)
            throw new DOMException("in use", "NoModificationAllowedError");
          opfs.delete(n);
        },
      }),
    },
  });
  vi.stubGlobal("indexedDB", {
    databases: async () => [...idbs].map((name) => ({ name, version: 1 })),
    deleteDatabase: (name: string) => {
      const req: { onsuccess?: () => void } = {};
      queueMicrotask(() => (idbs.delete(name), req.onsuccess?.()));
      return req;
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "locks");
  Reflect.deleteProperty(navigator, "storage");
});

describe("browser sign-out, logout wipe, secrets, push mirror, linkstr storage, and password manager", () => {
  it("handles sign-out pending marker, rollback, OPFS lock safety, and cross-tab wallet move wait", async () => {
    signIn();
    const { reg, wipeSeed } = browserReg();
    await wipeDeviceData(reg);
    expect([
      pushCopy.clear.mock.calls.length,
      isLogoutPending(),
      localStorage.getItem(NOSTR_NSEC_STORAGE_KEY),
      wipeSeed.mock.calls.length,
    ]).toEqual([1, true, NSEC, 0]);

    localStorage.clear();
    signIn();
    pushCopy.clear.mockRejectedValueOnce(new Error("blocked"));
    await expect(wipeDeviceData(browserReg().reg)).rejects.toThrow("blocked");
    expect(isLogoutPending()).toBe(false);

    const origSet = Storage.prototype.setItem;
    const spy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, k, v) {
        if (k === "linky.logoutPending")
          throw new DOMException("full", "QuotaExceededError");
        origSet.call(this, k, v);
      });
    await expect(
      wipeDeviceData(
        makeTestAppRegistry({ session: signedInSession({ nsec: NSEC }) }),
      ),
    ).rejects.toThrow("refused the logout");
    spy.mockRestore();
    expect(pushCopy.set).toHaveBeenCalledExactlyOnceWith(NSEC);

    vi.useFakeTimers();
    signIn();
    idbs.add("linky-inspector");
    sessionStorage.setItem("linky.in_memory_session.v1", "1");
    await wipeDeviceData(browserReg().reg);
    opfsLocked = true;
    const fail = expect(
      finishPendingSignOut(testPlatformPorts()),
    ).rejects.toThrow("Close other Linky tabs");
    await vi.advanceTimersByTimeAsync(11_000);
    await fail;
    expect([
      isLogoutPending(),
      nsecAtRemove.every((v) => v === null),
      IDENTITY_SECRET_KEYS.filter((k) => localStorage.getItem(k) !== null),
    ]).toEqual([true, true, []]);

    opfsLocked = false;
    vi.useRealTimers();
    await expect(finishPendingSignOut(testPlatformPorts())).resolves.toBe(
      "restart",
    );
    expect([
      opfs.size,
      idbs.size,
      localStorage.length,
      sessionStorage.length,
    ]).toEqual([0, 0, 0, 0]);

    opfs.add(".linky-anon");
    await finishPendingLogout();
    expect(opfs.size).toBe(1);
    markLogoutPending();
    await finishPendingLogout();
    expect(opfs.size).toBe(0);

    const wallet = walletWithMove();
    const ports = testPlatformPorts();
    await expect(
      finishPendingSignOut({
        ...ports,
        lifecycle: { ...ports.lifecycle, ...wallet.work },
      }),
    ).resolves.toBe("none");
    const moving = wallet.startMove();
    await vi.waitFor(() => expect(wallet.steps).toEqual(["melt sent"]));
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "linky.logoutPending",
        newValue: "1",
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(wallet.restart).not.toHaveBeenCalled();
    wallet.answerMelt();
    await moving;
    await vi.waitFor(() => expect(wallet.restart).toHaveBeenCalledOnce());
  });

  it("enforces push mirror ordering, strict secrets/outbox writes, and password manager seeds", async () => {
    const order: string[] = [];
    const mirrored: string[] = [];
    pushCopy.clear.mockImplementation(async () => void order.push("revoke"));
    pushCopy.set.mockImplementation(
      async (n) => void (order.push("mirror"), mirrored.push(n)),
    );
    const mem = (init: Record<string, string> = {}, drop = false) => {
      const items = new Map(Object.entries(init));
      const store: SecretStore = {
        read: async (k) => items.get(k) ?? null,
        writeSet: async (entries) => {
          order.push(`write:${Object.keys(entries).join(",")}`);
          for (const [k, v] of Object.entries(entries))
            if (!(drop && k === NOSTR_NSEC_STORAGE_KEY)) items.set(k, v);
        },
        remove: async (k) => void items.delete(k),
      };
      return { items, store };
    };
    await mirroringActiveNsec(mem().store).writeSet({
      [NOSTR_NSEC_STORAGE_KEY]: "nsec1next",
    });
    expect(order).toEqual([
      "revoke",
      `write:${NOSTR_NSEC_STORAGE_KEY}`,
      "mirror",
    ]);
    pushCopy.clear.mockRejectedValueOnce(new Error("blocked"));
    const blocked = mem({ [NOSTR_NSEC_STORAGE_KEY]: "nsec1kept" });
    await expect(
      mirroringActiveNsec(blocked.store).writeSet({
        [NOSTR_NSEC_STORAGE_KEY]: "nsec1next",
      }),
    ).rejects.toThrow("blocked");
    expect(blocked.items.get(NOSTR_NSEC_STORAGE_KEY)).toBe("nsec1kept");
    const kept = encodeNsec(makeIdentity().secretKey);
    const dropped = mem({ [NOSTR_NSEC_STORAGE_KEY]: kept }, true);
    await expect(
      switchStoredIdentity(
        mirroringActiveNsec(dropped.store),
        memoryKv().kv,
        {
          nsec: encodeNsec(makeIdentity().secretKey),
          source: "custom",
          switchedAtSec: 1_700_000_000,
          attach: null,
        },
        async () => true,
      ),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    expect([
      dropped.items.get(NOSTR_NSEC_STORAGE_KEY),
      mirrored.at(-1),
    ]).toEqual([kept, kept]);

    for (const m of ["getItem", "setItem", "removeItem"] as const) {
      const s = vi.spyOn(Storage.prototype, m).mockImplementation(() => {
        throw new DOMException("Refused", "SecurityError");
      });
      if (m === "getItem") {
        expect(
          readBrowserSecretOrFailure(NOSTR_NSEC_STORAGE_KEY),
        ).toMatchObject({ _tag: "Unavailable" });
        await expect(
          strictBrowserSecretStore.read(NOSTR_NSEC_STORAGE_KEY),
        ).rejects.toThrow("Refused");
      } else if (m === "setItem") {
        await expect(
          strictBrowserSecretStore.writeSet({ [NOSTR_NSEC_STORAGE_KEY]: "n" }),
        ).rejects.toEqual(new SecretsNotSaved([NOSTR_NSEC_STORAGE_KEY]));
        const outbox = Effect.gen(function* () {
          yield* (yield* OutboxStore).remove(OutboxJobId.make("job"));
        }).pipe(
          Effect.provide(
            OutboxStore.fromStringStorage(linkstrStorage, "linky.outbox"),
          ),
        );
        expect(Exit.isFailure(await Effect.runPromiseExit(outbox))).toBe(true);
      } else
        await expect(
          strictBrowserSecretStore.remove(NOSTR_NSEC_STORAGE_KEY),
        ).rejects.toThrow("did not remove");
      s.mockRestore();
    }

    const vault = new Map<
      string,
      { id: string; name: string; password: string }
    >();
    class Cred {
      readonly type = "password";
      readonly id: string;
      readonly name: string;
      readonly password: string;
      constructor(d: { id: string; name?: string; password: string }) {
        this.id = d.id;
        this.name = d.name ?? "";
        this.password = d.password;
      }
    }
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("PasswordCredential", Cred);
    vi.stubGlobal("navigator", {
      credentials: { store: vi.fn(async (c: Cred) => (vault.set(c.id, c), c)) },
    });
    const [a, b] = await Promise.all([createSlip39Seed(), createSlip39Seed()]);
    if (!a || !b) throw new Error("seed failed");
    expect([
      await triggerPasswordManagerSeedSave({
        password: a,
        displayName: "Dave",
      }),
      await triggerPasswordManagerSeedSave({
        password: b,
        displayName: "Dave",
      }),
      await triggerPasswordManagerSeedSave({
        password: "bad",
        displayName: "Dave",
      }),
    ]).toEqual(["saved", "saved", "failed"]);
    expect([
      vault.size,
      vault.get(`linky.seed:${(await deriveNostrKeysFromSlip39(a))?.npub}`)
        ?.password,
    ]).toEqual([2, a]);
  });
});
