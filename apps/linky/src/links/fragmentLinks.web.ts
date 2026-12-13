import {
  readInboundFragment,
  type InboundLink,
} from "@linky-fit/linky-core/lib/inboundLink";
import { legacyHashRedirect } from "../navigation/legacyHash";
import { inboundLinks } from "./pendingLinks";

const offerFragmentLink = (link: InboundLink, fragment: string): void => {
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, "", `${pathname}${search}`);
  inboundLinks.offer({
    link,
    source: "fragment",
    carry: () => {
      const loc = window.location;
      window.history.replaceState(
        window.history.state,
        "",
        `${loc.pathname}${loc.search}${fragment}`,
      );
    },
  });
};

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

export const listenForFragmentLinks = (): void => {
  window.addEventListener("hashchange", () => {
    const { hash } = window.location;
    const link = readInboundFragment(hash);
    if (link !== null) offerFragmentLink(link, hash);
  });
};
