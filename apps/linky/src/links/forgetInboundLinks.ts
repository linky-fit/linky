import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { inboundLinks } from "./pendingLinks";
import { forgetSystemLinks } from "./systemLinks";

/** Set before an identity switch commits; the next start discards the link the system cached until then. */
export const FORGET_CACHED_LINK_STORAGE_KEY = "linky.forgetCachedLink";

/**
 * Forgets every link waiting for the session, in memory and in the system's
 * cache, and takes none for the rest of this JS run: a committed sign-out or
 * identity switch restarts into another identity or account, which may wait
 * for running wallet work.
 */
export const forgetInboundLinks = (): void => {
  inboundLinks.close();
  forgetSystemLinks();
};

/** Has the next start discard the system's cached link; an identity switch commits only when this is true. */
export const forgetCachedLinkAtNextStart = (
  kv: Pick<KeyValuePort, "trySetItem">,
): boolean => kv.trySetItem(FORGET_CACHED_LINK_STORAGE_KEY, "1");

/**
 * Discards the link the system cached before this start when a sign-out is
 * pending or an identity switch recorded `forgetCachedLinkAtNextStart`, before
 * anything reads it: the system keeps its newest URL across restarts of the
 * JS, so it may have arrived for the previous identity. Later links stay.
 */
export const discardLinkCachedBeforeCommit = (
  kv: Pick<KeyValuePort, "getItem" | "removeItem">,
  signOutPending: boolean,
): void => {
  if (!signOutPending && kv.getItem(FORGET_CACHED_LINK_STORAGE_KEY) === null)
    return;
  forgetSystemLinks();
  kv.removeItem(FORGET_CACHED_LINK_STORAGE_KEY);
};
