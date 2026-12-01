import { readInboundUrl } from "@linky-fit/linky-core/lib/inboundLink";

const HAS_SCHEME = /^\s*[a-z][a-z0-9+.-]*:/i;

/** The development client's launch handoff, `exp+<slug>://expo-development-client/?url=<bundle>`, which expo-router unwraps to load the bundle. */
const isDevClientLaunch = (url: string): boolean => {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "exp+linky:" && hostname === "expo-development-client";
  } catch {
    return false;
  }
};

/**
 * No link from outside becomes a path, so none of its payload reaches the
 * router: the signed-in shell takes a link it can read from the system
 * (src/links), and every URL the app is opened with is consumed here,
 * whatever its scheme and whether or not it reads as a link. The app starts
 * at its root or stays where it is. Only a development build lets the
 * development client's launch handoff through.
 */
export const systemPathRedirect =
  (isDevelopmentBuild: boolean) =>
  ({
    path,
    initial,
  }: {
    readonly path: string;
    readonly initial: boolean;
  }): string | null => {
    if (isDevelopmentBuild && isDevClientLaunch(path)) return path;
    if (!HAS_SCHEME.test(path) && readInboundUrl(path) === null) return path;
    return initial ? "/" : null;
  };
