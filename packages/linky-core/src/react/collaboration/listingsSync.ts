import {
  type ListingsUpdated,
  type Pubkey,
  type RelayUrl,
} from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  listingsWatchAtom,
  listingsWatchHandlerAtom,
  RegistryContext,
  useAtomMount,
  useAtomSet,
  useAtomSuspense,
  useAtomValue,
  useLinkstrCommands,
  watchedListingsAtom,
} from "@linky-fit/linkstr-react";
import {
  listingKeysOf,
  normalizePeerListings,
  type ContactRecord,
  type PeerListingsRepository,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import React from "react";
import {
  trustedMintsAtom,
  mintTrustLoadedAtom,
} from "../../state/wallet/mintTrust";
import {
  discoverableMint,
  localMintDiscoveryAtom,
} from "../../state/wallet/mintRatings";
import { reportAppLog } from "../../inspector/appLog";
import { useMintSharing } from "../wallet/useMintTrust";
import { usePublishWhenChanged } from "./usePublishWhenChanged";
import {
  SYNC_WAIT_NOTICE_MS,
  useAccountHydrated,
  useLinkyStore,
  useListingsRepository,
  useLoadedSetting,
  useScopeRows,
  useSettingsRepository,
} from "../useLinksync";
import { ownProxyPaymentCurrencies } from "../profile/useProxyPaymentCurrencies";
import { usePushToast, useTranslation } from "../shell";
import { useProxyPaymentCurrenciesMigration } from "../profile/useProxyPaymentCurrenciesMigration";
import {
  buildListingsDraft,
  hasGroupWithoutMembers,
  listingsRecipients,
  type ListingsRecipient,
} from "../../lib/listingAudience";
import {
  automaticallyHiddenAtom,
  ownReportsAtom,
} from "../../state/contacts/reports";
import { blockListAtom } from "../../state/contacts/blockList";
import {
  forgetLegacyPeerListings,
  loadLegacyPeerListings,
  peerListingsAtom,
  peerListingsOfRecords,
  peerListingsStoredReadAtom,
  peerListingsToStore,
  storeListingsReach,
  storePeerListings,
  type PeerListings,
  withNewerPeerListings,
  withStoredPeerListings,
} from "../../state/contacts/listings";
import { myProfileAtom } from "../../state/contacts/profiles";
import { platformAtom } from "../../state/platform";
import {
  hiddenListingsRepositoryAtom,
  peerListingsRepositoryAtom,
} from "../../state/session/store";

export const PUBLISHED_STORAGE_PREFIX = "linky.listings.published.v1.";
const noRelays: ReadonlyArray<RelayUrl> = [];
const NO_ROWS: ReadonlyArray<never> = [];

/** Those of the contact rows who get a key slot in the user's listings document. */
export const useRecipientsOf = (
  rows: ReadonlyArray<ContactRecord> | undefined,
  ownPubkey: Pubkey | null,
): ReadonlyArray<ListingsRecipient> => {
  const blockList = useAtomValue(blockListAtom);
  return React.useMemo(
    () => listingsRecipients(rows ?? NO_ROWS, blockList, ownPubkey),
    [blockList, ownPubkey, rows],
  );
};

const usePeerListingsRepository = (): PeerListingsRepository =>
  useAtomSuspense(peerListingsRepositoryAtom).value;

/**
 * Keeps the contacts' documents in the synced `peerListings` table, so every
 * device shows the last one any of them read while relays do not: stored
 * documents seed the atom and documents newer than their stored copy are
 * written once the scope is complete: written earlier, one could end up above
 * a newer document a retired shard still brings. Returns whether the atom holds the
 * stored documents, so what reads the atom sees them, and whether those are
 * the complete scope's.
 */
export const usePeerListingsStore = (
  ownPubkey: Pubkey,
): {
  readonly read: boolean;
  readonly complete: boolean;
  readonly isCurrent: () => Promise<boolean>;
} => {
  const kv = useAtomValue(platformAtom).kv;
  const store = useLinkyStore();
  const repository = usePeerListingsRepository();
  const {
    rows: loadedRows,
    complete,
    isCurrent,
  } = useScopeRows("peerListings", repository);
  const rows = loadedRows ?? NO_ROWS;
  const records = React.useMemo(
    () =>
      rows.flatMap((row) => {
        const record = normalizePeerListings(row);
        return record === null ? [] : [record];
      }),
    [rows],
  );
  const stored = React.useMemo(
    () => peerListingsOfRecords(records, ownPubkey),
    [ownPubkey, records],
  );
  const peerListings = useAtomValue(peerListingsAtom);
  const setPeerListings = useAtomSet(peerListingsAtom);
  const setStoredRead = useAtomSet(peerListingsStoredReadAtom);

  React.useEffect(() => {
    setPeerListings(loadLegacyPeerListings(kv, ownPubkey) ?? {});
    return () => {
      setPeerListings({});
      setStoredRead(false);
    };
  }, [kv, ownPubkey, setPeerListings, setStoredRead]);

  React.useEffect(() => {
    setPeerListings((current) =>
      withStoredPeerListings(current, stored, kv, ownPubkey),
    );
  }, [kv, ownPubkey, setPeerListings, stored]);

  const holdsStored =
    loadedRows !== undefined &&
    withNewerPeerListings(peerListings, stored, { takeEqual: false }) ===
      peerListings;
  // Stays set while a newer stored document is merged, so an open listing does not fall back to loading.
  React.useEffect(() => {
    if (holdsStored) setStoredRead(true);
  }, [holdsStored, kv, ownPubkey, setStoredRead]);

  const writingRef = React.useRef(false);
  const changedWhileWritingRef = React.useRef(false);
  const timedOutVersions = React.useRef(new WeakSet<PeerListings>());
  const [rounds, setRounds] = React.useState(0);
  React.useEffect(() => {
    if (!complete) return;
    changedWhileWritingRef.current = writingRef.current;
    if (writingRef.current) return;
    const writes = peerListingsToStore(peerListings, records, ownPubkey);
    if (writes.length === 0) {
      // Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
      forgetLegacyPeerListings(kv, ownPubkey);
      return;
    }
    const pending = writes.filter(
      ({ author }) => !timedOutVersions.current.has(peerListings[author]!),
    );
    if (!pending.length) return;
    writingRef.current = true;
    void Effect.runPromise(
      storePeerListings(pending, {
        repository,
        complete: store.complete("peerListings"),
      }),
    ).then((notStored) => {
      writingRef.current = false;
      for (const { author, timedOut } of notStored)
        if (timedOut) timedOutVersions.current.add(peerListings[author]!);
      if (changedWhileWritingRef.current) setRounds((count) => count + 1);
      const [first] = notStored;
      if (first === undefined) return;
      reportAppLog({
        tag: "listings.storeFailed",
        summary: `Storing contacts' listings failed: ${first.error}`,
        payload: { authors: notStored.map(({ author }) => author) },
      });
    });
  }, [
    complete,
    kv,
    ownPubkey,
    peerListings,
    records,
    repository,
    rounds,
    store,
  ]);
  return { read: holdsStored, complete, isCurrent };
};

/** Follows the recipients' listings events into the atom, newest per author, once it holds the stored documents. */
export const useListingsWatch = (
  ownPubkey: Pubkey,
  recipients: ReadonlyArray<ListingsRecipient>,
): void => {
  const registry = React.useContext(RegistryContext);
  const kv = useAtomValue(platformAtom).kv;
  const storedRead = useAtomValue(peerListingsStoredReadAtom);
  const setPeerListings = useAtomSet(peerListingsAtom);
  const setWatched = useAtomSet(watchedListingsAtom);
  const setHandler = useAtomSet(listingsWatchHandlerAtom);
  useAtomMount(listingsWatchAtom);

  React.useEffect(() => {
    const onEvent = (fact: ListingsUpdated) => {
      storeListingsReach(kv, ownPubkey, fact.pubkey, fact);
      setPeerListings((current) =>
        withNewerPeerListings(
          current,
          {
            [fact.pubkey]: {
              document: fact.document,
              updatedAt: fact.updatedAt,
              reachesReader: fact.reachesReader,
            },
          },
          { takeEqual: true },
        ),
      );
      reportAppLog({
        tag: "listings.received",
        summary: `Listings from ${fact.pubkey.slice(0, 8)}: ${fact.document.listings.length}, cash ${fact.document.cash ?? "none"}`,
        payload: {
          pubkey: fact.pubkey,
          cash: fact.document.cash,
          listings: fact.document.listings.length,
          proxyPaymentCurrencies: fact.document.proxyPaymentCurrencies ?? null,
          trustedMints: fact.document.trustedMints?.length ?? 0,
          updatedAt: fact.updatedAt,
          reachesReader: fact.reachesReader,
        },
      });
    };
    setHandler({
      onEvent,
      // A stored copy another device read lacks `reachesReader`; allow one equal-timestamp
      // relay event to fill it, while skipping strictly older or already-observed ones.
      knownUpdatedAt: (pubkey) => {
        const entry = registry.get(peerListingsAtom)[pubkey];
        if (!entry) return undefined;
        return entry.reachesReader !== undefined
          ? entry.updatedAt
          : entry.updatedAt - 1;
      },
    });
    return () => setHandler(null);
  }, [kv, ownPubkey, registry, setHandler, setPeerListings]);

  // The atom ignores an equal list, so a contact edit that keeps the pubkeys does not subscribe again.
  React.useEffect(() => {
    setWatched(storedRead ? recipients.map(({ pubkey }) => pubkey) : []);
  }, [recipients, setWatched, storedRead]);
  React.useEffect(() => () => setWatched([]), [setWatched]);
};

/** The own proxy payment currencies as the document names them: none until the setting is set or carried over from the status. */
const useDocumentProxyPaymentCurrencies = () => {
  const loaded = useLoadedSetting("proxyPaymentCurrencies");
  const setting = loaded ?? null;
  const settingsRepository = useSettingsRepository();
  useProxyPaymentCurrenciesMigration({
    setting: loaded,
    status: useAtomValue(myProfileAtom, (my) => my.status),
    settingsRepository,
    hydrated: useAccountHydrated(),
  });
  const currencies = React.useMemo(
    () => (setting === null ? null : ownProxyPaymentCurrencies(setting, null)),
    [setting],
  );
  return { currencies, read: loaded !== undefined };
};

/**
 * Publishes the user's listings document whenever its content or recipients
 * change, while `active`. It waits until the listings, settings and hides it
 * reads have answered and the contacts scope is complete, since a retired
 * shard can still bring a contact's removal from a group; `read` and
 * `complete` say the same of what the caller passes in, and `contactsCurrent`
 * and `peersCurrent` whether its rows are still the stored ones. A change that waits
 * long for a scope is told to the user.
 */
export const useListingsPublisher = (
  ownPubkey: Pubkey,
  recipients: ReadonlyArray<ListingsRecipient>,
  {
    active,
    read,
    complete,
    contactsCurrent,
    peersCurrent,
    subscribeAppHidden,
  }: {
    readonly active: boolean;
    readonly read: boolean;
    readonly complete: boolean;
    readonly contactsCurrent: () => Promise<boolean>;
    readonly peersCurrent: () => Promise<boolean>;
    readonly subscribeAppHidden: (listener: () => void) => () => void;
  },
): void => {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const {
    rows: loadedRecords,
    complete: recordsComplete,
    isCurrent: recordsCurrent,
  } = useScopeRows("contacts", useListingsRepository());
  const loadedCash = useLoadedSetting("cashIntent");
  const proxyPaymentCurrencies = useDocumentProxyPaymentCurrencies();
  const peerDocuments = useAtomValue(peerListingsAtom);
  const { sharing: share } = useMintSharing();
  const trusted = useAtomValue(trustedMintsAtom);
  const trustRead = useAtomValue(mintTrustLoadedAtom);
  const local = useAtomValue(localMintDiscoveryAtom);
  const loadedPassOn = useLoadedSetting("passOnListings");
  const {
    rows: hiddenRows,
    complete: hiddenComplete,
    isCurrent: hiddenCurrent,
  } = useScopeRows(
    "contacts",
    useAtomSuspense(hiddenListingsRepositoryAtom).value,
  );
  // The draft takes the values an absent setting means, so a read that finds it absent leaves the draft as it was.
  const records = loadedRecords ?? NO_ROWS;
  const cash = loadedCash ?? null;
  // Unset is on.
  const passOn = loadedPassOn ?? true;
  const reports = useAtomValue(ownReportsAtom);
  const autoHidden = useAtomValue(automaticallyHiddenAtom);
  const hidden = React.useMemo(
    () => new Set([...listingKeysOf(hiddenRows ?? NO_ROWS), ...autoHidden]),
    [hiddenRows, autoHidden],
  );
  const draft = React.useMemo(
    () =>
      buildListingsDraft({
        ...(reports ? { reports } : {}),
        records,
        cash,
        trustedMints: share
          ? trusted
              .filter((mint) => discoverableMint(mint, true, local))
              .sort()
              .slice(0, 100)
          : [],
        proxyPaymentCurrencies: proxyPaymentCurrencies.currencies,
        recipients,
        peerDocuments,
        passOn,
        hidden,
      }),
    [
      cash,
      reports,
      hidden,
      passOn,
      share,
      trusted,
      local,
      peerDocuments,
      proxyPaymentCurrencies.currencies,
      recipients,
      records,
    ],
  );
  const groupWithoutMembers = React.useMemo(
    () => hasGroupWithoutMembers(records, recipients),
    [recipients, records],
  );
  const inputsRead =
    read &&
    loadedRecords !== undefined &&
    loadedCash !== undefined &&
    proxyPaymentCurrencies.read &&
    share !== undefined &&
    (!share || trustRead) &&
    loadedPassOn !== undefined &&
    reports !== undefined &&
    hiddenRows !== undefined;
  usePublishWhenChanged({
    kv: useAtomValue(platformAtom).kv,
    storageKey: PUBLISHED_STORAGE_PREFIX + ownPubkey,
    read: inputsRead,
    active,
    complete: complete && recordsComplete && hiddenComplete,
    isCurrent: React.useCallback(
      async () =>
        // Contacts last: a removal that arrives during the other read still counts.
        (await peersCurrent()) &&
        (
          await Promise.all([
            contactsCurrent(),
            recordsCurrent(),
            hiddenCurrent(),
          ])
        ).every(Boolean),
      [contactsCurrent, hiddenCurrent, peersCurrent, recordsCurrent],
    ),
    groupWithoutMembers,
    onHeld: React.useCallback(() => {
      pushToast(t("listingsWaitForContacts"));
      reportAppLog({
        tag: "listings.publishHeld",
        summary: "Listings wait for contacts data that has not synced yet",
        payload: { waitedMs: SYNC_WAIT_NOTICE_MS },
      });
    }, [pushToast, t]),
    draft,
    relays: useAtomValue(linkstrConfigAtom)?.writeRelays ?? noRelays,
    publish: useLinkstrCommands().publishListings,
    subscribeAppHidden,
  });
};
