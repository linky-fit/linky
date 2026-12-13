import * as Lstr from "@linky-fit/linkstr";
import { linkstrCommands } from "@linky-fit/linkstr-react";
import * as Lsync from "@linky-fit/linksync";
import { Effect, Exit, Option, Schema } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import * as LC from "../lib/chat";
import * as LCon from "../lib/contacts";
import { runWrite } from "../lib/misc";
import { mergeBankPaymentOffersIntoLastMessageByContactId } from "../lib/wallet";
import type { KeyValuePort } from "../platform";
import * as C from "../utils";
import * as Msg from "./messages";
import * as Ss from "./session";
import { displayPrefsAtom } from "./shell";

export const blockListAtom = Atom.keepAlive(
  Atom.make((get) => {
    const { kv } = get(Ss.platformAtom);
    get.addFinalizer(
      LCon.subscribeBlockList(kv, () => get.setSelf(LCon.readBlockList(kv))),
    );
    return LCon.readBlockList(kv);
  }),
);
export const unknownNamesAtom = Ss.keep<
  Readonly<Record<string, string | null>>
>({});
export const pendingUnknownContactAddAtom = Ss.keep<{
  readonly sourceContactId: string;
  readonly targetNpub: string;
} | null>(null);
export const pendingContactsGroupAssignmentAtom = Ss.keep<{
  readonly messageId: string;
  readonly savedContactIds: Lsync.ContactId[];
} | null>(null);
const contactsRes = Ss.liveAtom(
  Ss.contactsRepositoryAtom,
  (r) => r,
  "contacts",
);
export const contactsLoadedAtom = Atom.readable((get) =>
  Option.isSome(AsyncResult.value(get(contactsRes))),
);
export const contactRowsAtom = Ss.liveRowsAtom(contactsRes);
export const conversationRowsAtom = Ss.liveTableAtom(
  Ss.conversationsRepositoryAtom,
  "conversations",
);
const withNormName = (r: LC.ContactWithChatState): LC.ContactWithChatState => {
  const name = C.getContactName(r);
  return name === (r.name ?? "")
    ? r
    : { ...r, name: name.length > 0 && name.length <= 1000 ? name : null };
};
export const contactsAtom = Ss.keepRead((get) =>
  C.keepUnchangedRows(
    Ss.selfOf<LC.ContactWithChatState[]>(get),
    LC.joinContactChatState(get(contactRowsAtom), get(conversationRowsAtom))
      .map(withNormName)
      .sort((a, b) =>
        b.createdAt < a.createdAt ? -1 : b.createdAt > a.createdAt ? 1 : 0,
      ),
  ),
);
type ContactGroups = Readonly<{
  groupCounts: ReadonlyMap<string, number>;
  groupNames: string[];
  ungroupedCount: number;
}>;
export const contactGroupsAtom = Ss.keepRead((get): ContactGroups => {
  const counts = new Map<string, number>();
  let ungrouped = 0;
  for (const c of get(contactsAtom)) {
    if (C.isDeletedContact(c)) continue;
    const gs = C.getContactGroups(c);
    if (!gs.length) ungrouped += 1;
    else for (const g of gs) counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  const names = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([n]) => n);
  const prev = Ss.selfOf<ContactGroups>(get);
  return prev !== undefined &&
    prev.ungroupedCount === ungrouped &&
    C.sameItems(prev.groupNames, names) &&
    C.keepUnchangedMap(prev.groupCounts, counts) === prev.groupCounts
    ? prev
    : { groupCounts: counts, groupNames: names, ungroupedCount: ungrouped };
});
export const contactsCommandsAtom = Ss.mapAsync3(
  Ss.contactsRepositoryAtom,
  Ss.conversationsRepositoryAtom,
  Msg.messagesCommandsAtom,
  (contacts, convs, msgs) => {
    const linksOf = (id: Lsync.ContactId) => ({
      contact: id,
      conversation: Lsync.directConversationIdFor(id),
    });
    return {
      deleteContact: async (id: Lsync.ContactId) => {
        const deletedAtSec = Math.ceil(Date.now() / 1e3);
        const out = await runWrite(
          Effect.andThen(
            contacts.archive(id, deletedAtSec),
            Effect.flatMap(convs.ensureDirect(id), (chat) =>
              convs.markSeen(chat.id, deletedAtSec),
            ),
          ),
        );
        if (out.ok)
          Ss.logApp(
            "contacts.deleted",
            "Deleted a contact",
            { deletedAtSec },
            linksOf(id),
          );
        return out;
      },
      restoreContact: async (id: Lsync.ContactId) => {
        const out = await runWrite(contacts.unarchive(id));
        if (!out.ok) return out;
        Ss.logApp(
          "contacts.restored",
          "Restored a deleted contact",
          { contactId: id },
          linksOf(id),
        );
        const unkId = await Effect.runPromise(
          contacts.byId(id).pipe(
            Effect.map((c) => {
              const npub = C.normalizeNpubIdentifier(c?.npub ?? "");
              return npub
                ? LCon.buildUnknownContactId(Lstr.decodeNpub(npub))
                : null;
            }),
            Effect.catchCause((c) =>
              Effect.sync(
                () => (
                  console.warn(
                    "[linky][contacts] restored contact read failed",
                    c,
                  ),
                  null
                ),
              ),
            ),
          ),
        );
        if (unkId) void msgs.reassignContactMessages(unkId, id);
        return out;
      },
    };
  },
);
export interface SavedNpubContact {
  readonly contact: C.ContactRowLike & { readonly id: Lsync.ContactId };
  readonly created: boolean;
  readonly restored: boolean;
  readonly npub: string;
}
export const saveNpubContactAtom = Atom.keepAlive(
  Ss.mapAsync2(
    Ss.contactsRepositoryAtom,
    contactsCommandsAtom,
    (repo, cmds, get) => {
      const pending = new Map<string, SavedNpubContact>();
      get.subscribe(contactsAtom, (cs) => {
        for (const c of cs) {
          const npub = C.normalizeNpubIdentifier(c.npub ?? "");
          if (npub) pending.delete(npub);
        }
      });
      return (
        rawNpub: string,
        onWriteFailed: (error: string) => void,
      ): SavedNpubContact | null => {
        const npub = C.normalizeNpubIdentifier(rawNpub);
        if (!npub) return null;
        const existing = get.registry
          .get(contactsAtom)
          .find((c) => C.normalizeNpubIdentifier(c.npub ?? "") === npub);
        if (existing) {
          const restored = C.isDeletedContact(existing);
          if (restored) void cmds.restoreContact(existing.id);
          return { contact: existing, created: false, restored, npub };
        }
        const hit = pending.get(npub);
        if (hit) return { ...hit, created: false, restored: false };
        const name =
          get.registry.get(unknownNamesAtom)[npub] ??
          LCon.deriveDefaultProfile(
            npub,
            get.registry.get(displayPrefsAtom).lang,
          ).name;
        const row = {
          id: Lsync.createId<"Contact">(),
          name: Ss.trim(name) || C.formatShortNpub(npub),
          npub,
        };
        const saved: SavedNpubContact = {
          contact: row,
          created: true,
          restored: false,
          npub,
        };
        pending.set(npub, saved);
        void runWrite(repo.insert(row)).then((o) => {
          if (!o.ok) {
            pending.delete(npub);
            onWriteFailed(o.error);
          }
        });
        Ss.logApp(
          "contacts.npubSaved",
          "Saved a Nostr contact",
          { npub },
          { contact: row.id },
        );
        return saved;
      };
    },
  ),
);
export interface ContactSuggestionCandidate {
  lnAddress: string;
  name: string;
  npub: string;
  pictureUrl: string | null;
  query: string;
  displayLnAddress: string;
}
export interface ContactFormDraft {
  readonly form: C.ContactFormState;
  readonly editingId: Lsync.ContactId | null;
  readonly initial:
    | (C.ContactFormState & { readonly id: Lsync.ContactId })
    | null;
  readonly saving: boolean;
}
export const makeEmptyContactForm = (): C.ContactFormState => ({
  name: "",
  npub: "",
  lnAddress: "",
  groups: [],
});
export const contactFormAtom = Ss.keep<ContactFormDraft>({
  form: makeEmptyContactForm(),
  editingId: null,
  initial: null,
  saving: false,
});
export const contactNewStepAtom = Ss.keep<C.ContactNewStep>("search");
export const contactNewPrefillAtom = Ss.keep<{
  readonly lnAddress: string;
  readonly npub: string | null;
  readonly suggestedName: string | null;
} | null>(null);
export const recentlyAddedContactIdAtom = Ss.keep<Lsync.ContactId | null>(null);
export const contactSuggestionsAtom = Ss.keep<
  ReadonlyArray<ContactSuggestionCandidate>
