import { looksLikeSlip39Share } from "@linky-fit/identity";
import { ProfileMetadata } from "@linky-fit/linkstr";
import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import * as EV from "@linky-fit/linksync/evolu";
import type { Lang } from "../i18n/index";
import type { IdentitySecretsWrite, PlatformPorts } from "../platform/ports";
import { heldIdentity } from "../platform/session";
import { normalizeSlip39Input } from "../utils/slip39Input";
import * as S39 from "../utils/slip39Nostr";
import { deriveDefaultProfile } from "./derivedProfile";
export const draftNewAccount = async (lang: Lang) => {
  const slip39Seed = await S39.createSlip39Seed();
  const d = slip39Seed ? await S39.deriveNostrKeysFromSlip39(slip39Seed) : null;
  const nsec = d?.nsec.trim();
  return slip39Seed && d && nsec
    ? { slip39Seed, nsec, npub: d.npub, ...deriveDefaultProfile(d.npub, lang) }
    : null;
};
export type NewAccountDraft = NonNullable<
  Awaited<ReturnType<typeof draftNewAccount>>
>;
export const identitySecretsFromSlip39 = async (
  nsec: string,
  slip39Seed: string,
  identitySource: IdentitySecretsWrite["identitySource"] = "derived",
  switchedAtSec: number | null = null,
): Promise<IdentitySecretsWrite | null> => {
  const seed = slip39Seed.trim();
  const key = nsec.trim();
  if (!seed || !key) return null;
  const appMnemonic = await S39.deriveEvoluOwnerMnemonicFromSlip39(
    seed,
    "meta",
    0,
  );
  if (!appMnemonic || appOwnerFromMnemonic(appMnemonic) === null) return null;
  const cashuMnemonic = await S39.deriveCashuBip85MnemonicFromSlip39(seed);
  return cashuMnemonic
    ? {
        appMnemonic,
        cashuMnemonic,
        identitySource,
        nsec: key,
        slip39Seed: seed,
        switchedAtSec,
      }
    : null;
};
export const parseRestoreInput = async (raw: string) => {
  const seed = normalizeSlip39Input(raw);
  if (!seed) return { _tag: "Empty" as const };
  if (!looksLikeSlip39Share(seed)) return { _tag: "Invalid" as const };
  const d = await S39.deriveNostrKeysFromSlip39(seed);
  const secrets = d ? await identitySecretsFromSlip39(d.nsec, seed) : null;
  return secrets
    ? { _tag: "Valid" as const, secrets }
    : { _tag: "Invalid" as const };
};
export const newAccountProfile = (p: {
  readonly name: string;
  readonly lnAddress: string;
  readonly picture: string;
}): ProfileMetadata => {
  const n = p.name.trim();
  const ln = p.lnAddress.trim();
  const pic = p.picture.trim();
  return new ProfileMetadata({
    ...(n ? { name: n, displayName: n } : {}),
    ...(ln ? { lud16: ln } : {}),
    ...(pic ? { picture: pic } : {}),
  });
};
export const adoptAccount = async (
  ports: Pick<PlatformPorts, "secrets" | "kv">,
  secrets: IdentitySecretsWrite,
  opts: { readonly restored: boolean },
) => {
  const held = await heldIdentity(ports);
  if (held === "held") return { _tag: "AlreadySignedIn" as const };
  if (held === "unknown") return { _tag: "SecretsUnavailable" as const };
  if (opts.restored) {
    EV.markAwaitingFirstHydration(ports.kv, secrets.appMnemonic);
    const owner = appOwnerFromMnemonic(secrets.appMnemonic);
    if (!owner || !EV.isAwaitingFirstHydration(ports.kv, owner.id))
      throw new Error("The device's storage did not save the restore marker");
  }
  await ports.secrets.adoptIdentity(secrets);
  return { _tag: "Adopted" as const };
};
