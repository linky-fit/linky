import { reportAppLog } from "../inspector/appLog";
import { INITIAL_MNEMONIC_STORAGE_KEY } from "../lib/mnemonic";
import {
  CASHU_BIP85_MNEMONIC_STORAGE_KEY,
  NOSTR_NSEC_STORAGE_KEY,
  NOSTR_SLIP39_SEED_STORAGE_KEY,
} from "../utils/constants";
import { asNonEmptyString } from "../utils/validation";
import type { PlatformPorts, SecretRead, SecretsPort } from "./ports";

export interface SessionSecrets {
  readonly nsec: string;
  readonly appMnemonic: string | null;
  readonly cashuMnemonic: string | null;
  readonly slip39Seed: string | null;
}

export type SessionState =
  | { readonly _tag: "SignedOut" }
  | {
      readonly _tag: "SignedIn";
      readonly secrets: SessionSecrets;
      readonly degraded: false;
    }
  | {
      readonly _tag: "SignedIn";
      readonly secrets: SessionSecrets;
      readonly degraded: true;
      readonly cause: string;
      readonly unreadable: ReadonlySet<keyof SessionSecrets>;
    }
  | { readonly _tag: "SecretsUnavailable"; readonly cause: string };

export type SignedInSession = Extract<
  SessionState,
  { readonly _tag: "SignedIn" }
>;

export type HeldIdentity = "held" | "none" | "unknown";

const SECRET_KEYS = {
  nsec: NOSTR_NSEC_STORAGE_KEY,
  appMnemonic: INITIAL_MNEMONIC_STORAGE_KEY,
  cashuMnemonic: CASHU_BIP85_MNEMONIC_STORAGE_KEY,
  slip39Seed: NOSTR_SLIP39_SEED_STORAGE_KEY,
} as const;

const readWithTimeout = async (
  secrets: SecretsPort,
  key: string,
): Promise<SecretRead> => {
  let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    return await Promise.race([
      secrets.read(key),
      new Promise<SecretRead>((resolve) => {
        timer = globalThis.setTimeout(
          () => resolve({ _tag: "Unavailable", cause: "timed out" }),
          5_000,
        );
      }),
    ]);
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
  }
};

interface KeyRead {
  readonly name: keyof SessionSecrets;
  readonly key: string;
  readonly value: string | null;
  readonly failure: string | null;
}

const readKey = async (
  { secrets, kv }: Pick<PlatformPorts, "secrets" | "kv">,
  name: keyof SessionSecrets,
): Promise<KeyRead> => {
  const key = SECRET_KEYS[name];
  const read = await readWithTimeout(secrets, key);
  return read._tag === "Found"
    ? { name, key, value: read.value, failure: null }
    : {
        name,
        key,
        value: asNonEmptyString(kv.getItem(key)),
        failure: read._tag === "Unavailable" ? read.cause : null,
      };
};

export const heldIdentity = async ({
  secrets,
  kv,
}: Pick<PlatformPorts, "secrets" | "kv">): Promise<HeldIdentity> => {
  const read = await readWithTimeout(secrets, SECRET_KEYS.nsec).catch(
    (cause: unknown): SecretRead => ({
      _tag: "Unavailable",
      cause: String(cause),
    }),
  );
  if (
    read._tag === "Found" ||
    asNonEmptyString(kv.getItem(SECRET_KEYS.nsec)) !== null
  ) {
    return "held";
  }
  return read._tag === "Unavailable" ? "unknown" : "none";
};

const describeFailures = (reads: ReadonlyArray<KeyRead>): string =>
  reads.map(({ key, failure }) => `${key}: ${failure}`).join("; ");

export const loadSession = async (
  ports: PlatformPorts,
): Promise<SessionState> => {
  const [nsec, appMnemonic, cashuMnemonic, slip39Seed] = await Promise.all([
    readKey(ports, "nsec"),
    readKey(ports, "appMnemonic"),
    readKey(ports, "cashuMnemonic"),
    readKey(ports, "slip39Seed"),
  ]);
  const failed = [nsec, appMnemonic, cashuMnemonic, slip39Seed].filter(
    (r) => r.failure !== null,
  );
  const keys = failed.map((r) => r.key);
  if (nsec.value === null) {
    if (nsec.failure === null) return { _tag: "SignedOut" };
    reportAppLog({
      tag: "session.secretsUnavailable",
      summary: "Secure storage failed and holds no fallback identity",
      payload: { keys },
    });
    return { _tag: "SecretsUnavailable", cause: describeFailures(failed) };
  }
  const secrets: SessionSecrets = {
    nsec: nsec.value,
    appMnemonic: appMnemonic.value,
    cashuMnemonic: cashuMnemonic.value,
    slip39Seed: slip39Seed.value,
  };
  if (failed.length === 0)
    return { _tag: "SignedIn", secrets, degraded: false };
  const unreadable = failed.filter((r) => r.value === null);
  reportAppLog({
    tag: "session.secretsDegraded",
    summary: `Secure storage failed for ${failed.length} secrets; using their localStorage copies`,
    payload: { keys, unreadable: unreadable.map((r) => r.key) },
  });
  return {
    _tag: "SignedIn",
    secrets,
    degraded: true,
    cause: describeFailures(failed),
    unreadable: new Set(unreadable.map((r) => r.name)),
  };
};
