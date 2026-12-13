import * as LSTR from "@linky-fit/linkstr";
import { Exit, Struct } from "effect";
import { reportAppLog } from "../inspector/appLog";
import type * as ID from "../state/session/identity";
import { getProfileNip05 } from "../utils/nostrNip05";
import { deriveDefaultLightningAddress } from "./derivedProfile";
export const checkIdentityForSwitch = async (p: {
  fetchProfile: (
    pk: LSTR.Pubkey,
  ) => Promise<Exit.Exit<LSTR.ProfileFetchResult, unknown>>;
  lookupOwnedAddress: () => Promise<string | null>;
  npub: string;
  pubkey: LSTR.Pubkey;
  target: ID.IdentitySwitchTarget;
}) => {
  const [exit, owned] = await Promise.all([
    p.fetchProfile(p.pubkey),
    p.lookupOwnedAddress().then(
      (address) => ({ address, failed: false }),
      () => ({ address: null, failed: true }),
    ),
  ]);
  const prof = Exit.isSuccess(exit) ? exit.value.profile : null;
  const check: ID.IdentityProfileCheck = Exit.isFailure(exit)
    ? { kind: "unchecked" }
    : prof
      ? { kind: "found", metadata: prof.metadata }
      : { kind: "none" };
  const boughtName = owned.failed
    ? "lookup-failed"
    : owned.address === null
      ? "none"
      : "found";
  reportAppLog({
    tag: "identitySwitch.profileChecked",
    summary: `Identity to switch to: profile ${check.kind}, bought name ${boughtName}`,
    links: { pubkey: p.pubkey },
    payload: { boughtName, profile: check.kind, target: p.target },
  });
  return {
    check,
    lightningAddress: owned.address ?? deriveDefaultLightningAddress(p.npub),
  };
};
export const profileForIdentitySwitch = (p: {
  lightningAddress: string;
  linkyProfile: LSTR.ProfileMetadata;
  nostrProfile: LSTR.ProfileMetadata | null;
  source: ID.IdentityProfileSource;
}): LSTR.ProfileMetadata => {
  const np = p.nostrProfile;
  const shown = p.source === "nostr" && np ? np : p.linkyProfile;
  const extra = (np ?? p.linkyProfile).extraFields;
  const nip05 = getProfileNip05(p.lightningAddress, np?.nip05);
  const picture = np?.picture ?? shown.picture;
  const ownLud16 = np?.lud16?.trim();
  return new LSTR.ProfileMetadata({
    ...Struct.omit(shown, [
      "extraFields",
      "lud06",
      "lud16",
      "nip05",
      "picture",
    ]),
    ...(picture ? { picture } : {}),
    lud16: ownLud16 || p.lightningAddress,
    ...(ownLud16 && np?.lud06 ? { lud06: np.lud06 } : {}),
    ...(nip05 ? { nip05 } : {}),
    ...(extra ? { extraFields: extra } : {}),
  });
};
