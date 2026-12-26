import { decodeNpub, encodeNpub } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import type { InboundLink } from "@linky-fit/linky-core/lib/inboundLink";
import {
  inboundLinkKind,
  scannedTextKind,
} from "@linky-fit/linky-core/lib/scannedTextKind";
import {
  useSharedProfileLink,
  type SharedProfileLinkSource,
} from "@linky-fit/linky-core/react/contacts/useSharedProfileLink";
import { useSaveNpubContact } from "@linky-fit/linky-core/react/contacts/useSaveNpubContact";
import { useSetChatDraftOf } from "@linky-fit/linky-core/react/messages/useChatComposer";
import { usePushToast, useSetStatus } from "@linky-fit/linky-core/react/shell";
import {
  SYNC_WAIT_NOTICE_MS,
  useAccountHydrated,
  useAwaitingFirstHydration,
  useContactsRepository,
  useHoldsAccountData,
  useLinkyStore,
  useScopeComplete,
} from "@linky-fit/linky-core/react/useLinksync";
import { useSyncedNostrIdentityToAdopt } from "@linky-fit/linky-core/react/useSyncedNostrIdentity";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  contactsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import {
  currentNpubAtom,
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import { readNotificationOpenRoute } from "@linky-fit/linky-core/lib/notificationOpenTarget";
import { parseNativeDeepLinkUrl } from "@linky-fit/linky-core/utils/deepLinks";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import type { ContactId } from "@linky-fit/linksync";
import { Effect } from "effect";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { legacyHashRedirect } from "../navigation/legacyHash";
import { openTab, useNavigate, useTabsAtBottom } from "../navigation/navigate";
import { isTab } from "../navigation/routes";
import { useOpenNotification } from "../push/useOpenNotification";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";
import { useWalletNavigation } from "../wallet/walletNavigation";
import { inboundLinks, type PendingInboundLink } from "./pendingLinks";
import { listenForSystemLinks } from "./systemLinks";

const isSharedProfile = (link: InboundLink) => link._tag === "SharedProfile";

/**
 * A site login signs with the session's identity alone, so it waits for the
 * account's data only where that data can make another identity active: a
 * restored account, and an adoption of the identity another device chose.
 */
const isSiteLogin = (link: InboundLink) =>
  link._tag === "Text" &&
  ["linkauthLogin", "nostrConnectLogin"].includes(scannedTextKind(link.text));

const canonicalNpub = (text: string): string | null => {
  const pubkey = decodeNpub(
    text
      .trim()
      .replace(/^nostr:/i, "")
      .trim(),
  );
  return pubkey === null ? null : encodeNpub(pubkey);
};

/** The npub a linked text names, read as the scanned-text handler reads it; null for other text. */
const linkedNpub = (text: string): string | null =>
  canonicalNpub(parseNativeDeepLinkUrl(text)?.text ?? text);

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

/** Records where a tapped notification landed; never its target's ids. */
const reportNotificationOpened = (target: string): void => {
  if (!getInspectorEmissionEnabled()) return;
  reportAppLog({
    tag: "push.notificationOpened",
    summary: `A tapped notification opened ${target}`,
    payload: { target },
  });
};

/** Ends the turn of each shared profile link being handled, by its npub, since its handling reports no end of its own. */
const sharedProfileTurns = new Map<string, () => void>();

const endSharedProfileTurn = (npub: string | null): void => {
  if (npub === null) return;
  sharedProfileTurns.get(npub)?.();
  sharedProfileTurns.delete(npub);
};

/**
 * A shared profile link reaches the shared-profile handling from the inbound
 * links in its turn, staying there until `opensNow` accepts its npub, so a
 * link that waits long holds back no other. Its turn ends
 * when it opens the chat or the profile, when its contact save stored the row
 * or failed, or when it saves nothing.
 */
const sharedProfileSource = (
  opensNow: (npub: string) => boolean,
): SharedProfileLinkSource => ({
  readPending: () => null,
  savePending: () => {},
  clearPending: () => {},
  // A newer link that waits meanwhile replaces it, as it would have in the store.
  defer: (npub) => {
    endSharedProfileTurn(canonicalNpub(npub));
    if (!inboundLinks.waiting())
      inboundLinks.offer({
        link: { _tag: "SharedProfile", npub },
        source: "fragment",
      });
  },
  subscribe: (accept) => {
    const take = () => {
      const entry = inboundLinks.take(
        (link) => link._tag === "SharedProfile" && opensNow(link.npub),
      );
      if (entry?.link._tag !== "SharedProfile") return;
      const { npub } = entry.link;
      const key = canonicalNpub(npub);
      inboundLinks.handleInTurn(
        () =>
          new Promise<void>((resolve) => {
            if (key === null) resolve();
            else sharedProfileTurns.set(key, resolve);
            reportOpened(entry);
            accept(npub);
          }),
        key ?? undefined,
      );
    };
    take();
    return inboundLinks.subscribe(take);
  },
});

/** Tells the user why a shared profile link has not opened when it waits long for the contacts to sync. */
const useSharedProfileWaitNotice = (contactsComplete: boolean): void => {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  useEffect(() => {
    if (contactsComplete) return;
    let notice: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
      clearTimeout(notice);
      if (!inboundLinks.waiting(isSharedProfile)) return;
      notice = setTimeout(() => {
        if (!inboundLinks.waiting(isSharedProfile)) return;
        pushToast(t("profileLinkWaitsForContacts"));
        reportAppLog({
          tag: "links.sharedProfileHeld",
          summary: "A profile link waits for contacts data to sync",
          payload: { waitedMs: SYNC_WAIT_NOTICE_MS },
        });
      }, SYNC_WAIT_NOTICE_MS);
    };
    watch();
    const unsubscribe = inboundLinks.subscribe(watch);
    return () => {
      clearTimeout(notice);
      unsubscribe();
    };
  }, [contactsComplete, pushToast, t]);
};