>([]);
export const dedupeContactsBusyAtom = Ss.keep(false);
export const contactsSearchAtom = Ss.keep("");
export const activeContactGroupAtom = Ss.keep<string | null>(null);
export const contactsFilterOpenAtom = Ss.keep(false);
export const unreadByContactIdAtom = Ss.keepRead((get) => {
  const lastSeen = new Map<string, number>();
  for (const c of get(contactsAtom)) {
    const [id, sec] = [c.id.trim(), c.chatLastSeenAtSec ?? 0];
    if (id && Number.isFinite(sec) && sec > 0) lastSeen.set(id, sec);
  }
  const visible = [
    ...get(Msg.localMessagesAtom).filter(get(Msg.isShownInChatAtom)),
    ...get(Msg.bankPaymentOfferMessagesAtom),
  ];
  return C.keepUnchangedMap(
    Ss.selfOf<ReadonlyMap<string, number>>(get),
    LC.collectUnreadNewestIncomingByContactId(
      visible,
      lastSeen,
      get(Msg.messagesVisibleSinceSecAtom),
    ),
  );
});
export const lastVisibleMessageByContactIdAtom = Ss.keepRead((get) =>
  mergeBankPaymentOffersIntoLastMessageByContactId(
    get(Msg.messagesByContactAtom).lastMessageByContactId,
    get(Msg.bankPaymentOfferMessagesAtom),
  ),
);
export interface UnknownSender {
  readonly id: string;
  readonly npub: string | null;
  readonly unknownPubkeyHex: string | null;
  readonly profileName: string | null;
}
export const unknownSendersAtom = Ss.keepRead((get): UnknownSender[] => {
  const { messagesByContactId } = get(Msg.messagesByContactAtom);
  const own = LCon.normalizePubkeyHex(get(Ss.currentPubkeyAtom));
  const names = get(unknownNamesAtom);
  const blocked = new Set(get(blockListAtom));
  const out = new Map<string, UnknownSender>();
  for (const [rawId, lastMsg] of get(lastVisibleMessageByContactIdAtom)) {
    const id = rawId.trim();
    if (!id || !LCon.isUnknownContactId(id)) continue;
    let pubkey = LCon.readUnknownContactIdPubkey(id);
    if (!pubkey)
      for (const m of messagesByContactId.get(id) ?? []) {
        const p = LCon.normalizePubkeyHex(m.pubkey);
        if (p && !blocked.has(p) && (!own || own !== p)) {
          pubkey = p;
          break;
        }
      }
    pubkey ??= LCon.normalizePubkeyHex(lastMsg.pubkey) ?? null;
    if (pubkey && (blocked.has(pubkey) || (own && pubkey === own))) continue;
    const npub = pubkey ? Lstr.encodeNpub(Lstr.Pubkey.make(pubkey)) : null;
    out.set(id, {
      id,
      npub,
      unknownPubkeyHex: pubkey,
      profileName: npub ? (names[npub] ?? null) : null,
    });
  }
  return C.keepUnchangedRows(Ss.selfOf<UnknownSender[]>(get), [
    ...out.values(),
  ]);
});
const listingsReadAtom = Ss.liveAtom(Ss.listingsRepositoryAtom, (r) => r);
const peerListingsReadAtom = Ss.liveAtom(
  Ss.peerListingsRepositoryAtom,
  (r) => r,
);
export const listingRecordsAtom = Ss.keepRead(
  (get): ReadonlyArray<Lsync.ListingRecord> | null =>
    Ss.asyncVal(get(listingsReadAtom)),
);
export const peerListingsStoredReadAtom = Atom.readable((get) =>
  Option.isSome(AsyncResult.value(get(peerListingsReadAtom))),
);
export const hiddenListingRecordsAtom = Ss.liveTableAtom(
  Ss.hiddenListingsRepositoryAtom,
);
export const pinnedListingRecordsAtom = Ss.liveTableAtom(
  Ss.pinnedListingsRepositoryAtom,
);
export const PeerListings = Schema.Struct({
  document: Lstr.ListingsDocument,
  updatedAt: Schema.Int,
  reachesReader: Schema.optionalKey(Schema.Boolean),
});
export type PeerListings = typeof PeerListings.Type;
export const peerListingsReachReader = ({
  document,
  reachesReader,
}: PeerListings): boolean =>
  reachesReader ??
  (!Lstr.isEmptyListingsDocument(document) ||
    document.proxyPaymentCurrencies !== undefined);
