import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import { isAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import {
  draftNewAccount,
  identitySecretsFromSlip39,
} from "@linky-fit/linky-core/lib/accountSetup";
import { makeIdentitySecrets } from "@linky-fit/linky-core/platform/identitySecrets";
import {
  memoryKv,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  handOverCapacitorSecrets,
  type CapacitorSecretStore,
} from "./capacitorSecretHandover";
import { makeNativeSecrets } from "./nativeSecrets";

const NSEC = "linky.nostr_nsec";
const ATTACHED = "linky.nostr_attached_nsec";
const SEED = "linky.nostr_slip39_seed";
const CASHU = "linky.cashu_bip85_mnemonic";
const APP = "linky.initialMnemonic";
const SOURCE = "linky.nostr_identity_source.v1";

interface Row {
  readonly tag: string;
  readonly payload: { readonly outcome?: string };
}

const events = vi.hoisted(() => new Array<Row>());

vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: (row: Row) => void events.push(row),
}));

const newAccount = async () => {
  const draft = await draftNewAccount("en");
  const secrets = draft
    ? await identitySecretsFromSlip39(draft.nsec, draft.slip39Seed)
    : null;
  if (!secrets) throw new Error("no account");
  return secrets;
};

const account = await newAccount();
const other = await newAccount();

const shellSecrets = {
  [NSEC]: account.nsec,
  [SEED]: account.slip39Seed,
  [CASHU]: account.cashuMnemonic,
  [APP]: account.appMnemonic,
};

/** The Capacitor shell's preferences; `clearFails` keeps them on clear. */
const makeShell = (
  initial: Record<string, string> | null,
  { clearFails = false } = {},
) => {
  let stored = initial;
  const legacy: CapacitorSecretStore = {
    read: () => Promise.resolve(stored),
    clear: () => {
      if (!clearFails) stored = null;
      return Promise.resolve(!clearFails);
    },
  };
  return { legacy, stored: () => stored };
};

/** A phone whose secure store is a map; it drops `dropped` and fails reads of `unreadable`. */
const makePhone = ({
  dropped,
  unreadable,
}: { dropped?: string; unreadable?: string } = {}) => {
  const items = new Map<string, string>();
  const { items: kvItems, kv } = memoryKv();
  const { read, store } = makeNativeSecrets({
    getItemAsync: (key) =>
      key === unreadable
        ? Promise.reject(new Error("keystore unavailable"))
        : Promise.resolve(items.get(key) ?? null),
    setItemAsync: (key, value) =>
      Promise.resolve(void (key === dropped || items.set(key, value))),
    deleteItemAsync: (key) => Promise.resolve(void items.delete(key)),
  });
  const ports = testPlatformPorts({
    kv,
    secrets: {
      read,
      ...makeIdentitySecrets({
        store,
        kv,
        wipeSeedBoundState: () => Promise.resolve(),
      }),
    },
  });
  const handOver = (legacy: CapacitorSecretStore | null) =>
    handOverCapacitorSecrets({ legacy, ports, store });
  return { items, kvItems, kv, handOver };
};

const outcomes = () =>
  events.map((event) => `${event.tag}: ${event.payload.outcome}`);

