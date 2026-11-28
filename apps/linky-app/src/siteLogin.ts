import { readNostrConnectUriFromHash } from "@linky-fit/linky-core/lib/siteLogin";

const LINKAUTH_HASH = /^#linkauth\?/;

/** A `#linkauth?…` web link, with the fragment kept as the signer parses it. */
const readLinkauthLinkFromHash = (hash: string): string | null =>
  LINKAUTH_HASH.test(hash) ? hash.slice(1) : null;

/**
 * Takes a site's login link out of the address bar and its history entry:
 * a `#nostrconnect://…` URI or a `#linkauth?…` link. Sites put them
 * in the hash so the secret or nonce never reaches a server log or Referer.
 */
export const takeSiteLoginHashLink = (): string | null => {
  const { hash } = window.location;
  const link =
    readNostrConnectUriFromHash(hash) ?? readLinkauthLinkFromHash(hash);
  if (link) {
    const { pathname, search } = window.location;
    window.history.replaceState(null, "", `${pathname}${search}#wallet`);
  }
  return link;
};
