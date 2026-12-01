import { useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import type { InboundLink } from "@linky-fit/linky-core/lib/inboundLink";
import { inboundLinkKind } from "@linky-fit/linky-core/lib/scannedTextKind";
import {
  useSharedProfileLink,
  type SharedProfileLinkSource,
} from "@linky-fit/linky-core/react/contacts/useSharedProfileLink";
import { useSaveNpubContact } from "@linky-fit/linky-core/react/contacts/useSaveNpubContact";
import { useSetChatDraftOf } from "@linky-fit/linky-core/react/messages/useChatComposer";
import {
  useAccountHydrated,
  useContactsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  contactsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import type { ContactId } from "@linky-fit/linksync";
import { router } from "expo-router";
import { useCallback, useEffect } from "react";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { legacyHashRedirect } from "../navigation/legacyHash";
import { openTab, useNavigate, useTabsAtBottom } from "../navigation/navigate";
import { isTab } from "../navigation/routes";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";
import { useWalletNavigation } from "../wallet/walletNavigation";
import { inboundLinks, type PendingInboundLink } from "./pendingLinks";
import { listenForSystemLinks } from "./systemLinks";

const isSharedProfile = (link: InboundLink) => link._tag === "SharedProfile";

/** Records what a link opened; never the link, which can carry a token or a login secret. */
const reportOpened = ({ link, source }: PendingInboundLink): void => {
  if (!getInspectorEmissionEnabled()) return;
  const kind = inboundLinkKind(link);
  reportAppLog({
    tag: "links.inboundOpened",
    summary: `Opened a ${kind} link from a ${source}`,
    payload: { kind, source },
  });
};

/** A shared profile link reaches the shared-profile handling straight from the inbound links. */
const sharedProfileSource: SharedProfileLinkSource = {
  readPending: () => null,
  savePending: () => {},
  clearPending: () => {},
  subscribe: (accept) => {
    const take = () => {
      const entry = inboundLinks.take(isSharedProfile);
      if (entry?.link._tag !== "SharedProfile") return;
      reportOpened(entry);
      accept(entry.link.npub);
    };
    take();
    return inboundLinks.subscribe(take);
  },
};

/**
 * Opens the links from outside the app once a signed-in session has its data,
 * its contacts read and its wallet runtime:
 * text as the same text typed, through the scanned-text handler and its
 * confirmations; a payment screen with its details; an old route's screen;
 * and a shared profile through the Vite app's handling.
 */
export function InboundLinks() {
  const { t } = useTranslation();
  const tabsAtBottom = useTabsAtBottom();
  const { push } = useNavigate();
  const scan = useAtomValue(scanCommandsAtom);
  const salt = useAtomValue(deviceSaltAtom);
  const navigation = useWalletNavigation();
  // A token received before the wallet runtime is up would be dropped, as the Vite app drops it.
  const walletReady = useLinkshuCommands() !== null;
  // A restored account's contacts arrive with hydration, and the read model holds none before its first read; a link read earlier could save one twice.
  const accountHydrated = useAccountHydrated();
  const contactsLoaded = useAtomValue(contactsLoadedAtom);

  useEffect(() => listenForSystemLinks(), []);

  useEffect(() => {
    if (scan === null || !walletReady || !accountHydrated || !contactsLoaded)
      return;
    const open = () => {
      const entry = inboundLinks.take((link) => !isSharedProfile(link));
      if (entry === null) return;
      reportOpened(entry);
      const { link } = entry;
      switch (link._tag) {
        case "Text":
          void scan.read().handleScannedText(link.text);
          return;
        case "Destination":
          navigation.openScanned(link.destination);
          return;
        case "Route": {
          const path = legacyHashRedirect(
            `https://linky.invalid/#${link.route}`,
            salt,
          )?.slice(1);
          if (path === undefined) return;
          if (isTab(path)) openTab(path, tabsAtBottom);
          else router.navigate(`/${path}`);
          return;
        }
        case "SharedProfile":
          return;
      }
    };
    open();
    return inboundLinks.subscribe(open);
  }, [
    accountHydrated,
    contactsLoaded,
    navigation,
    salt,
    scan,
    tabsAtBottom,
    walletReady,
  ]);

  useSharedProfileLink({
    accountHydrated,
    contacts: useAtomValue(contactsAtom),
    contactsRepository: useContactsRepository(),
    currentNpub: useAtomValue(currentNpubAtom),
    openChat: useCallback(
      (id: ContactId) => push({ kind: "chat", id }),
      [push],
    ),
    openProfile: useCallback(
      () => openTab("profile", tabsAtBottom),
      [tabsAtBottom],
    ),
    saveNpubContact: useSaveNpubContact(),
    setChatDraftOf: useSetChatDraftOf(),
    source: sharedProfileSource,
    t,
  });
  return null;
}