describe("handOverCapacitorSecrets", () => {
  beforeEach(() => {
    events.length = 0;
  });

  it("signs into the shell's account, waiting for its data, and removes the shell's copy", async () => {
    const shell = makeShell(shellSecrets);
    const phone = makePhone();

    await phone.handOver(shell.legacy);

    expect(Object.fromEntries(phone.items)).toEqual(shellSecrets);
    expect(phone.kvItems.get(SOURCE)).toBe("derived");
    const owner = appOwnerFromMnemonic(account.appMnemonic);
    expect(owner && isAwaitingFirstHydration(phone.kv, owner.id)).toBe(true);
    expect(shell.stored()).toBeNull();
    expect(outcomes()).toEqual(["auth.capacitorHandover: migrated"]);
    expect(JSON.stringify(events)).not.toContain(account.slip39Seed);
  });

  it("derives the secrets the shell lacks from its recovery seed", async () => {
    const phone = makePhone();

    await phone.handOver(makeShell({ [SEED]: account.slip39Seed }).legacy);

    expect(Object.fromEntries(phone.items)).toEqual(shellSecrets);
  });

  it("keeps the shell's own Evolu mnemonic and a custom active identity", async () => {
    const custom = other.nsec;
    const ownMnemonic = other.appMnemonic;
    const phone = makePhone();

    await phone.handOver(
      makeShell({
        ...shellSecrets,
        [NSEC]: custom,
        [APP]: ownMnemonic,
        [ATTACHED]: custom,
      }).legacy,
    );

    expect(Object.fromEntries(phone.items)).toEqual({
      ...shellSecrets,
      [NSEC]: custom,
      [APP]: ownMnemonic,
      [ATTACHED]: custom,
    });
    expect(phone.kvItems.get(SOURCE)).toBe("custom");
  });

  it("does nothing where the shell kept nothing, and removes preferences without an identity", async () => {
    const phone = makePhone();
    const empty = makeShell({});

    await phone.handOver(null);
    await phone.handOver(makeShell(null).legacy);
    await phone.handOver(empty.legacy);

    expect(phone.items.size).toBe(0);
    expect(phone.kvItems.size).toBe(0);
    expect(empty.stored()).toBeNull();
    expect(outcomes()).toEqual(["auth.capacitorHandover: empty"]);
  });

  it("does not bring the account back after a logout", async () => {
    const shell = makeShell(shellSecrets);
    const phone = makePhone();
    await phone.handOver(shell.legacy);

    phone.items.clear();
    await phone.handOver(shell.legacy);

    expect(phone.items.size).toBe(0);
  });

  it("keeps the shell's copy while the secure store does not keep the account", async () => {
    const shell = makeShell(shellSecrets);
    const phone = makePhone({ dropped: CASHU });

    await phone.handOver(shell.legacy);

    expect(phone.items.size).toBe(0);
    expect(shell.stored()).toEqual(shellSecrets);
    expect(outcomes()).toEqual(["auth.capacitorHandover: notSaved"]);
  });

  it("redoes an adoption a killed start left without the nsec", async () => {
    const shell = makeShell(shellSecrets);
    const phone = makePhone();
    phone.items.set(SEED, account.slip39Seed);

    await phone.handOver(shell.legacy);

    expect(Object.fromEntries(phone.items)).toEqual(shellSecrets);
    expect(shell.stored()).toBeNull();
  });

  it("finishes an adoption a killed start left without the identity source", async () => {
    const shell = makeShell({ ...shellSecrets, [NSEC]: other.nsec });
    const phone = makePhone();
    for (const [key, value] of Object.entries(shellSecrets))
      phone.items.set(key, value);
    phone.items.set(NSEC, other.nsec);

    await phone.handOver(shell.legacy);

    expect(phone.kvItems.get(SOURCE)).toBe("custom");
    expect(shell.stored()).toBeNull();
  });

  it("keeps the shell's copy while a saved secret does not read back", async () => {
    const shell = makeShell(shellSecrets);
    const phone = makePhone({ unreadable: APP });
    for (const [key, value] of Object.entries(shellSecrets))
      phone.items.set(key, value);

    await phone.handOver(shell.legacy);

    expect(shell.stored()).toEqual(shellSecrets);
  });

  it("keeps the shell's copy while the attached identity is not kept, and finishes on the next start", async () => {
    const attached = other.nsec;
    const shell = makeShell({ ...shellSecrets, [ATTACHED]: attached });
    const dropping = makePhone({ dropped: ATTACHED });

    await dropping.handOver(shell.legacy);

    expect(dropping.items.get(NSEC)).toBe(account.nsec);
    expect(shell.stored()).not.toBeNull();

    const phone = makePhone();
    for (const [key, value] of dropping.items) phone.items.set(key, value);
    await phone.handOver(shell.legacy);

    expect(phone.items.get(ATTACHED)).toBe(attached);
    expect(shell.stored()).toBeNull();
    expect(outcomes()).toEqual([
      "auth.capacitorHandover: notSaved",
      "auth.capacitorHandover: finished",
    ]);
  });

  it("removes the shell's copy on the start after one that could not", async () => {
    const stuck = makeShell(shellSecrets, { clearFails: true });
    const phone = makePhone();
    await phone.handOver(stuck.legacy);

    const shell = makeShell(shellSecrets);
    await phone.handOver(shell.legacy);

    expect(shell.stored()).toBeNull();
    expect(outcomes()).toEqual([
      "auth.capacitorHandover: notCleared",
      "auth.capacitorHandover: finished",
    ]);
  });

  it("leaves another account and an unanswering secure store alone", async () => {
    const shell = makeShell(shellSecrets);
    const signedIn = makePhone();
    signedIn.items.set(NSEC, other.nsec);

    await signedIn.handOver(shell.legacy);
    await makePhone({ unreadable: NSEC }).handOver(shell.legacy);

    expect(Object.fromEntries(signedIn.items)).toEqual({
      [NSEC]: other.nsec,
    });
    expect(shell.stored()).toEqual(shellSecrets);
    expect(outcomes()).toEqual([
      "auth.capacitorHandover: signedIn",
      "auth.capacitorHandover: secretsUnavailable",
    ]);
  });

  it("keeps preferences it cannot decrypt or that hold no usable seed", async () => {
    const phone = makePhone();
    const noSeed = makeShell({ [NSEC]: account.nsec });
    const badSeed = makeShell({ [SEED]: "not a seed" });

    await phone.handOver({
      read: () => Promise.reject(new Error("AEADBadTagException")),
      clear: () => Promise.reject(new Error("unexpected clear")),
    });
    await phone.handOver(noSeed.legacy);
    await phone.handOver(badSeed.legacy);

    expect(phone.items.size).toBe(0);
    expect(noSeed.stored()).not.toBeNull();
    expect(badSeed.stored()).not.toBeNull();
    expect(outcomes()).toEqual([
      "auth.capacitorHandover: unreadable",
      "auth.capacitorHandover: noSeed",
      "auth.capacitorHandover: invalidSeed",
    ]);
  });
});
