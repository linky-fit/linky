import type { ContactId } from "@linky-fit/linksync";
import {
  useSharedProfileLink as useCoreSharedProfileLink,
  type SharedProfileLinkSource,
} from "@linky-fit/linky-core/react/contacts/useSharedProfileLink";
import { PENDING_SHARED_PROFILE_NPUB_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { navigateTo } from "../../../hooks/useRouting";
import { takeAddContactHashLink } from "../../../sharedProfileLink";
import {
  safeLocalStorageGet,
  safeLocalStorageRemove,
  safeLocalStorageSet,
} from "../../../utils/storage";

/** A link opened before onboarding waits in storage; an open app gets one as a hash change, not a fresh load. */
const hashLinkSource: SharedProfileLinkSource = {
  readPending: () =>
    safeLocalStorageGet(PENDING_SHARED_PROFILE_NPUB_STORAGE_KEY),
  savePending: (npub) =>
    safeLocalStorageSet(PENDING_SHARED_PROFILE_NPUB_STORAGE_KEY, npub),
  clearPending: () =>
    safeLocalStorageRemove(PENDING_SHARED_PROFILE_NPUB_STORAGE_KEY),
  subscribe: (accept) => {
    const acceptHashLink = () => {
      const npub = takeAddContactHashLink();
      if (npub) accept(npub);
    };
    acceptHashLink();
    window.addEventListener("hashchange", acceptHashLink);
    return () => window.removeEventListener("hashchange", acceptHashLink);
  },
};

const openProfile = () => navigateTo({ route: "profile" });
const openChat = (id: ContactId) => navigateTo({ route: "chat", id });

/** `useSharedProfileLink` over the hash routes and this shell's storage. */
export const useSharedProfileLink = (
  params: Omit<
    Parameters<typeof useCoreSharedProfileLink>[0],
    "openChat" | "openProfile" | "source"
  >,
) =>
  useCoreSharedProfileLink({
    ...params,
    openChat,
    openProfile,
    source: hashLinkSource,
  });
