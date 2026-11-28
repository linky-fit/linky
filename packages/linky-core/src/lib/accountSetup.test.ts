import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import { isAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import { describe, expect, it, vi } from "vitest";
import { memoryKv, testPlatformPorts } from "../testing/appRegistry";
import {
  adoptAccount,
  draftNewAccount,
  identitySecretsFromSlip39,
  parseRestoreInput,
} from "./accountSetup";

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
    const draft = await draftNewAccount("cs");
    const secrets = draft
      ? await identitySecretsFromSlip39(draft.nsec, draft.slip39Seed)
      : null;
    const owner = secrets ? appOwnerFromMnemonic(secrets.appMnemonic) : null;
    if (!secrets || !owner) throw new Error("no secrets");
    const persistIdentity = vi.fn(() => Promise.resolve());
    const created = memoryKv();
    const restored = memoryKv();
    const ports = (kv: typeof created.kv) =>
      testPlatformPorts({
        kv,
        secrets: { ...testPlatformPorts().secrets, persistIdentity },
      });

    await adoptAccount(ports(created.kv), secrets, { restored: false });
    await adoptAccount(ports(restored.kv), secrets, { restored: true });

    expect(persistIdentity).toHaveBeenCalledWith(secrets);
    expect(isAwaitingFirstHydration(created.kv, owner.id)).toBe(false);
    expect(isAwaitingFirstHydration(restored.kv, owner.id)).toBe(true);
  });

  it("adopts nothing when the secure store refuses the secrets", async () => {
    const draft = await draftNewAccount("en");
    const secrets = draft
      ? await identitySecretsFromSlip39(draft.nsec, draft.slip39Seed)
      : null;
    if (!secrets) throw new Error("no secrets");
    const { items, kv } = memoryKv();
    const ports = testPlatformPorts({
      kv,
      secrets: {
        ...testPlatformPorts().secrets,
        persistIdentity: () => Promise.reject(new Error("keychain refused")),
      },
    });

    await expect(
      adoptAccount(ports, secrets, { restored: true }),
    ).rejects.toThrow("keychain refused");
    expect(items.size).toBe(0);
  });
});
