import { decodeNpub } from "@linky-fit/linkstr";

const ADD_CONTACT_HASH = /^#add\/(npub1[a-z0-9]+)$/i;

/** The link a linky.fit profile page opens: `#add/<npub>`. */
export const readAddContactNpubFromHash = (hash: string): string | null => {
  const npub = ADD_CONTACT_HASH.exec(hash)?.[1]?.toLowerCase();
  return npub && decodeNpub(npub) ? npub : null;
};

/** Takes an `#add/<npub>` link out of the address bar and its history entry. */
export const takeAddContactHashLink = (): string | null => {
  const npub = readAddContactNpubFromHash(window.location.hash);
  if (npub) {
    const { pathname, search } = window.location;
    window.history.replaceState(null, "", `${pathname}${search}#contacts`);
  }
  return npub;
};

export { buildOwnProfileShareUrl } from "@linky-fit/linky-core/utils/profileShareUrl";
