import {
  identityFromNsec,
  type NostrSecretKey,
  type Pubkey,
} from "@linky-fit/linkstr";
import type { ContactId } from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import {
  beaconContactsFrom,
  beaconKeyTableFor,
  type BeaconContact,
} from "../../lib/beaconContacts";
import { NO_BEACON_PEERS, type BeaconStore } from "../../lib/beaconStore";
import { beaconTradeOfCashIntent } from "../../lib/beaconSettings";
import { blockListAtom } from "../../state/contacts/blockList";
import { platformAtom } from "../../state/platform";
import { useCashIntent } from "../collaboration/useCashIntent";
import {
  useContactRows,
  useConversationRows,
  useMessageRows,
} from "../useLinksync";
import { makeBeaconHooks } from "./useBeacon";

const KEY_TABLE_DEBOUNCE_MS = 500;

const useBeaconContacts = (
  ownPubkey: Pubkey | null,
): ReadonlyArray<BeaconContact> => {
  const rows = useContactRows();
  const blockList = useAtomValue(blockListAtom);
  return React.useMemo(
    () => beaconContactsFrom(rows, blockList, ownPubkey),
    [blockList, ownPubkey, rows],
  );
};

/** How the beacon relates to the shell's React tree. */
export interface BeaconControllerOptions {
  /**
   * The beacon keeps running, with its key table, when the tree unmounts: a
   * phone app's tree goes whenever Android destroys its activity. Without it
   * an unmount stops the beacon, as the Vite app expects.
   */
  readonly keepRunningOnUnmount?: boolean;
}

/** What the key table derives from while the beacon runs; null while it is off. */
export interface BeaconKeyTableSource {
  readonly contacts: ReadonlyArray<BeaconContact>;
  readonly secretKey: NostrSecretKey;
}

/** Derives the key table while mounted; recently messaged contacts get the lowest priority, so native advertises them first. */
export const useBeaconKeyTable = (
  store: BeaconStore,
  { contacts, secretKey }: BeaconKeyTableSource,
  { keepRunningOnUnmount = false }: BeaconControllerOptions = {},
): void => {
  const messages = useMessageRows();
  const conversations = useConversationRows();
  const { kv } = useAtomValue(platformAtom);

  React.useEffect(() => {
    const timeout = setTimeout(() => {
      store.setBeaconKeyTable(
        beaconKeyTableFor(kv, secretKey, contacts, conversations, messages),
      );
    }, KEY_TABLE_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [contacts, conversations, kv, messages, secretKey, store]);

  React.useEffect(
    () => () => {
      if (!keepRunningOnUnmount) store.setBeaconKeyTable(null);
    },
    [keepRunningOnUnmount, store],
  );
};

const usePendingOpenConversation = (
  store: BeaconStore,
  contacts: ReadonlyArray<BeaconContact>,
  openChat: (contactId: ContactId) => void,
): void => {
  const pendingOpen = React.useSyncExternalStore(
    store.subscribeBeacon,
    () => store.getBeaconSnapshot().pendingOpen,
  );
  React.useEffect(() => {
    if (!pendingOpen) return;
    const contact = contacts.find(
      ({ pubkey }) => pubkey === pendingOpen.pubkey,
    );
    if (!contact) return;
    if (store.takeBeaconPendingOpen()) openChat(contact.id);
  }, [contacts, openChat, pendingOpen, store]);
};

/**
 * Run once in the signed-in shell: feeds contacts and keys to the beacon
 * store and opens chats from trade notifications. Returns what the key table
 * needs while the beacon is on, so the shell mounts `useBeaconKeyTable` then.
 */
export const useBeaconController = (
  store: BeaconStore,
  currentNsec: string,
  openChat: (contactId: ContactId) => void,
  { keepRunningOnUnmount = false }: BeaconControllerOptions = {},
): BeaconKeyTableSource | null => {
  const { useBeacon, useBeaconSupport } = React.useMemo(
    () => makeBeaconHooks(store),
    [store],
  );
  const identity = React.useMemo(
    () => identityFromNsec(currentNsec),
    [currentNsec],
  );
  const supported = useBeaconSupport();
  const { enabled } = useBeacon();
  const contacts = useBeaconContacts(identity?.pubkey ?? null);
  const blockList = useAtomValue(blockListAtom);
  const { cashIntent } = useCashIntent();

  // The beacon carries the cash intent as its trade: cash offered buys BTC, cash wanted sells it.
  React.useEffect(() => {
    const trade = beaconTradeOfCashIntent(cashIntent);
    if (store.getBeaconSnapshot().trade !== trade) store.setBeaconTrade(trade);
  }, [cashIntent, store]);

  React.useEffect(() => {
    const hidden = new Set(blockList);
    if (identity) hidden.add(identity.pubkey);
    store.setBeaconPeers({
      supported,
      peers: {
        contactIdByPubkey: new Map(
          contacts.map(({ pubkey, id }) => [pubkey, id]),
        ),
        hidden,
      },
      ownPubkey: identity?.pubkey ?? null,
    });
  }, [blockList, contacts, identity, store, supported]);

  React.useEffect(
    () => () => {
      if (keepRunningOnUnmount) return;
      store.setBeaconPeers({
        supported: false,
        peers: NO_BEACON_PEERS,
        ownPubkey: null,
      });
    },
    [keepRunningOnUnmount, store],
  );

  usePendingOpenConversation(store, contacts, openChat);

  const secretKey = identity?.secretKey ?? null;
  return React.useMemo(
    () => (supported && enabled && secretKey ? { contacts, secretKey } : null),
    [contacts, enabled, secretKey, supported],
  );
};
