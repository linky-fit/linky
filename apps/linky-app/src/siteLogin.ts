import { readLinkauthLinkFromHash } from "@linky-fit/linky-core/lib/inboundLink";
import { readNostrConnectUriFromHash } from "@linky-fit/linky-core/lib/siteLogin";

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