type PeerListingsByPubkey = Readonly<Record<Lstr.Pubkey, PeerListings>>;
export const peerListingsAtom = Ss.keep<PeerListingsByPubkey>({});
const isPk = Schema.is(Lstr.Pubkey);
export const withNewerPeerListings = (
  cur: PeerListingsByPubkey,
  inc: PeerListingsByPubkey,
  { takeEqual }: { readonly takeEqual: boolean },
): PeerListingsByPubkey => {
  let next: Record<Lstr.Pubkey, PeerListings> | null = null;
  for (const [pk, entry] of Object.entries(inc)) {
    if (!isPk(pk)) continue;
    const known = cur[pk];
    if (
      known &&
      (known.updatedAt > entry.updatedAt ||
        (!takeEqual && known.updatedAt === entry.updatedAt))
    )
      continue;
    (next ??= { ...cur })[pk] = entry;
  }
  return next ?? cur;
};
const DocJson = Schema.fromJsonString(Lstr.ListingsDocument);
const decDoc = Schema.decodeUnknownOption(DocJson);
const encDoc = Schema.encodeSync(DocJson);
export const peerListingsOfRecords = (
  records: readonly Lsync.PeerListingsRecord[],
  reader: Lstr.Pubkey,
): PeerListingsByPubkey => {
  const byAuthor: Record<Lstr.Pubkey, PeerListings> = {};
  for (const r of records) {
    if (r.reader !== reader) continue;
    const doc = decDoc(r.document);
    if (Option.isSome(doc))
      byAuthor[r.author] = { document: doc.value, updatedAt: r.publishedAtSec };
  }
  return byAuthor;
};
export const peerListingsToStore = (
  peers: PeerListingsByPubkey,
  records: readonly Lsync.PeerListingsRecord[],
  reader: Lstr.Pubkey,
): readonly Lsync.PeerListingsRecord[] => {
  const storedAt = new Map(
    records
      .filter((r) => r.reader === reader)
      .map((r) => [r.author, r.publishedAtSec]),
  );
  return Object.entries(peers).flatMap(([author, { document, updatedAt }]) =>
    isPk(author) && updatedAt > 0 && updatedAt > (storedAt.get(author) ?? 0)
      ? [
          {
            reader,
            author,
            document: encDoc(document),
            publishedAtSec: updatedAt,
          },
        ]
      : [],
  );
};
// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
const LEGACY_PREFIX = "linky.listings.peers.v1.";
const decLegacy = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Lstr.Pubkey, PeerListings)),
);
export const loadLegacyPeerListings = (
  kv: KeyValuePort,
  ownPk: Lstr.Pubkey,
): PeerListingsByPubkey | null => {
  const stored = kv.getItem(LEGACY_PREFIX + ownPk);
  return stored === null
    ? null
    : Option.getOrElse(decLegacy(stored), () => ({}));
};
export const forgetLegacyPeerListings = (
  kv: KeyValuePort,
  ownPk: Lstr.Pubkey,
): void => kv.removeItem(LEGACY_PREFIX + ownPk);
const MAX_PUBLISH_ROUNDS = 3;
const logMuteMerge = (
  tag: string,
  summary: string,
  remote: Lstr.FetchedMuteList | null,
  m: ReturnType<typeof LCon.adoptMuteList>,
) =>
  Ss.logApp(
    tag,
    summary,
    {
      listCreatedAt: remote?.createdAt ?? null,
      added: m.added,
      removed: m.removed,
      blocked: m.blockList.length,
      publish: m.publish,
    },
    remote === null ? {} : { wrap: [remote.eventId] },
  );
