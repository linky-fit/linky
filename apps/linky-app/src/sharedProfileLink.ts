import { readAddContactNpubFromHash } from "@linky-fit/linky-core/lib/inboundLink";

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
