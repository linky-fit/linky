import {
  readInboundFragment,
  type InboundLink,
} from "@linky-fit/linky-core/lib/misc";
import { legacyHashRedirect } from "../navigation/routes";
import { inboundLinks } from "./pendingLinks";
const replace = (suffix = "") => {
  const { pathname, search } = window.location;
  window.history.replaceState(
    window.history.state,
    "",
    `${pathname}${search}${suffix}`,
  );
};
const offer = (link: InboundLink, fragment: string): void => {
  replace();
  inboundLinks.offer({
    link,
    source: "fragment",
    carry: () => replace(fragment),
  });
};
export const acceptStartFragment = (salt: string): void => {
  const { hash, origin, pathname, search } = window.location;
  const link = readInboundFragment(hash);
  if (!link) return;
  const path =
    link._tag === "Route"
      ? legacyHashRedirect(`${origin}${pathname}${search}#${link.route}`, salt)
      : null;
  if (path === null) offer(link, hash);
  else window.history.replaceState(null, "", path);
};
export const listenForFragmentLinks = (): void =>
  window.addEventListener("hashchange", () => {
    const { hash } = window.location;
    const link = readInboundFragment(hash);
    if (link) offer(link, hash);
  });
