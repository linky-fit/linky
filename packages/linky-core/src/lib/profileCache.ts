import { ProfileMetadata } from "@linky-fit/linkstr";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Schema } from "effect";
import { readKvJson, writeKvJson } from "../utils/storage";
import { isHttpUrl } from "../utils/validation";
const PFX_P = "linky_nostr_profile_v2:";
const PFX_S = "linky_nostr_status_v2:";
const CP = Schema.NullOr(
  Schema.Struct({ metadata: ProfileMetadata, updatedAt: Schema.Number }),
);
const CS = Schema.NullOr(
  Schema.Struct({ content: Schema.String, updatedAt: Schema.Number }),
);
export const loadCachedProfile = (kv: KeyValueStorage, npub: string) =>
  readKvJson(kv, PFX_P + npub, CP, null);
export const saveCachedProfile = (
  kv: KeyValueStorage,
  npub: string,
  metadata: ProfileMetadata,
  updatedAt: number,
): void => writeKvJson(kv, PFX_P + npub, { metadata, updatedAt });
export const loadCachedStatus = (kv: KeyValueStorage, npub: string) =>
  readKvJson(kv, PFX_S + npub, CS, null);
export const saveCachedStatus = (
  kv: KeyValueStorage,
  npub: string,
  content: string,
  updatedAt: number,
): void => writeKvJson(kv, PFX_S + npub, { content, updatedAt });
const isDataImg = (v: string) => {
  try {
    const u = new URL(v);
    return (
      u.protocol === "data:" &&
      /^image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(u.pathname)
    );
  } catch {
    return false;
  }
};
export const isDisplayableProfilePictureUrl = (v: unknown): v is string =>
  typeof v === "string" &&
  Boolean(v.trim()) &&
  (isHttpUrl(v.trim()) || isDataImg(v.trim()));
export const getProfilePictureUrl = (
  m: ProfileMetadata | null | undefined,
): string | null =>
  isDisplayableProfilePictureUrl(m?.picture) ? m.picture.trim() : null;
export interface AvatarCache {
  readonly cache: (npub: string, url: string) => Promise<string | null>;
  readonly load: (npub: string) => Promise<string | null>;
  readonly delete: (npub: string) => Promise<void>;
}
