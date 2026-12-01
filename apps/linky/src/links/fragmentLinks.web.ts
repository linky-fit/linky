import {
  readInboundFragment,
  type InboundLink,
} from "@linky-fit/linky-core/lib/inboundLink";
import { legacyHashRedirect } from "../navigation/legacyHash";
import { inboundLinks } from "./pendingLinks";

/** Replaces the address without its fragment, keeping the router's history entry. */
const showWithoutFragment = (): void => {
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, "", `${pathname}${search}`);
};

/** Hands the link on and takes its fragment out of the address bar; a reload that finishes signing in gets the fragment back. */
const offerFragmentLink = (link: InboundLink, fragment: string): void => {
  showWithoutFragment();
  inboundLinks.offer({
    link,
    source: "fragment",
    carry: () => {
      const { pathname, search } = window.location;
      window.history.replaceState(
        window.history.state,
        "",
        `${pathname}${search}${fragment}`,
      );
    },
  });
};

/**
 * Reads the fragment the page loaded with, before the router reads the URL:
 * an old `#route` link becomes its path, salted with `salt`, and a payload
 * (a token, a shared profile, a site's login, a payment screen's details)
 * goes to the inbound links, never into a path.
 */
export const acceptStartFragment = (salt: string): void => {
  const { hash, origin, pathname, search } = window.location;
  const link = readInboundFragment(hash);
  if (link === null) return;
  if (link._tag !== "Route") {
    offerFragmentLink(link, hash);
    return;
  }
  const path = legacyHashRedirect(
    `${origin}${pathname}${search}#${link.route}`,
    salt,
  );
  if (path !== null) window.history.replaceState(null, "", path);
};

/** A link opened in the running page arrives as a hash change; the signed-in shell opens it, a route included. */
export const listenForFragmentLinks = (): void => {
  window.addEventListener("hashchange", () => {
    const { hash } = window.location;
    const link = readInboundFragment(hash);
    if (link !== null) offerFragmentLink(link, hash);
  });
};
