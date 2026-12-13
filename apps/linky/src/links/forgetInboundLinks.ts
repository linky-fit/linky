import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { inboundLinks } from "./pendingLinks";
import { forgetSystemLinks } from "./systemLinks";

export const FORGET_CACHED_LINK_STORAGE_KEY = "linky.forgetCachedLink";

export const forgetInboundLinks = (): void => {
  inboundLinks.close();
  forgetSystemLinks();
};

export const forgetCachedLinkAtNextStart = (
  kv: Pick<KeyValuePort, "trySetItem">,
  npub: string,
): boolean => kv.trySetItem(FORGET_CACHED_LINK_STORAGE_KEY, npub);

export const keepCachedLinkAtNextStart = (
  kv: Pick<KeyValuePort, "removeItem">,
): void => kv.removeItem(FORGET_CACHED_LINK_STORAGE_KEY);

export const discardLinkCachedBeforeSignOut = (
  signOutPending: boolean,
): void => {
  if (signOutPending) forgetSystemLinks();
};

export const discardLinkCachedBeforeSwitch = (
  kv: Pick<KeyValuePort, "getItem" | "removeItem">,
  activeNpub: string | null,
): void => {
  const npub = kv.getItem(FORGET_CACHED_LINK_STORAGE_KEY);
  if (npub === null || activeNpub === null) return;
  if (npub === activeNpub) forgetSystemLinks();
  keepCachedLinkAtNextStart(kv);
};
