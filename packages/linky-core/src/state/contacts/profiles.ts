import type { ProfileMetadata } from "@linky-fit/linkstr";
import { Atom } from "effect/reactivity";
import {
  deriveDefaultLightningAddress,
  deriveDefaultProfile,
} from "../../lib/derivedProfile";
import { keep } from "../platform";
import { currentNpubAtom } from "../session/session";
import { displayPrefsAtom } from "../shell/displayPrefs";
export interface ProfileCache {
  readonly metadataByNpub: Readonly<Record<string, ProfileMetadata | null>>;
  readonly pictureByNpub: Readonly<Record<string, string | null>>;
  readonly statusByNpub: Readonly<Record<string, string | null>>;
}
export const emptyProfileCache: ProfileCache = {
  metadataByNpub: {},
  pictureByNpub: {},
  statusByNpub: {},
};
export const profileCacheAtom = keep<ProfileCache>(emptyProfileCache);
export const claimedOwnLightningAddressAtom = keep<string | null>(null);
export const myProfileMetadataAtom = keep<ProfileMetadata | null>(null);
export interface MyProfile {
  readonly name: string | null;
  readonly picture: string | null;
  readonly lnAddress: string | null;
  readonly status: string | null;
}
export const myProfileAtom = keep<MyProfile>({
  name: null,
  picture: null,
  lnAddress: null,
  status: null,
});
export const ownedLightningAddressesAtom = keep<{
  readonly addresses: readonly string[];
  readonly loading: boolean;
}>({ addresses: [], loading: true });
export const effectiveProfileAtom = Atom.readable((get) => {
  const npub = get(currentNpubAtom);
  const my = get(myProfileAtom);
  const derivedProfile = npub
    ? deriveDefaultProfile(npub, get(displayPrefsAtom).lang)
    : null;
  const defaultLightningAddress = npub
    ? deriveDefaultLightningAddress(npub)
    : null;
  return {
    derivedProfile,
    defaultLightningAddress,
    effectiveProfileName: my.name ?? derivedProfile?.name ?? null,
    effectiveProfilePicture: my.picture ?? derivedProfile?.pictureUrl ?? null,
    effectiveMyLightningAddress: my.lnAddress ?? defaultLightningAddress,
  };
});
interface ProfileEditValues {
  readonly lnAddress: string;
  readonly name: string;
  readonly picture: string;
  readonly status: string;
}
export interface ProfileDraft extends ProfileEditValues {
  readonly editing: boolean;
  readonly customPictureUrl: string;
  readonly pictureKind: "custom" | "generated";
  readonly saving: boolean;
  readonly initial: ProfileEditValues | null;
}
export const profileDraftAtom = keep<ProfileDraft>({
  editing: false,
  name: "",
  lnAddress: "",
  status: "",
  picture: "",
  customPictureUrl: "",
  pictureKind: "generated",
  saving: false,
  initial: null,
});
export const profileStatusSavingAtom = keep(false);
