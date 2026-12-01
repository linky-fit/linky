import { readInboundUrl } from "@linky-fit/linky-core/lib/inboundLink";

/** The URL schemes the app registers in app.config.ts. */
export const LINK_SCHEMES: readonly string[] = [
  "linky",
  "nostr",
  "cashu",
  "nostrconnect",
];

const SCHEME = /^\s*([a-z][a-z0-9+.-]*):/i;

const hasLinkScheme = (url: string): boolean => {
  const scheme = SCHEME.exec(url)?.[1]?.toLowerCase();
  return scheme !== undefined && LINK_SCHEMES.includes(scheme);
};

/**
 * No link from outside becomes a path, so none of its payload reaches the
 * router: the signed-in shell takes a link it can read from the system
 * (src/links), and a URL with one of the app's schemes is consumed here even
 * when it reads as none. The app starts at its root or stays where it is.
 */
export const redirectSystemPath = ({
  path,
  initial,
}: {
  readonly path: string;
  readonly initial: boolean;
}): string | null =>
  hasLinkScheme(path) || readInboundUrl(path) !== null
    ? initial
      ? "/"
      : null
    : path;