/**
 * Opens the links from outside the app once a signed-in session has its data
 * (site logins and invoice links can open without a relay's answer),
 * its contacts read and its wallet runtime:
 * text as the same text typed, through the scanned-text handler and its
 * confirmations; a payment screen with its details; an old route's screen;
 * and a shared profile through the Vite app's handling. One link at a time,
 * in the order they arrived (`handleInTurn`).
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
  // The scanned-text handler looks contacts up in the read model, which holds none before its first read.
  const accountHydrated = useAccountHydrated();
  const awaitingFirstHydration = useAwaitingFirstHydration();
  const identityToAdopt = useSyncedNostrIdentityToAdopt(
    sessionSecrets(useAtomValue(sessionAtom))?.nsec ?? "",
  );
  const siteLoginReady =
    (accountHydrated || !awaitingFirstHydration) && identityToAdopt === null;
  const holdsAccountData = useHoldsAccountData();
  const contactsLoaded = useAtomValue(contactsLoadedAtom);
  const store = useLinkyStore();
  const contactsRepository = useContactsRepository();
  const currentNpub = useAtomValue(currentNpubAtom);
  const setStatus = useSetStatus();
  const saveNpubContact = useSaveNpubContact();
  const openNotification = useOpenNotification();

  useEffect(() => listenForSystemLinks(), []);

  useEffect(() => {
    if (scan === null || !walletReady || !contactsLoaded) return;
    // The read model can still miss a contact that synced with hydration, so a linked npub is looked up in the store.
    const openText = async (text: string) => {
      const npub = linkedNpub(text);
      if (
        npub !== null &&
        npub !== normalizeNpubIdentifier(currentNpub ?? "")
      ) {
        const stored = await Effect.runPromise(contactsRepository.all);
        if (inboundLinks.isClosed()) return;
        const existing = stored.find(
          (contact) => normalizeNpubIdentifier(contact.npub ?? "") === npub,
        );
        if (existing !== undefined) {
          setStatus(t("contactExists"));
          scan.read().closeScan();
          navigation.openScanned({ route: "contact", id: existing.id });
          return;
        }
      }
      await scan.read().handleScannedText(text);
    };
    const openRoute = (route: string) => {
      const path = legacyHashRedirect(
        `https://linky.invalid/#${route}`,
        salt,
      )?.slice(1);
      if (path === undefined) return;
      if (isTab(path)) openTab(path, tabsAtBottom);
      else router.navigate(`/${path}`);
    };
    const handle = async (entry: PendingInboundLink) => {
      reportOpened(entry);
      const { link } = entry;
      switch (link._tag) {
        case "Text":
          await openText(link.text);
          return;
        case "Destination":
          navigation.openScanned(link.destination);
          return;
        case "Route":
          openRoute(link.route);
          return;
        case "NotificationOpen": {
          const opened = await openNotification(link.detail);
          const tab =
            readNotificationOpenRoute(link.detail) === "#wallet"
              ? "wallet"
              : "contacts";
          reportNotificationOpened(opened ?? tab);
          if (opened === null) openRoute(tab);
          return;
        }
        case "SharedProfile":
          return;
      }
    };
    const open = () => {
      const entry = inboundLinks.take(
        (link, waitOver) =>
          !isSharedProfile(link) &&
          (isSiteLogin(link)
            ? siteLoginReady
            : accountHydrated || (waitOver && holdsAccountData)),
      );
      if (entry === null) return;
      const { link } = entry;
      inboundLinks.handleInTurn(
        () => handle(entry),
        link._tag === "Text" ? (linkedNpub(link.text) ?? undefined) : undefined,
      );
    };
    open();
    return inboundLinks.subscribe(open);
  }, [
    accountHydrated,
    contactsLoaded,
    contactsRepository,
    currentNpub,
    holdsAccountData,
    navigation,
    openNotification,
    salt,
    scan,
    setStatus,
    siteLoginReady,
    t,
    tabsAtBottom,
    walletReady,
  ]);

  const contacts = useAtomValue(contactsAtom);
  const contactsComplete = useScopeComplete("contacts");
  // Until every contacts shard synced, a peer the device lacks may be a saved contact.
  const opensNow = useCallback(
    (npub: string) => {
      if (!accountHydrated) return false;
      const key = canonicalNpub(npub);
      return (
        contactsComplete ||
        key === canonicalNpub(currentNpub ?? "") ||
        contacts.some((contact) => canonicalNpub(contact.npub ?? "") === key)
      );
    },
    [accountHydrated, contacts, contactsComplete, currentNpub],
  );
  useSharedProfileWaitNotice(contactsComplete);
  const savingNpubs = useRef(new Set<string>());
  useEffect(() => {
    for (const contact of contacts) {
      const npub = canonicalNpub(contact.npub ?? "");
      if (npub === null || !savingNpubs.current.delete(npub)) continue;
      endSharedProfileTurn(npub);
    }
  }, [contacts]);

  // Intake can close while the shared-profile handling reads the stored contacts; a closed one saves and opens nothing.
  useSharedProfileLink({
    accountHydrated,
    contactsComplete: useMemo(() => store.complete("contacts"), [store]),
    contacts,
    contactsRepository,
    currentNpub,
    openChat: useCallback(
      (id: ContactId) => {
        if (!inboundLinks.isClosed()) push({ kind: "chat", id });
        const opened = contacts.find((contact) => contact.id === id);
        endSharedProfileTurn(canonicalNpub(opened?.npub ?? ""));
      },
      [contacts, push],
    ),
    openProfile: useCallback(() => {
      if (!inboundLinks.isClosed()) openTab("profile", tabsAtBottom);
      endSharedProfileTurn(canonicalNpub(currentNpub ?? ""));
    }, [currentNpub, tabsAtBottom]),
    saveNpubContact: useCallback(
      (npub: string) => {
        const key = canonicalNpub(npub);
        const saved = inboundLinks.isClosed()
          ? null
          : saveNpubContact(npub, () => {
              if (key !== null) savingNpubs.current.delete(key);
              endSharedProfileTurn(key);
            });
        if (saved === null) endSharedProfileTurn(key);
        else if (saved.created && key !== null) savingNpubs.current.add(key);
        return saved;
      },
      [saveNpubContact],
    ),
    setChatDraftOf: useSetChatDraftOf(),
    source: useMemo(() => sharedProfileSource(opensNow), [opensNow]),
    t,
  });
  return null;
}