export const syncMuteListAtom = Ss.keepRead((get) => {
  const { fetchOwnMuteList, publishMuteList } = linkstrCommands(get.registry);
  const { kv } = get(Ss.platformAtom);
  const mergeOnce = async (
    mayPublish: boolean,
  ): Promise<"unknown" | "merged" | "published"> => {
    const fetched = await fetchOwnMuteList();
    if (Exit.isFailure(fetched)) return "unknown";
    const remote = fetched.value;
    const m = LCon.adoptMuteList(kv, remote);
    logMuteMerge(
      "blockList.muteListMerged",
      `Mute list merged: ${m.added.length} blocked, ${m.removed.length} unblocked${m.publish ? ", republishing" : ""}`,
      remote,
      m,
    );
    if (!m.publish || !mayPublish) return "merged";
    const pub = await publishMuteList(m.blockList, {
      changes: LCon.toMuteListChanges(m.changes),
      ...(remote !== null && { replaces: remote.createdAt }),
    });
    return Exit.isSuccess(pub) ? "published" : "merged";
  };
  const sync = async (): Promise<boolean> => {
    const first = await mergeOnce(true);
    let outcome = first;
    for (let r = 1; outcome === "published" && r <= MAX_PUBLISH_ROUNDS; r += 1)
      outcome = await mergeOnce(r < MAX_PUBLISH_ROUNDS);
    return first !== "unknown";
  };
  let queue: Promise<boolean> = Promise.resolve(false);
  return (): Promise<boolean> => (queue = queue.then(sync));
});
export const mergeWatchedMuteListAtom = Ss.keepRead((get) => {
  const syncMuteList = get(syncMuteListAtom);
  const { kv } = get(Ss.platformAtom);
  return (remote: Lstr.FetchedMuteList): void => {
    const m = LCon.adoptMuteList(kv, remote);
    logMuteMerge(
      "blockList.muteListReceived",
      `Newer mute list received: ${m.added.length} blocked, ${m.removed.length} unblocked${m.publish ? ", syncing" : ""}`,
      remote,
      m,
    );
    if (m.publish) void syncMuteList();
  };
});
export interface ProfileCache {
  readonly metadataByNpub: Readonly<
    Record<string, Lstr.ProfileMetadata | null>
  >;
  readonly pictureByNpub: Readonly<Record<string, string | null>>;
  readonly statusByNpub: Readonly<Record<string, string | null>>;
}
export const profileCacheAtom = Ss.keep<ProfileCache>({
  metadataByNpub: {},
  pictureByNpub: {},
  statusByNpub: {},
});
export const claimedOwnLightningAddressAtom = Ss.keep<string | null>(null);
export const myProfileMetadataAtom = Ss.keep<Lstr.ProfileMetadata | null>(null);
export const myProfileAtom = Ss.keep<{
  readonly name: string | null;
  readonly picture: string | null;
  readonly lnAddress: string | null;
  readonly status: string | null;
}>({ name: null, picture: null, lnAddress: null, status: null });
export const ownedLightningAddressesAtom = Ss.keep<{
  readonly addresses: readonly string[];
  readonly loading: boolean;
}>({ addresses: [], loading: true });
export const effectiveProfileAtom = Atom.readable((get) => {
  const npub = get(Ss.currentNpubAtom);
  const my = get(myProfileAtom);
  const derivedProfile = npub
    ? LCon.deriveDefaultProfile(npub, get(displayPrefsAtom).lang)
    : null;
  const defaultLightningAddress = npub
    ? LCon.deriveDefaultLightningAddress(npub)
    : null;
  return {
    derivedProfile,
    defaultLightningAddress,
    effectiveProfileName: my.name ?? derivedProfile?.name ?? null,
    effectiveProfilePicture: my.picture ?? derivedProfile?.pictureUrl ?? null,
    effectiveMyLightningAddress: my.lnAddress ?? defaultLightningAddress,
  };
});
interface ProfileEditValues {
  readonly lnAddress: string;
  readonly name: string;
  readonly picture: string;
  readonly status: string;
}
export const profileDraftAtom = Ss.keep<
  ProfileEditValues & {
    readonly editing: boolean;
    readonly customPictureUrl: string;
    readonly pictureKind: "custom" | "generated";
    readonly saving: boolean;
    readonly initial: ProfileEditValues | null;
  }
