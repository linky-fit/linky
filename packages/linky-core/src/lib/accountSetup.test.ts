import { compactSlip39Input } from "../utils/slip39Input";
import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import { isAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import { describe, expect, it } from "vitest";
import {
  makeIdentitySecrets,
  SecretsNotSaved,
} from "../platform/identitySecrets";
import type { SecretRead } from "../platform/ports";
import { memoryKv, testPlatformPorts } from "../testing/appRegistry";
import {
  adoptAccount,
  draftNewAccount,
  identitySecretsFromSlip39,
  parseRestoreInput,
} from "./accountSetup";

/** Ports whose secure store is a map; `dropped` is a key it claims to save but loses. */
const secureStorePorts = (
  dropped?: string,
  afterWrite: (items: Map<string, string>) => void = () => {},
) => {
  const items = new Map<string, string>();
  let heldNsec = false;
  const { items: kvItems, kv } = memoryKv();
  const identity = makeIdentitySecrets({
    store: {
      read: (key) => Promise.resolve(items.get(key) ?? null),
      writeSet: (entries) => {
        for (const [key, value] of Object.entries(entries))
          if (key !== dropped) items.set(key, value);
        heldNsec ||= items.has("linky.nostr_nsec");
        afterWrite(items);
        return Promise.resolve();
      },
      remove: (key) => Promise.resolve(void items.delete(key)),
    },
    kv,
    wipeSeedBoundState: () => Promise.resolve(),
  });
  const read = (key: string): Promise<SecretRead> => {
    const value = items.get(key);
    return Promise.resolve(
      value === undefined ? { _tag: "Missing" } : { _tag: "Found", value },
    );
  };
  return {
    items,
    kvItems,
    kv,
    heldNsec: () => heldNsec,
    ports: testPlatformPorts({ kv, secrets: { ...identity, read } }),
  };
};

const newIdentity = async () => {
  const draft = await draftNewAccount("en");
  const secrets = draft
    ? await identitySecretsFromSlip39(draft.nsec, draft.slip39Seed)
    : null;
  const owner = secrets ? appOwnerFromMnemonic(secrets.appMnemonic) : null;
  if (!secrets || !owner) throw new Error("no secrets");
  return { secrets, owner };
};

describe("account setup", () => {
  it("restores the account a new draft's backup names", async () => {
    const draft = await draftNewAccount("en");
    if (draft === null) throw new Error("no draft");

    expect(await parseRestoreInput("")).toEqual({ _tag: "Empty" });
    expect(await parseRestoreInput("not a backup")).toEqual({
      _tag: "Invalid",
    });
    const restored = await parseRestoreInput(
      draft.slip39Seed.toUpperCase().split(" ").join(",\n"),
    );
    const compact = compactSlip39Input(draft.slip39Seed);
    expect(compact).toMatch(/^linky-v1\.[A-Za-z0-9_-]{34}$/);
    expect(await parseRestoreInput(` ${compact}\n`)).toEqual(restored);
    for (const invalid of [
      compact.replace("v1", "v2"),
      compact.slice(0, -1),
      compact + "==",
      compact.slice(0, -1) + (compact.endsWith("A") ? "Q" : "A"),
    ]) {
      expect(await parseRestoreInput(invalid)).toEqual({ _tag: "Invalid" });
    }
    expect(restored).toEqual({
      _tag: "Valid",
      secrets: await identitySecretsFromSlip39(draft.nsec, draft.slip39Seed),
    });
  });

  it("marks only a restored account as awaiting its data", async () => {
    const { secrets, owner } = await newIdentity();
    const created = secureStorePorts();
    const restored = secureStorePorts();

    await adoptAccount(created.ports, secrets, { restored: false });
    await adoptAccount(restored.ports, secrets, { restored: true });

    expect(created.items.get("linky.nostr_nsec")).toBe(secrets.nsec);
    expect(isAwaitingFirstHydration(created.kv, owner.id)).toBe(false);
    expect(isAwaitingFirstHydration(restored.kv, owner.id)).toBe(true);
  });

  it("writes nothing on a device that signed in meanwhile", async () => {
    const { secrets } = await newIdentity();
    const { items, kvItems, ports } = secureStorePorts();
    items.set("linky.nostr_nsec", "nsec-other");
    kvItems.set("linky.unrelated", "kept");

    expect(await adoptAccount(ports, secrets, { restored: true })).toEqual({
      _tag: "AlreadySignedIn",
    });
    expect(Object.fromEntries(items)).toEqual({
      "linky.nostr_nsec": "nsec-other",
    });
    expect(Object.fromEntries(kvItems)).toEqual({ "linky.unrelated": "kept" });
  });

  it("writes nothing while the secure store cannot say whether it holds an account", async () => {
    const { secrets } = await newIdentity();
    const reads: ReadonlyArray<() => Promise<SecretRead>> = [
      () => Promise.reject(new Error("keychain locked")),
      () => Promise.resolve({ _tag: "Unavailable", cause: "timed out" }),
    ];
    for (const read of reads) {
      const { items, kvItems, ports } = secureStorePorts();

      expect(
        await adoptAccount(
          { ...ports, secrets: { ...ports.secrets, read } },
          secrets,
          { restored: true },
        ),
      ).toEqual({ _tag: "SecretsUnavailable" });
      expect(items.size).toBe(0);
      expect(kvItems.size).toBe(0);
    }
  });

  it("never holds the nsec while the store drops the account key, and leaves nothing behind", async () => {
    const { secrets } = await newIdentity();
    const { items, kvItems, ports, heldNsec } = secureStorePorts(
      "linky.initialMnemonic",
    );

    const adopting = adoptAccount(ports, secrets, { restored: false });

    await expect(adopting).rejects.toBeInstanceOf(SecretsNotSaved);
    await expect(adopting).rejects.toMatchObject({
      keys: ["linky.initialMnemonic"],
    });
    expect(heldNsec()).toBe(false);
    expect(items.size).toBe(0);
    expect(kvItems.size).toBe(0);
  });

  it("leaves the secrets another writer stored meanwhile when its own do not read back", async () => {
    const { secrets } = await newIdentity();
    const other = {
      "linky.nostr_slip39_seed": "slip39-other",
      "linky.cashu_bip85_mnemonic": "cashu-other",
      "linky.initialMnemonic": "app-other",
      "linky.nostr_nsec": "nsec-other",
    };
    const { items, ports } = secureStorePorts(undefined, (stored) => {
      if (stored.has("linky.nostr_nsec"))
        for (const [key, value] of Object.entries(other))
          stored.set(key, value);
    });

    await expect(
      adoptAccount(ports, secrets, { restored: false }),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(Object.fromEntries(items)).toEqual(other);
  });

  it("stores a restore's hydration marker before its identity, and saves no identity when the marker is refused", async () => {
    const { secrets, owner } = await newIdentity();
    const saving = secureStorePorts();
    const markedBeforeSave = new Array<boolean>();
    const ports = {
      ...saving.ports,
      secrets: {
        ...saving.ports.secrets,
        adoptIdentity: (write: typeof secrets) => {
          markedBeforeSave.push(isAwaitingFirstHydration(saving.kv, owner.id));
          return saving.ports.secrets.adoptIdentity(write);
        },
      },
    };
    await adoptAccount(ports, secrets, { restored: true });
    expect(markedBeforeSave).toEqual([true]);

    const refusing = secureStorePorts();
    const full = { ...refusing.kv, setItem: () => {} };
    await expect(
      adoptAccount({ ...refusing.ports, kv: full }, secrets, {
        restored: true,
      }),
    ).rejects.toThrow("restore marker");
    expect(refusing.items.size).toBe(0);
  });
});
