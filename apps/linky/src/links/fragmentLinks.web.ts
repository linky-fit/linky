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
 * Takes the fragment the page loaded with out of the address bar before the
 * router reads the URL, whatever the path: an old `#route` link on the root
 * URL becomes its path, salted with `salt`; any other fragment (a payload, or
 * a route opened on another path) goes to the inbound links as a link opened
 * in the running page does, never into a path or a route parameter.
 */
export const acceptStartFragment = (salt: string): void => {
  const { hash, origin, pathname, search } = window.location;
  const link = readInboundFragment(hash);
  if (link === null) return;
  const path =
    link._tag === "Route"
      ? legacyHashRedirect(`${origin}${pathname}${search}#${link.route}`, salt)
      : null;
  if (path === null) offerFragmentLink(link, hash);
  else window.history.replaceState(null, "", path);
};

/** A link opened in the running page arrives as a hash change; the signed-in shell opens it, a route included. */
export const listenForFragmentLinks = (): void => {
  window.addEventListener("hashchange", () => {
    const { hash } = window.location;
    const link = readInboundFragment(hash);
    if (link !== null) offerFragmentLink(link, hash);
  });
};
