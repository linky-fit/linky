import { useAtomValue } from "@linky-fit/linkstr-react";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import {
  contactsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import {
  messagesByContactAtom,
  messagesLoadedAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import {
  relayPreferencesAtom,
  nostrRelayUrlsAtom,
} from "@linky-fit/linky-core/state/messages/relays";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { useGroupConversations } from "@linky-fit/linky-core/react/messages/useGroupConversations";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useEffect, useMemo, useRef } from "react";
import { Platform } from "react-native";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { appConfig, blossomServer } from "../platform/config";
import { useAppActive } from "../shell/useAppActive";
import { reportSuggestionFailure, sharing } from "./native.native";
import { shareSuggestionsAtom } from "./preferences";
import {
  iosGroups,
  iosRecipients,
  recentInteractions,
  shareRecipients,
  suggestionsFor,
} from "./recipients";
import { IncomingShare } from "./IncomingShare";

export function ShareSync() {
  const owner = useAtomValue(currentPubkeyAtom);
  const contacts = useAtomValue(contactsAtom);
  const pictures = useNostrPictureByNpub();
  const loaded = useAtomValue(contactsLoadedAtom);
  const messagesLoaded = useAtomValue(messagesLoadedAtom);
  const latest = useAtomValue(
    messagesByContactAtom,
    (value) => value.lastMessageByContactId,
  );
  const relays = useAtomValue(nostrRelayUrlsAtom);
  const { dmRelays } = useAtomValue(relayPreferencesAtom);
  const salt = useAtomValue(deviceSaltAtom);
  const blocked = useAtomValue(blockListAtom);
  const enabled = useAtomValue(shareSuggestionsAtom);
  const active = useAppActive();
  const { t } = useTranslation();
  const recipients = useMemo(
    () =>
      owner ? shareRecipients(contacts, blocked, latest, owner, salt) : [],
    [contacts, blocked, latest, owner, salt],
  );
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (Platform.OS !== "android" || !loaded || !messagesLoaded || !owner)
      return;
    const targets = suggestionsFor(recipients, enabled, nowSeconds());
    const serialized = JSON.stringify(targets);
    if (last.current === serialized) return;
    last.current = serialized;
    void sharing.syncSuggestions(targets).catch(() => {
      last.current = null;
      reportSuggestionFailure();
    });
  }, [recipients, enabled, active, loaded, messagesLoaded, owner]);
  const { groups, nameOf } = useGroupConversations();
  const conversations =
    Platform.OS === "ios" && owner && groups
      ? iosGroups(groups, owner, blocked, nameOf, salt)
      : undefined;
  const context =
    loaded && owner && conversations && (!enabled || messagesLoaded)
      ? JSON.stringify({
          owner,
          relays,
          dmRelays,
          enabled,
          allowInsecureLocalhost:
            appConfig.nostrRelays.allowInsecureLocalhostRelays,
          blossom: blossomServer.url,
          proxy: blossomServer.proxyUrl(),
          contacts: [
            ...iosRecipients(recipients, pictures),
            ...conversations.map(({ recipient }) => recipient),
          ],
          recent: enabled
            ? recentInteractions(
                recipients,
                latest,
                nowSeconds(),
                conversations,
              )
            : undefined,
          labels: {
            title: t("share"),
            groups: t("groupConversations"),
            groupToken: t("groupToken"),
            groupFailed: t("groupFailed"),
            conversations: t("conversations"),
            contacts: t("contactsTitle"),
            edit: t("edit"),
            send: t("send"),
            cancel: t("cancel"),
            failed: t("shareFailed"),
            search: t("search"),
            clear: t("contactsSearchClear"),
            noResult: t("contactSearchNoResult"),
            empty: t("noContactsYet"),
            message: t("chatPlaceholder"),
            remove: t("chatAttachmentRemove"),
            unsupported: t("chatAttachmentUnsupported"),
          },
        })
      : null;
  useEffect(() => {
    if (context !== null) sharing.setContext(context);
  }, [context]);
  return loaded &&
    owner &&
    (Platform.OS === "android" || (active && messagesLoaded)) ? (
    <IncomingShare key={owner} recipients={recipients} suggestions={enabled} />
  ) : null;
}
