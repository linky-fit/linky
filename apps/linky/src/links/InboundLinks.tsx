import * as Lstr from "@linky-fit/linkstr";
import { useAtomValue, useLinkstrCommands } from "@linky-fit/linkstr-react";
import * as Ins from "@linky-fit/linky-core/inspector";
import * as LChat from "@linky-fit/linky-core/lib/chat";
import { buildUnknownContactId } from "@linky-fit/linky-core/lib/contacts";
import * as LMisc from "@linky-fit/linky-core/lib/misc";
import * as RCon from "@linky-fit/linky-core/react/contacts";
import { useSetChatDraftOf } from "@linky-fit/linky-core/react/messages";
import * as R from "@linky-fit/linky-core/react/misc";
import * as SCon from "@linky-fit/linky-core/state/contacts";
import * as SS from "@linky-fit/linky-core/state/session";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell";
import * as U from "@linky-fit/linky-core/utils";
import type { ContactId } from "@linky-fit/linksync";
import { Effect, Exit, Schema } from "effect";
import { router } from "expo-router";
import * as React from "react";
import * as Nav from "../navigation/navigate";
import { useLinkshuCommands, useWalletNavigation } from "../wallet/hooks";
import { inboundLinks, type PendingInboundLink } from "./pendingLinks";
import { listenForSystemLinks } from "./systemLinks";
const isWrapId = Schema.is(Lstr.WrapId);
const useOpenNotification = () => {
  const nsec = useAtomValue(SS.currentNsecAtom);
  const contacts = useAtomValue(SCon.contactsAtom);
  const operator = useAtomValue(SS.platformAtom).config.onchainOperator;
  const { fetchWrapEvent } = useLinkstrCommands();
  const { push } = Nav.useNavigate();
  return React.useCallback(
    async (detail: unknown): Promise<"chat" | "onchainTransfer" | null> => {
      const target = LChat.readNotificationOpenTarget(detail);
      const myPub = nsec ? Lstr.identityFromNsec(nsec)?.pubkey : null;
      if (!target || target.recipientPubkey !== myPub) return null;
      const knownId = (pub: string) =>
        contacts.find(
          (c) =>
            Lstr.decodeNpub(U.normalizeNpubIdentifier(c.npub ?? "") ?? "") ===
            pub,
        )?.id ?? null;
      const sender = target.senderPubkey ? knownId(target.senderPubkey) : null;
      if (sender) return (push({ kind: "chat", id: sender }), "chat");
      if (!isWrapId(target.outerEventId)) return null;
      const res = await fetchWrapEvent({ wrapId: target.outerEventId });
      if (Exit.isFailure(res) || !res.value || res.value._tag === "WrapDropped")
        return null;
      const ev = res.value;
      const tx =
        ev._tag === "AppMessageReceived"
          ? U.operatorTransferUpdate(ev, operator?.pubkey ?? null)
          : null;
      if (tx)
        return (
          push({ kind: "onchainTransfer", id: tx.transferId }),
          "onchainTransfer"
        );
      const peer = LChat.inboxPeerPubkey(ev);
      const id = peer ? (knownId(peer) ?? buildUnknownContactId(peer)) : null;
      return id ? (push({ kind: "chat", id }), "chat") : null;
    },
    [contacts, nsec, fetchWrapEvent, operator, push],
  );
};
const isSharedProfile = (l: LMisc.InboundLink) => l._tag === "SharedProfile";
const isSiteLogin = (l: LMisc.InboundLink) =>
  l._tag === "Text" &&
  ["linkauthLogin", "nostrConnectLogin"].includes(
    LMisc.scannedTextKind(l.text),
  );
const canonicalNpub = (text: string): string | null => {
  const pk = Lstr.decodeNpub(
    text
      .trim()
      .replace(/^nostr:/i, "")
      .trim(),
  );
  return pk && Lstr.encodeNpub(pk);
};
const linkedNpub = (text: string): string | null =>
  canonicalNpub(U.parseNativeDeepLinkUrl(text)?.text ?? text);