>({
  editing: false,
  name: "",
  lnAddress: "",
  status: "",
  picture: "",
  customPictureUrl: "",
  pictureKind: "generated",
  saving: false,
  initial: null,
});
export const profileStatusSavingAtom = Ss.keep(false);
export const contactsOnboardingHasPaidAtom = Ss.kvFlagAtom(
  C.CONTACTS_ONBOARDING_HAS_PAID_STORAGE_KEY,
);
export const contactsOnboardingHasBackedUpKeysAtom = Ss.kvFlagAtom(
  C.CONTACTS_ONBOARDING_HAS_BACKUPED_KEYS_STORAGE_KEY,
);
export const contactsOnboardingHasSupportedAtom = Ss.kvFlagAtom(
  C.CONTACTS_ONBOARDING_HAS_SUPPORTED_STORAGE_KEY,
);
export const hasLinkyNameAtom = Atom.readable((get) =>
  get(ownedLightningAddressesAtom).addresses.some((a) =>
    a.toLowerCase().endsWith("@linky.fit"),
  ),
);
export const hasContactGroupsAtom = Atom.readable(
  (get) => get(contactGroupsAtom).groupNames.length > 0,
);
export const hasProxyPaymentSetupAtom = Atom.readable(
  (get) =>
    LCon.parseProfileGeneralStatus(get(myProfileAtom).status).currencies
      .length > 0 || get(Msg.bankPaymentOfferMessagesAtom).length > 0,
);
export const contactsOnboardingHasSentMessageAtom = Atom.readable((get) =>
  get(Msg.messagesByContactAtom).recentMessages.some(
    (m) => m.direction === "out",
  ),
);
export const hasListingsAtom = Atom.readable(
  (get) => (get(listingRecordsAtom)?.length ?? 0) > 0,
);
export const PendingOwnAddressClaim = Schema.Union([
  Schema.Struct({
    phase: Schema.Literal("claiming"),
    username: Schema.String,
    lightningAddress: Schema.String,
    paymentToken: Schema.String,
    invoice: Schema.String,
    refusal: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    phase: Schema.Literal("named"),
    username: Schema.String,
    lightningAddress: Schema.String,
  }),
]);
export type PendingOwnAddressClaim = typeof PendingOwnAddressClaim.Type;
const KEY_PREFIX = "linky.ownLightningAddressClaim.v1";
const keyOf = (npub: string) => `${KEY_PREFIX}.${npub}`;
export const readPendingOwnAddressClaim = (
  kv: KeyValuePort,
  npub: string,
): PendingOwnAddressClaim | null =>
  C.readKvJson(kv, keyOf(npub), Schema.NullOr(PendingOwnAddressClaim), null);
