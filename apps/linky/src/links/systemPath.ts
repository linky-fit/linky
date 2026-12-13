import { readInboundUrl } from "@linky-fit/linky-core/lib/inboundLink";

const HAS_SCHEME = /^\s*[a-z][a-z0-9+.-]*:/i;
const isDevClientLaunch = (url: string): boolean => {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "exp+linky:" && hostname === "expo-development-client";
  } catch {
    return false;
  }
};

export const systemPathRedirect =
  (isDev: boolean) =>
  ({
    path,
    initial,
  }: {
    readonly path: string;
    readonly initial: boolean;
  }): string | null => {
    if (isDev && isDevClientLaunch(path)) return path;
    if (!HAS_SCHEME.test(path) && readInboundUrl(path) === null) return path;
    return initial ? "/" : null;
  };
