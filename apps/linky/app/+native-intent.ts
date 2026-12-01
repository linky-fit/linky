import { readInboundUrl } from "@linky-fit/linky-core/lib/inboundLink";

/**
 * No link from outside becomes a path, so none of its payload reaches the
 * router: the signed-in shell takes it from the system (src/links). The app
 * starts at its root or stays where it is.
 */
export const redirectSystemPath = ({
  path,
  initial,
}: {
  readonly path: string;
  readonly initial: boolean;
}): string | null =>
  readInboundUrl(path) === null ? path : initial ? "/" : null;
