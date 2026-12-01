import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { inboundLinks } from "./pendingLinks";
import { forgetSystemLinks } from "./systemLinks";

/** The npub an identity switch or adoption moves to, set before it publishes or stores anything. */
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

/** Has the next start discard the system's cached link if it runs on `npub`; a switch or an adoption goes on only when this is true. */
export const forgetCachedLinkAtNextStart = (
  kv: Pick<KeyValuePort, "trySetItem">,
  npub: string,
): boolean => kv.trySetItem(FORGET_CACHED_LINK_STORAGE_KEY, npub);

/** Withdraws `forgetCachedLinkAtNextStart` for a switch or an adoption that did not commit. */
export const keepCachedLinkAtNextStart = (
  kv: Pick<KeyValuePort, "removeItem">,
): void => kv.removeItem(FORGET_CACHED_LINK_STORAGE_KEY);

/**
 * Discards the link the system cached before a sign-out, before anything
 * reads it: the system keeps its newest URL across restarts of the JS, so it
 * may have arrived for the previous account. Later links stay.
 */
export const discardLinkCachedBeforeSignOut = (
  signOutPending: boolean,
): void => {
  if (signOutPending) forgetSystemLinks();
};

/**
 * Settles `forgetCachedLinkAtNextStart` at the start after it, before
 * anything reads the system's link: a start on the recorded npub, the switch
 * committed, discards the link cached until then, which may have arrived for
 * the previous identity; a start on another identity, the switch failed or
 * undone, keeps it. The record stays only while the start cannot read its
 * identity.
 */
export const discardLinkCachedBeforeSwitch = (
  kv: Pick<KeyValuePort, "getItem" | "removeItem">,
  activeNpub: string | null,
): void => {
  const npub = kv.getItem(FORGET_CACHED_LINK_STORAGE_KEY);
  if (npub === null || activeNpub === null) return;
  if (npub === activeNpub) forgetSystemLinks();
  keepCachedLinkAtNextStart(kv);
};
