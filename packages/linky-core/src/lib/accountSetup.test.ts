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
const secureStorePorts = (dropped?: string) => {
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
    const restored = await parseRestoreInput(`  ${draft.slip39Seed}\n`);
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

  it("adopts nothing when the secure store refuses the secrets", async () => {
    const { secrets } = await newIdentity();
    const { items, kv } = memoryKv();
    const ports = testPlatformPorts({
      kv,
      secrets: {
        ...testPlatformPorts().secrets,
        persistIdentity: () => Promise.reject(new Error("keychain refused")),
      },
    });

    await expect(
      adoptAccount(ports, secrets, { restored: false }),
    ).rejects.toThrow("keychain refused");
    expect(items.size).toBe(0);
  });

  it("stores a restore's hydration marker before its identity, and saves no identity when the marker is refused", async () => {
    const { secrets, owner } = await newIdentity();
    const saving = secureStorePorts();
    const markedBeforeSave = new Array<boolean>();
    const ports = {
      ...saving.ports,
      secrets: {
        ...saving.ports.secrets,
        persistIdentity: (write: typeof secrets) => {
          markedBeforeSave.push(isAwaitingFirstHydration(saving.kv, owner.id));
          return saving.ports.secrets.persistIdentity(write);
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
