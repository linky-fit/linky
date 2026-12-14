import { useAtomValue } from "@linky-fit/linkstr-react";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  relayPreferencesAtom,
  nostrRelayUrlsAtom,
} from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { displayPrefsAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import { useEffect, useRef } from "react";
import { writeNotificationContext } from "./notificationContextFile.native";
import { contactNamesOf } from "./pushedNotification";

/** Leaves the names, block list, relays and language a push needs for the code that shows it while the app does not run. */
export const useNotificationContextSync = (): void => {
  const recipientPubkey = useAtomValue(currentPubkeyAtom);
  const contacts = useAtomValue(contactsAtom);
  const blockedPubkeys = useAtomValue(blockListAtom);
  const relays = useAtomValue(nostrRelayUrlsAtom);
  const { dmRelays } = useAtomValue(relayPreferencesAtom);
  const { lang } = useAtomValue(displayPrefsAtom);
  const operatorPubkey =
    useAtomValue(platformAtom).config.onchainOperator?.pubkey ?? null;
  const written = useRef<string | null>(null);

  useEffect(() => {
    if (recipientPubkey === null) return;
    const context = {
      recipientPubkey,
      readRelays: [...new Set([...(dmRelays ?? []), ...relays])],
      dmRelays,
      language: lang,
      operatorPubkey,
      contactNames: contactNamesOf(contacts),
      blockedPubkeys,
    };
    // Contacts change with every message, their names seldom.
    const serialized = JSON.stringify(context);
    if (serialized === written.current) return;
    written.current = serialized;
    writeNotificationContext(context).catch(() => {
      written.current = null;
    });
  }, [
    recipientPubkey,
    contacts,
    blockedPubkeys,
    dmRelays,
    relays,
    lang,
    operatorPubkey,
  ]);
};