export const writePendingOwnAddressClaim = (
  kv: KeyValuePort,
  npub: string,
  claim: PendingOwnAddressClaim | null,
): boolean => {
  if (claim === null) return (kv.removeItem(keyOf(npub)), true);
  const json = JSON.stringify(claim);
  return kv.trySetItem(keyOf(npub), json) && kv.getItem(keyOf(npub)) === json;
};
export const readAllPendingOwnAddressClaims = (kv: KeyValuePort) =>
  kv.keys().flatMap((key) => {
    if (!key.startsWith(`${KEY_PREFIX}.`)) return [];
    const npub = key.slice(KEY_PREFIX.length + 1);
    const claim = readPendingOwnAddressClaim(kv, npub);
    return claim === null ? [] : [{ npub, claim }];
  });
export const pendingOwnAddressClaimAtom = Atom.family((npub: string) =>
  Atom.keepAlive(
    Atom.writable(
      (get) => {
        const { kv } = get(Ss.platformAtom);
        const stop = kv.onChangedElsewhere?.(keyOf(npub), () =>
          get.setSelf(readPendingOwnAddressClaim(kv, npub)),
        );
        if (stop) get.addFinalizer(stop);
        return Option.getOrElse(get.self<PendingOwnAddressClaim | null>(), () =>
          readPendingOwnAddressClaim(kv, npub),
        );
      },
      (ctx, claim: PendingOwnAddressClaim | null) => ctx.setSelf(claim),
    ),
  ),
);
export const ownAddressClaimNudgeAtom = Ss.keep(0);
