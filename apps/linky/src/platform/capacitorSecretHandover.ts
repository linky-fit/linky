import { identityFromNsec } from "@linky-fit/linkstr";
import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  adoptAccount,
  identitySecretsFromSlip39,
} from "@linky-fit/linky-core/lib/accountSetup";
import { INITIAL_MNEMONIC_STORAGE_KEY } from "@linky-fit/linky-core/lib/mnemonic";
import {
  IDENTITY_SECRET_KEYS,
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type {
  IdentitySecretsWrite,
  PlatformPorts,
  SecretRead,
} from "@linky-fit/linky-core/platform/ports";
import {
  CASHU_BIP85_MNEMONIC_STORAGE_KEY,
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
  NOSTR_NSEC_STORAGE_KEY,
  NOSTR_SLIP39_SEED_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import { deriveNostrKeysFromSlip39 } from "@linky-fit/linky-core/utils/slip39Nostr";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";

/** The Capacitor shell's encrypted preferences, keyed by the secure-store keys this app uses. */
export interface CapacitorSecretStore {
  /** Null when the shell never wrote them; rejects when they cannot be decrypted. */
  readonly read: () => Promise<Readonly<Record<string, string>> | null>;
  /** True once they are gone from the device. */
  readonly clear: () => Promise<boolean>;
}

type Secrets = Readonly<Record<string, string>>;

type Outcome =
  | "migrated"
  | "finished"
  | "empty"
  | "unreadable"
  | "noSeed"
  | "invalidSeed"
  | "signedIn"
  | "secretsUnavailable"
  | "notSaved"
  | "notCleared";

interface Report {
  readonly outcome: Outcome;
  readonly identitySource?: IdentitySecretsWrite["identitySource"];
  readonly error?: string;
}

const READ_TIMEOUT_MS = 5_000;

const timedOut = <A>(read: Promise<A>): Promise<A> =>
  Promise.race([
    read,
    sleep(READ_TIMEOUT_MS).then(() => Promise.reject(new Error("timed out"))),
  ]);

const errorOf = (error: unknown) => getUnknownErrorMessage(error, "unknown");

const validNsec = (value: string | undefined): string | null => {
  const nsec = asNonEmptyString(value);
  return nsec !== null && identityFromNsec(nsec) !== null ? nsec : null;
};

const validAppMnemonic = (value: string | undefined): string | null => {
  const mnemonic = asNonEmptyString(value);
  return mnemonic !== null && appOwnerFromMnemonic(mnemonic) !== null
    ? mnemonic
    : null;
};

/** The shell's identity: its stored secrets, and what its recovery seed derives for each one it lacks. */
const legacyIdentity = async (
  stored: Secrets,
  seed: string,
): Promise<IdentitySecretsWrite | null> => {
  const derivedNsec = (await deriveNostrKeysFromSlip39(seed))?.nsec;
  if (!derivedNsec) return null;
  const nsec = validNsec(stored[NOSTR_NSEC_STORAGE_KEY]) ?? derivedNsec;
  const derived = await identitySecretsFromSlip39(
    nsec,
    seed,
    nsec === derivedNsec ? "derived" : "custom",
  );
  if (derived === null) return null;
  return {
    ...derived,
    appMnemonic:
      validAppMnemonic(stored[INITIAL_MNEMONIC_STORAGE_KEY]) ??
      derived.appMnemonic,
    cashuMnemonic:
      asNonEmptyString(stored[CASHU_BIP85_MNEMONIC_STORAGE_KEY]) ??
      derived.cashuMnemonic,
  };
};

/** Copies the shell's attached identity unless the device has one, then removes the shell's secrets. */
const finish = async (
  legacy: CapacitorSecretStore,
  store: SecretStore,
  stored: Secrets,
  report: Report,
): Promise<Report> => {
  const attached = asNonEmptyString(stored[NOSTR_ATTACHED_NSEC_STORAGE_KEY]);
  try {
    if (
      attached !== null &&
      (await store.read(NOSTR_ATTACHED_NSEC_STORAGE_KEY)) === null
    ) {
      await store.writeSet({ [NOSTR_ATTACHED_NSEC_STORAGE_KEY]: attached });
      if ((await store.read(NOSTR_ATTACHED_NSEC_STORAGE_KEY)) !== attached)
        throw new SecretsNotSaved([NOSTR_ATTACHED_NSEC_STORAGE_KEY]);
    }
  } catch (error) {
    return { ...report, outcome: "notSaved", error: errorOf(error) };
  }
  const cleared = await legacy.clear().catch(() => false);
  return cleared ? report : { ...report, outcome: "notCleared" };
};

const handOver = async (
  legacy: CapacitorSecretStore,
  ports: Pick<PlatformPorts, "secrets" | "kv">,
  store: SecretStore,
): Promise<Report | null> => {
  let stored: Secrets | null;
  try {
    stored = await timedOut(legacy.read());
  } catch (error) {
    return { outcome: "unreadable", error: errorOf(error) };
  }
  if (stored === null) return null;
  if (!IDENTITY_SECRET_KEYS.some((key) => asNonEmptyString(stored[key]))) {
    const cleared = await legacy.clear().catch(() => false);
    return { outcome: cleared ? "empty" : "notCleared" };
  }
  const seed = asNonEmptyString(stored[NOSTR_SLIP39_SEED_STORAGE_KEY]);
  if (seed === null) return { outcome: "noSeed" };

  const secrets = await legacyIdentity(stored, seed);
  if (secrets === null) return { outcome: "invalidSeed" };
  const identity: Secrets = {
    [NOSTR_NSEC_STORAGE_KEY]: secrets.nsec,
    [NOSTR_SLIP39_SEED_STORAGE_KEY]: secrets.slip39Seed,
    [CASHU_BIP85_MNEMONIC_STORAGE_KEY]: secrets.cashuMnemonic,
    [INITIAL_MNEMONIC_STORAGE_KEY]: secrets.appMnemonic,
  };
  const keys = Object.keys(identity);
  const held = await timedOut(Promise.all(keys.map(ports.secrets.read))).catch(
    (error: unknown): SecretRead[] => [
      { _tag: "Unavailable", cause: errorOf(error) },
    ],
  );
  const unavailable = held.find((read) => read._tag === "Unavailable");
  if (unavailable)
    return { outcome: "secretsUnavailable", error: unavailable.cause };
  // Adoption saves the nsec last, so without it an interrupted adoption is redone.
  if (held[0]?._tag === "Found") {
    const holdsIdentity = keys.every((key, index) => {
      const read = held[index];
      return read?._tag === "Found" && read.value === identity[key];
    });
    if (!holdsIdentity) return { outcome: "signedIn" };
    const report: Report = {
      outcome: "finished",
      identitySource: secrets.identitySource,
    };
    const markerHeld =
      ports.kv.getItem(NOSTR_IDENTITY_SOURCE_STORAGE_KEY) !== null ||
      ports.kv.trySetItem(
        NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
        secrets.identitySource,
      );
    return markerHeld
      ? finish(legacy, store, stored, report)
      : { ...report, outcome: "notSaved" };
  }

  const report: Report = {
    outcome: "migrated",
    identitySource: secrets.identitySource,
  };
  try {
    const adopted = await adoptAccount(ports, secrets, { restored: true });
    if (adopted._tag === "AlreadySignedIn")
      return { ...report, outcome: "signedIn" };
    if (adopted._tag === "SecretsUnavailable")
      return { ...report, outcome: "secretsUnavailable" };
  } catch (error) {
    return { ...report, outcome: "notSaved", error: errorOf(error) };
  }
  return finish(legacy, store, stored, report);
};

/**
 * Signs a device that upgraded from the Capacitor shell into the account the
 * shell kept, before boot reads the session: its secrets move into the secure
 * store, and the shell's copy goes only once they read back there, so a later
 * logout does not bring the account back. Runs only on a signed-out device;
 * every failure leaves the shell's copy for the next start.
 */
export const handOverCapacitorSecrets = async ({
  legacy,
  ports,
  store,
}: {
  readonly legacy: CapacitorSecretStore | null;
  readonly ports: Pick<PlatformPorts, "secrets" | "kv">;
  readonly store: SecretStore;
}): Promise<void> => {
  if (legacy === null) return;
  const report = await handOver(legacy, ports, store);
  if (report === null) return;
  reportAppLog({
    tag: "auth.capacitorHandover",
    summary: `Capacitor shell secret handover: ${report.outcome}`,
    payload: report,
  });
};
