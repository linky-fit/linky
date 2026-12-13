import { decodeNpub, encodeNpub } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import type { InboundLink } from "@linky-fit/linky-core/lib/inboundLink";
import { readNotificationOpenRoute } from "@linky-fit/linky-core/lib/notificationOpenTarget";
import {
  inboundLinkKind,
  scannedTextKind,
} from "@linky-fit/linky-core/lib/scannedTextKind";
import { useSaveNpubContact } from "@linky-fit/linky-core/react/contacts/useSaveNpubContact";
import {
  useSharedProfileLink,
  type SharedProfileLinkSource,
} from "@linky-fit/linky-core/react/contacts/useSharedProfileLink";
import { useSetChatDraftOf } from "@linky-fit/linky-core/react/messages/useChatComposer";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import {
  useAccountHydrated,
  useAwaitingFirstHydration,
  useContactsRepository,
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

const isSharedProfile = (l: InboundLink) => l._tag === "SharedProfile";
const isSiteLogin = (l: InboundLink) =>
  l._tag === "Text" &&
  ["linkauthLogin", "nostrConnectLogin"].includes(scannedTextKind(l.text));

const canonicalNpub = (text: string): string | null => {
  const pk = decodeNpub(
    text
      .trim()
      .replace(/^nostr:/i, "")
      .trim(),
  );
  return pk === null ? null : encodeNpub(pk);
};
const linkedNpub = (text: string): string | null =>
  canonicalNpub(parseNativeDeepLinkUrl(text)?.text ?? text);

const reportOpened = ({ link, source }: PendingInboundLink): void => {
  if (!getInspectorEmissionEnabled()) return;
  const kind = inboundLinkKind(link);
  reportAppLog({
    tag: "links.inboundOpened",
    summary: `Opened a ${kind} link from a ${source}`,
    payload: { kind, source },
  });
};

const sharedProfileTurns = new Map<string, () => void>();
const endSharedProfileTurn = (npub: string | null): void => {
  if (npub === null) return;
  sharedProfileTurns.get(npub)?.();
  sharedProfileTurns.delete(npub);
};

const sharedProfileSource = (
  accountHydrated: boolean,
): SharedProfileLinkSource => ({
  readPending: () => null,
  savePending: () => {},
  clearPending: () => {},
  subscribe: (accept) => {
    if (!accountHydrated) return () => {};
    const take = () => {
      const entry = inboundLinks.take(isSharedProfile);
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

export function InboundLinks() {
  const { t } = useTranslation();
  const tabsAtBottom = useTabsAtBottom();
  const { push } = useNavigate();
  const scan = useAtomValue(scanCommandsAtom);
  const salt = useAtomValue(deviceSaltAtom);
  const navigation = useWalletNavigation();
  const walletReady = useLinkshuCommands() !== null;
  const accountHydrated = useAccountHydrated();
  const awaitingFirstHydration = useAwaitingFirstHydration();
  const identityToAdopt = useSyncedNostrIdentityToAdopt(
    sessionSecrets(useAtomValue(sessionAtom))?.nsec ?? "",
  );
  const siteLoginReady =
    (accountHydrated || !awaitingFirstHydration) && identityToAdopt === null;
  const contactsLoaded = useAtomValue(contactsLoadedAtom);
  const contactsRepository = useContactsRepository();
  const currentNpub = useAtomValue(currentNpubAtom);
  const setStatus = useSetStatus();
  const saveNpubContact = useSaveNpubContact();
  const openNotification = useOpenNotification();

  useEffect(() => listenForSystemLinks(), []);

  useEffect(() => {
    if (scan === null || !walletReady || !contactsLoaded) return;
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
      if (link._tag === "Text") {
        const npub = linkedNpub(link.text);
        if (
          npub !== null &&
          npub !== normalizeNpubIdentifier(currentNpub ?? "")
        ) {
          const stored = await Effect.runPromise(contactsRepository.all);
          if (inboundLinks.isClosed()) return;
          const existing = stored.find(
            (c) => normalizeNpubIdentifier(c.npub ?? "") === npub,
          );
          if (existing !== undefined) {
            setStatus(t("contactExists"));
            scan.read().closeScan();
            navigation.openScanned({ route: "contact", id: existing.id });
            return;
          }
        }
        await scan.read().handleScannedText(link.text);
      } else if (link._tag === "Destination") {
        navigation.openScanned(link.destination);
      } else if (link._tag === "Route") {
        openRoute(link.route);
      } else if (link._tag === "NotificationOpen") {
        const opened = await openNotification(link.detail);
        const tab =
          readNotificationOpenRoute(link.detail) === "#wallet"
            ? "wallet"
            : "contacts";
        if (getInspectorEmissionEnabled()) {
          const target = opened ?? tab;
          reportAppLog({
            tag: "push.notificationOpened",
            summary: `A tapped notification opened ${target}`,
            payload: { target },
          });
        }
        if (opened === null) openRoute(tab);
      }
    };
    const open = () => {
      const entry = inboundLinks.take(
        (l) =>
          !isSharedProfile(l) &&
          (isSiteLogin(l) ? siteLoginReady : accountHydrated),
      );
      if (entry === null) return;
      inboundLinks.handleInTurn(
        () => handle(entry),
        entry.link._tag === "Text"
          ? (linkedNpub(entry.link.text) ?? undefined)
          : undefined,
      );
    };
    open();
    return inboundLinks.subscribe(open);
  }, [
    accountHydrated,
    contactsLoaded,
    contactsRepository,
    currentNpub,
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
  const savingNpubs = useRef(new Set<string>());
  useEffect(() => {
    for (const c of contacts) {
      const npub = canonicalNpub(c.npub ?? "");
      if (npub !== null && savingNpubs.current.delete(npub))
        endSharedProfileTurn(npub);
    }
  }, [contacts]);

  useSharedProfileLink({
    accountHydrated,
    contacts,
    contactsRepository,
    currentNpub,
    openChat: useCallback(
      (id: ContactId) => {
        if (!inboundLinks.isClosed()) push({ kind: "chat", id });
        endSharedProfileTurn(
          canonicalNpub(contacts.find((c) => c.id === id)?.npub ?? ""),
        );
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
    source: useMemo(
      () => sharedProfileSource(accountHydrated),
      [accountHydrated],
    ),
    t,
  });
  return null;
}
