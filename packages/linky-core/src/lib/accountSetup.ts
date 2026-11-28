import { looksLikeSlip39Share } from "@linky-fit/identity";
import { ProfileMetadata } from "@linky-fit/linkstr";
import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import {
  isAwaitingFirstHydration,
  markAwaitingFirstHydration,
} from "@linky-fit/linksync/evolu";
import type { Lang } from "../i18n/index";
import {
  identitySecretEntries,
  SecretsNotSaved,
} from "../platform/identitySecrets";
import type {
  IdentitySecretsWrite,
  KeyValuePort,
  PlatformPorts,
  SecretsPort,
} from "../platform/ports";
import { normalizeSlip39Input } from "../utils/slip39Input";
import {
  createSlip39Seed,
  deriveCashuBip85MnemonicFromSlip39,
  deriveEvoluOwnerMnemonicFromSlip39,
  deriveNostrKeysFromSlip39,
} from "../utils/slip39Nostr";
import { deriveDefaultProfile } from "./derivedProfile";

/** A new account before the user confirms its profile; nothing is stored yet. */
export interface NewAccountDraft {
  readonly slip39Seed: string;
  readonly nsec: string;
  readonly npub: string;
  readonly name: string;
  readonly pictureUrl: string;
  readonly lnAddress: string;
}

/** A fresh recovery seed with its identity and the profile it starts with. */
export const draftNewAccount = async (
  lang: Lang,
): Promise<NewAccountDraft | null> => {
  const slip39Seed = await createSlip39Seed();
  const derived = slip39Seed
    ? await deriveNostrKeysFromSlip39(slip39Seed)
    : null;
  const nsec = derived?.nsec.trim();
  if (!slip39Seed || !derived || !nsec) return null;
  return {
    slip39Seed,
    nsec,
    npub: derived.npub,
    ...deriveDefaultProfile(derived.npub, lang),
  };
};

/**
 * The secrets an identity of `slip39Seed` saves: its Evolu app mnemonic (meta
 * owner, lane 0) and its cashu BIP-85 mnemonic; null for an unusable seed.
 */
export const identitySecretsFromSlip39 = async (
  nsec: string,
  slip39Seed: string,
  identitySource: IdentitySecretsWrite["identitySource"] = "derived",
  switchedAtSec: number | null = null,
): Promise<IdentitySecretsWrite | null> => {
  const seed = slip39Seed.trim();
  const trimmedNsec = nsec.trim();
  if (!seed || !trimmedNsec) return null;
  const appMnemonic = await deriveEvoluOwnerMnemonicFromSlip39(seed, "meta", 0);
  if (!appMnemonic || appOwnerFromMnemonic(appMnemonic) === null) return null;
  const cashuMnemonic = await deriveCashuBip85MnemonicFromSlip39(seed);
  if (!cashuMnemonic) return null;
  return {
    appMnemonic,
    cashuMnemonic,
    identitySource,
    nsec: trimmedNsec,
    slip39Seed: seed,
    switchedAtSec,
  };
};

export type RestoreInput =
  | { readonly _tag: "Empty" }
  | { readonly _tag: "Invalid" }
  | { readonly _tag: "Valid"; readonly secrets: IdentitySecretsWrite };

/** The account a typed or pasted backup restores. */
export const parseRestoreInput = async (raw: string): Promise<RestoreInput> => {
  const slip39Seed = normalizeSlip39Input(raw);
  if (!slip39Seed) return { _tag: "Empty" };
  if (!looksLikeSlip39Share(slip39Seed)) return { _tag: "Invalid" };
  const derived = await deriveNostrKeysFromSlip39(slip39Seed);
  const secrets = derived
    ? await identitySecretsFromSlip39(derived.nsec, slip39Seed)
    : null;
  return secrets ? { _tag: "Valid", secrets } : { _tag: "Invalid" };
};

/** The profile a new account publishes; its default `npub…@linky.fit` address carries no NIP-05. */
export const newAccountProfile = ({
  name,
  lnAddress,
  picture,
}: {
  readonly name: string;
  readonly lnAddress: string;
  readonly picture: string;
}): ProfileMetadata => {
  const trimmedName = name.trim();
  const trimmedLnAddress = lnAddress.trim();
  const trimmedPicture = picture.trim();
  return new ProfileMetadata({
    ...(trimmedName ? { name: trimmedName, displayName: trimmedName } : {}),
    ...(trimmedLnAddress ? { lud16: trimmedLnAddress } : {}),
    ...(trimmedPicture ? { picture: trimmedPicture } : {}),
  });
};

const unsavedSecretKeys = async (
  port: SecretsPort,
  secrets: IdentitySecretsWrite,
): Promise<ReadonlyArray<string>> => {
  const entries = Object.entries(identitySecretEntries(secrets));
  const reads = await Promise.all(entries.map(([key]) => port.read(key)));
  return entries.flatMap(([key, value], index) => {
    const read = reads[index];
    return read?._tag === "Found" && read.value === value ? [] : [key];
  });
};

/**
 * Holds the account's writes until its data arrives. Set before its identity
 * is saved, so it never boots without the hold; left without one, it holds
 * only that account, which this device reaches again only by a restore.
 */
const markRestoredAccount = (kv: KeyValuePort, appMnemonic: string): void => {
  markAwaitingFirstHydration(kv, appMnemonic);
  const owner = appOwnerFromMnemonic(appMnemonic);
  if (owner === null || !isAwaitingFirstHydration(kv, owner.id))
    throw new Error("The device's storage did not save the restore marker");
};

/**
 * Saves the identity as this device's account; a restored one holds every
 * write until its data arrives. Rejects when the secure store refused the
 * secrets or does not read them all back, in which case nothing is signed
 * in. The caller then reloads.
 */
export const adoptAccount = async (
  { secrets: secretsPort, kv }: Pick<PlatformPorts, "secrets" | "kv">,
  secrets: IdentitySecretsWrite,
  { restored }: { readonly restored: boolean },
): Promise<void> => {
  if (restored) markRestoredAccount(kv, secrets.appMnemonic);
  await secretsPort.persistIdentity(secrets);
  const unsaved = await unsavedSecretKeys(secretsPort, secrets);
  if (unsaved.length > 0) {
    await secretsPort.clearIdentity();
    throw new SecretsNotSaved(unsaved);
  }
};