const reportOpened = ({ link, source }: PendingInboundLink): void => {
  if (!Ins.getInspectorEmissionEnabled()) return;
  const kind = LMisc.inboundLinkKind(link);
  Ins.reportAppLog({
    tag: "links.inboundOpened",
    summary: `Opened a ${kind} link from a ${source}`,
    payload: { kind, source },
  });
};
const turns = new Map<string, () => void>();
const endTurn = (npub: string | null): void => {
  if (!npub) return;
  turns.get(npub)?.();
  turns.delete(npub);
};
const noop = () => {};
const sharedProfileSource = (
  hydrated: boolean,
): RCon.SharedProfileLinkSource => ({
  readPending: () => null,
  savePending: noop,
  clearPending: noop,
  subscribe: (accept) => {
    if (!hydrated) return noop;
    const take = () => {
      const entry = inboundLinks.take(isSharedProfile);
      if (entry?.link._tag !== "SharedProfile") return;
      const { npub } = entry.link;
      const key = canonicalNpub(npub);
      inboundLinks.handleInTurn(
        () =>
          new Promise<void>((resolve) => {
            if (key === null) resolve();
            else turns.set(key, resolve);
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
  const { t } = R.useTranslation();
  const tabsAtBottom = Nav.useTabsAtBottom();
  const { push } = Nav.useNavigate();
  const scan = useAtomValue(scanCommandsAtom);
  const salt = useAtomValue(Nav.deviceSaltAtom);
  const navigation = useWalletNavigation();
  const walletReady = useLinkshuCommands() !== null;
  const hydrated = R.useAccountHydrated();
  const awaiting = R.useAwaitingFirstHydration();
  const toAdopt = R.useSyncedNostrIdentityToAdopt(
    SS.sessionSecrets(useAtomValue(SS.sessionAtom))?.nsec ?? "",
  );
  const siteLoginReady = (hydrated || !awaiting) && toAdopt === null;
  const contactsLoaded = useAtomValue(SCon.contactsLoadedAtom);
  const contactsRepo = R.useContactsRepository();
  const currentNpub = useAtomValue(SS.currentNpubAtom);
  const setStatus = R.useSetStatus();
  const saveNpub = RCon.useSaveNpubContact();
  const openNotif = useOpenNotification();
  React.useEffect(() => listenForSystemLinks(), []);
  React.useEffect(() => {
    if (!scan || !walletReady || !contactsLoaded) return;
    const openRoute = (route: string) => {
      const path = Nav.legacyHashRedirect(
        `https://linky.invalid/#${route}`,
        salt,
      )?.slice(1);
      if (path === undefined) return;
      if (Nav.isTab(path)) Nav.openTab(path, tabsAtBottom);
      else router.navigate(`/${path}`);
    };
    const handle = async (entry: PendingInboundLink) => {
      reportOpened(entry);
      const { link } = entry;
      if (link._tag === "Text") {
        const npub = linkedNpub(link.text);
        if (npub && npub !== U.normalizeNpubIdentifier(currentNpub ?? "")) {
          const stored = await Effect.runPromise(contactsRepo.all);
          if (inboundLinks.isClosed()) return;
          const existing = stored.find(
            (c) => U.normalizeNpubIdentifier(c.npub ?? "") === npub,
          );
          if (existing) {
            setStatus(t("contactExists"));
            scan.read().closeScan();
            return navigation.openScanned({
              route: "contact",
              id: existing.id,
            });
          }
        }
        await scan.read().handleScannedText(link.text);
      } else if (link._tag === "Destination") {
        navigation.openScanned(link.destination);
      } else if (link._tag === "Route") {
        openRoute(link.route);
      } else if (link._tag === "NotificationOpen") {
        const opened = await openNotif(link.detail);
        const tab =
          LChat.readNotificationOpenRoute(link.detail) === "#wallet"
            ? "wallet"
            : "contacts";
        if (Ins.getInspectorEmissionEnabled()) {
          const target = opened ?? tab;
          Ins.reportAppLog({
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
          !isSharedProfile(l) && (isSiteLogin(l) ? siteLoginReady : hydrated),
      );
      if (!entry) return;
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
    hydrated,
    contactsLoaded,
    contactsRepo,
    currentNpub,
    navigation,
    openNotif,
    salt,
    scan,
    setStatus,
    siteLoginReady,
    t,
    tabsAtBottom,
    walletReady,
  ]);
  const contacts = useAtomValue(SCon.contactsAtom);
  const saving = React.useRef(new Set<string>());
  React.useEffect(() => {
    for (const c of contacts) {
      const npub = canonicalNpub(c.npub ?? "");
      if (npub && saving.current.delete(npub)) endTurn(npub);
    }
  }, [contacts]);
  RCon.useSharedProfileLink({
    accountHydrated: hydrated,
    contacts,
    contactsRepository: contactsRepo,
    currentNpub,
    openChat: React.useCallback(
      (id: ContactId) => {
        if (!inboundLinks.isClosed()) push({ kind: "chat", id });
        endTurn(canonicalNpub(contacts.find((c) => c.id === id)?.npub ?? ""));
      },
      [contacts, push],
    ),
    openProfile: React.useCallback(() => {
      if (!inboundLinks.isClosed()) Nav.openTab("profile", tabsAtBottom);
      endTurn(canonicalNpub(currentNpub ?? ""));
    }, [currentNpub, tabsAtBottom]),
    saveNpubContact: React.useCallback(
      (npub: string) => {
        const key = canonicalNpub(npub);
        const saved = inboundLinks.isClosed()
          ? null
          : saveNpub(npub, () => {
              if (key) saving.current.delete(key);
              endTurn(key);
            });
        if (!saved) endTurn(key);
        else if (saved.created && key) saving.current.add(key);
        return saved;
      },
      [saveNpub],
    ),
    setChatDraftOf: useSetChatDraftOf(),
    source: React.useMemo(() => sharedProfileSource(hydrated), [hydrated]),
    t,
  });
  return null;
}
