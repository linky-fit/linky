import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import { buildLoreleiAvatarUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import {
  getProfilePictureUrl,
  loadCachedProfile,
} from "@linky-fit/linky-core/lib/profileCache";
import { saltedDigest } from "@linky-fit/linky-core/utils/saltedDigest";
import { readDeviceSalt } from "../navigation/deviceSalt";
import { deviceKv } from "../platform/deviceStorage.native";

export function avatarKey(uri: string) {
  return saltedDigest(uri, readDeviceSalt(deviceKv));
}

// A locked phone can look up the thumbnail without contacting the caller's image host.
export function callAvatar(peer: Pubkey) {
  const npub = encodeNpub(peer);
  const photo = getProfilePictureUrl(
    loadCachedProfile(deviceKv, npub)?.metadata,
  );
  return avatarKey(photo ?? buildLoreleiAvatarUrl(npub));
}
