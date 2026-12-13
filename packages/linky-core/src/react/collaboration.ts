import * as L from "@linky-fit/linkstr";
import type { CashIntent, Pubkey, SharedListing } from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import * as Sync from "@linky-fit/linksync";
import { Cause, Effect, Exit } from "effect";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MessageMentionListing } from "../lib/chat";
import * as Aud from "../lib/contacts";
import * as M from "../lib/migrations";
import { runWrite } from "../lib/misc";
import type { KeyValuePort } from "../platform";
import * as LS from "../state/contacts";
import { attachedListingsAtom } from "../state/messages";
import * as St from "../state/session";
import { type ContactRowLike, isDeletedContact, nowSeconds } from "../utils";
import * as DC from "./contacts";
import * as Misc from "./misc";
import {
  ownProxyPaymentCurrencies as ownCur,
  useProxyPaymentCurrenciesMigration as useCurMig,
} from "./profile";

type Recips = ReadonlyArray<Aud.ListingsRecipient>;
const NO_R: ReadonlyArray<L.RelayUrl> = [];
const NO_ROWS: ReadonlyArray<never> = [];
const PEERS = LS.peerListingsAtom;
const merge = LS.withNewerPeerListings;
const KEEP = { takeEqual: false };
const { useAtomValue: useV, useAtomSuspense: useS } = LR;
export const useLoadedListingsRecipients = (own: L.Pubkey | null) => {
  const rows = Misc.useLoadedRows(Misc.useContactsRepository());
  const bl = useV(LS.blockListAtom);
  return useMemo(
    () => rows && Aud.listingsRecipients(rows, bl, own),
    [bl, own, rows],
  );
};
export const usePeerListingsStore = (own: L.Pubkey): boolean => {
  const { kv } = useV(St.platformAtom);
  const repo = useS(St.peerListingsRepositoryAtom).value;
  const loaded = Misc.useLoadedRows(repo);
  const { recs, stored } = useMemo(() => {
    const recs = (loaded ?? NO_ROWS).flatMap(
      (r) => Sync.normalizePeerListings(r) ?? [],
    );
    return { recs, stored: LS.peerListingsOfRecords(recs, own) };
  }, [loaded, own]);
  const hyd = Misc.useAccountHydrated();
  const [ps, setPs] = LR.useAtom(PEERS);
  const run = Misc.useExclusiveRun();
  useEffect(
    () => (setPs(LS.loadLegacyPeerListings(kv, own) ?? {}), () => setPs({})),
    [kv, own, setPs],
  );
  useEffect(() => setPs((c) => merge(c, stored, KEEP)), [setPs, stored]);
  useEffect(() => {
    if (!hyd) return;
    const ws = LS.peerListingsToStore(ps, recs, own);
    if (!ws.length) return LS.forgetLegacyPeerListings(kv, own);
    void run(async () => {
      const r = await runWrite(
        Effect.forEach(ws, repo.record, { discard: true }),
      );
      if (!r.ok)
        Misc.logApp(
          "listings.storeFailed",
          `Storing contacts' listings failed: ${r.error}`,
          {
            authors: ws.map((w) => w.author),
          },
        );
    });
  }, [hyd, kv, own, ps, recs, repo, run]);
  return loaded !== undefined && merge(ps, stored, KEEP) === ps;
};
export const useListingsWatch = (recips: Recips): void => {
  const reg = Misc.useRegistry();
  LR.useAtomMount(LR.listingsWatchAtom);
  useEffect(() => {
    reg.set(LR.listingsWatchHandlerAtom, {
      onEvent: ({ pubkey, document: d, updatedAt, reachesReader }) => {
        reg.update(PEERS, (c) =>
          merge(
            c,
            { [pubkey]: { document: d, updatedAt, reachesReader } },
            { takeEqual: true },
          ),
        );
        const { cash, proxyPaymentCurrencies = null } = d;
        const listings = d.listings.length;
        Misc.logApp(
          "listings.received",
          `Listings from ${pubkey.slice(0, 8)}: ${listings}, cash ${cash ?? "none"}`,
          {
            pubkey,
            cash,
            listings,
            proxyPaymentCurrencies,
            updatedAt,
            reachesReader,
          },
        );
      },
      // Stored copies lack `reachesReader`; allow one equal-timestamp relay event to fill it.
      knownUpdatedAt: (pk) => {
        const e = reg.get(PEERS)[pk];
        return (
          e && (e.reachesReader !== undefined ? e.updatedAt : e.updatedAt - 1)
        );
      },
    });
    return () => reg.set(LR.listingsWatchHandlerAtom, null);
  }, [reg]);
  useEffect(() => {
    reg.set(
      LR.watchedListingsAtom,
      recips.map((r) => r.pubkey),
    );
    return () => reg.set(LR.watchedListingsAtom, []);
  }, [recips, reg]);
};
export const useListingsPublisher = (
  own: L.Pubkey,
  recips: Recips,
  o: {
    active?: boolean;
    holdUntilRead?: boolean;
    subscribeAppHidden: (l: () => void) => () => void;
  },
) => {
  const hyd = Misc.useAccountHydrated();
  const recs = Misc.useLoadedRows(Misc.useListingsRepository());
  const cash = Misc.useLoadedSetting("cashIntent");
  const cur = Misc.useLoadedSetting("proxyPaymentCurrencies");
  const passOn = Misc.useLoadedSetting("passOnListings");
  const hid = Misc.useLoadedRows(useS(St.hiddenListingsRepositoryAtom).value);
  const ps = useV(PEERS);
  const { kv } = useV(St.platformAtom);
  const relays = useV(LR.linkstrConfigAtom)?.writeRelays ?? NO_R;
  const pub = LR.useLinkstrCommands().publishListings;
  const status = useV(LS.myProfileAtom, (m) => m.status);
  const settingsRepository = Misc.useSettingsRepository();
  useCurMig({ setting: cur, status, settingsRepository, hydrated: hyd });
  const d = useMemo(
    () =>
      Aud.buildListingsDraft({
        records: recs ?? NO_ROWS,
        cash: cash ?? null,
        proxyPaymentCurrencies: cur == null ? null : ownCur(cur, null),
        recipients: recips,
        peerDocuments: ps,
        passOn: passOn ?? true,
        hidden: Sync.listingKeysOf(hid ?? NO_ROWS),
      }),
    [cash, cur, hid, passOn, ps, recips, recs],
  );
  const read = [recs, cash, cur, passOn, hid].every((v) => v !== undefined);
  const ready =
    hyd && (o.active ?? true) && (read || !(o.holdUntilRead ?? false));
  const onHide = o.subscribeAppHidden;
  const key = `linky.listings.published.v1.${own}`;
  const busy = useRef(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!ready || busy.current) return;
    const fp = Aud.listingsPublishFingerprint({
      draft: d,
      relays,
      refreshPeriod: Math.floor(nowSeconds() / 604_800),
    });
    const prev = kv.getItem(key);
    if (
      prev === fp ||
      (prev === null &&
        !d.audiences.length &&
        L.isEmptyListingsDocument(d.document))
    )
      return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dead = false;
    const go = async () => {
      timer = undefined;
      busy.current = true;
      kv.setItem(key, "unsettled");
      const ex = await pub(d);
      busy.current = false;
      const ok = Exit.isSuccess(ex);
      if (ok) kv.setItem(key, fp);
      const { cash: c, listings: ls, passedOn: po } = d.document;
      const recipients = d.recipients.length;
      Misc.logApp(
        ok ? "listings.published" : "listings.publishFailed",
        ok
          ? `Listings published to ${recipients} contacts`
          : `Listings publish failed: ${Cause.pretty(ex.cause)}`,
        ok
          ? {
              cash: c,
              listings: ls.length,
              passedOn: po?.length ?? 0,
              audiences: d.audiences.length,
              recipients,
            }
          : { recipients },
      );
      if (dead) setTick((n) => n + 1);
      else if (!ok) timer = setTimeout(() => void go(), 60_000);
    };
    timer = setTimeout(() => void go(), 1_500);
    const unsub = onHide(() => timer && (clearTimeout(timer), void go()));
    return () => ((dead = true), unsub(), clearTimeout(timer));
  }, [d, key, kv, onHide, pub, ready, relays, tick]);
};
export const useCashIntent = () => {
  const r = Misc.useSettingsRepository();
  return {
    cashIntent: Misc.useSetting("cashIntent"),
    setCashIntent: (v: CashIntent | null) => (
      Misc.logApp(
        "listings.cashIntentSet",
        `Cash intent set to ${v ?? "none"}`,
        { cashIntent: v },
      ),
      runWrite(v === null ? r.remove("cashIntent") : r.set("cashIntent", v))
    ),
  };
};
const LOGS = {
  h1: ["listings.hidden", "Hid someone's listing"],
  h0: ["listings.shown", "Showed someone's listing again"],
  p1: ["listings.pinned", "Pinned someone's listing to the top"],
  p0: ["listings.unpinned", "Unpinned someone's listing"],
} as const;
const useKeys = (r: Parameters<typeof Sync.listingKeysOf>[0]) =>
  useMemo(() => Sync.listingKeysOf(r), [r]);
export const useHiddenListingKeys = (): ReadonlySet<string> =>
  useKeys(useV(LS.hiddenListingRecordsAtom));
export const usePinnedListingKeys = (): ReadonlySet<string> =>
  useKeys(useV(LS.pinnedListingRecordsAtom));
const useSetMark = (hid: boolean) => {
  const h = useS(St.hiddenListingsRepositoryAtom).value;
  const p = useS(St.pinnedListingsRepositoryAtom).value;
  return async (author: Pubkey, listingId: string, on: boolean) => {
    const [main, clr] = hid
      ? [
          h.setHidden(author, listingId, on),
          p.setPinned(author, listingId, false),
        ]
      : [
          p.setPinned(author, listingId, on),
          h.setHidden(author, listingId, false),
        ];
    const r = await runWrite(Effect.andThen(on ? clr : Effect.void, main));
    if (r.ok) {
      const [tag, sum] = LOGS[`${hid ? "h" : "p"}${on ? "1" : "0"}`];
      Misc.logApp(tag, sum, { author, listingId });
    }
    return r;
  };
};
export const useSetListingHidden = () => useSetMark(true);
export const useSetListingPinned = () => useSetMark(false);
export const useSetListingPaused = () => {
  const repo = Misc.useListingsRepository();
  return async (listingId: Sync.ListingId, paused: boolean) => {
    const r = await runWrite(
      repo.update(listingId, { pausedAtSec: paused ? nowSeconds() : null }),
    );
    if (r.ok)
      Misc.logApp(
        paused ? "listings.paused" : "listings.resumed",
        paused ? "Paused a listing" : "Resumed a listing",
        {
          listingId,
        },
      );
    return r;
  };
};
interface Seller {
  readonly contact: ContactRowLike;
  readonly name: string;
  readonly pictureUrl: string | null;
}
interface SharingContact extends Seller {
  readonly pubkey: L.Pubkey;
  readonly cash: "offer" | "want" | null;
  readonly listings: ReadonlyArray<L.Listing>;
}
export interface PeerListing {
  readonly author: L.Pubkey;
  readonly listing: L.Listing;
  readonly seller: Seller | null;
  readonly via: ReadonlyArray<Aud.ListingSource>;
}
const useSharing = () => {
  const cs = DC.useContacts();
  const ps = useV(PEERS);
  const bl = useV(LS.blockListAtom);
  const infoOf = DC.useNpubMessageContactInfo();
  const { lang } = Misc.useTranslation();
  return useMemo(() => {
    const col = new Intl.Collator(lang, DC.SORT_COLLATOR);
    const sellers = new Map<string, Seller>();
    const sh: SharingContact[] = [];
    const srcs: Aud.ListingSource[] = [];
    for (const contact of cs) {
      if (isDeletedContact(contact)) continue;
      const npub = DC.normNpub(contact.npub);
      const pubkey = npub ? L.parsePubkey(npub) : null;
      const info = pubkey && npub ? infoOf(npub) : null;
      if (!pubkey || !info) continue;
      const { displayName: name, pictureUrl } = info;
      const sel: Seller = { contact, name, pictureUrl };
      sellers.set(pubkey, sel);
      const p = bl.includes(pubkey) ? undefined : ps[pubkey];
      if (!p) continue;
      const { updatedAt, document } = p;
      sh.push({
        ...sel,
        pubkey,
        cash: document.cash,
        listings: document.listings,
      });
      srcs.push({
        pubkey,
        name,
        pictureUrl,
        updatedAt,
        document,
        reachesReader: LS.peerListingsReachReader(p),
      });
    }
    const byName = (a: { name: string }, b: { name: string }) =>
      col.compare(a.name, b.name);
    return (sh.sort(byName), srcs.sort(byName), { sellers, sh, srcs, ps, bl });
  }, [bl, cs, infoOf, lang, ps]);
};
export const useAllPeerListings = (): ReadonlyArray<PeerListing> => {
  const { sellers, srcs, bl } = useSharing();
  const own = useV(St.currentPubkeyAtom);
  return useMemo(
    () =>
      Aud.peerListingEntries(srcs, own, new Set(bl)).map((e) => ({
        ...e,
        seller: sellers.get(e.author) ?? null,
      })),
    [bl, own, sellers, srcs],
  );
};
export const usePeerListings = () => {
  const [all, hid, pin] = [
    useAllPeerListings(),
    useHiddenListingKeys(),
    usePinnedListingKeys(),
  ];
  return useMemo(
    () => Aud.partitionPeerListings(all, hid, pin),
    [all, hid, pin],
  );
};
export const useCashContacts = () => {
  const { sh } = useSharing();
  return useMemo(
    () => ({
      offering: sh.filter((c) => c.cash === "offer"),
      wanting: sh.filter((c) => c.cash === "want"),
    }),
    [sh],
  );
};
export const useMentionListings = (
  on: boolean,
): ReadonlyArray<MessageMentionListing> => {
  const own = useV(St.currentPubkeyAtom);
  const recs = Misc.useListingRecords();
  const { sh, ps } = useSharing();
  const hid = useHiddenListingKeys();
  return useMemo(() => {
    if (!on) return [];
    const out: Array<MessageMentionListing & { readonly at: number }> = [];
    const add = (
      at: number,
      authorName: string | null,
      author: L.Pubkey,
      listing: L.Listing,
    ) =>
      out.push({
        at,
        authorName,
        shared: new L.SharedListing({ author, listing }),
      });
    for (const r of own ? recs : []) {
      const l = Aud.listingOfRecord(r);
      if (l && own) add(r.createdAtSec, null, own, l);
    }
    for (const c of sh) {
      const at = ps[c.pubkey]?.updatedAt ?? 0;
      for (const l of [...c.listings].reverse())
        if (!hid.has(Sync.listingKey(c.pubkey, l.id)))
          add(at, c.name, c.pubkey, l);
    }
    return out
      .sort((a, b) => b.at - a.at)
      .map(({ authorName, shared }) => ({ authorName, shared }));
  }, [hid, on, own, ps, recs, sh]);
};
export const useListingPriceText = () => {
  const { lang, t } = Misc.useTranslation();
  const { displayCurrency, fiatRates } = Misc.useDisplayAmounts();
  return (l: L.Listing) =>
    `${Aud.formatListingPrice(l, { displayCurrency, fiatRates, lang }, t)} · ${l.unit}`;
};
export const useHiddenListingsMigration = ({
  contactRows: rows,
  contactsRepository: cRepo,
  hiddenListingsRepository: hRepo,
  hydrated: hyd,
  kv,
}: {
  readonly contactRows: ReadonlyArray<Sync.ContactRecord>;
  readonly contactsRepository: Pick<Sync.ContactsRepository, "update">;
  readonly hiddenListingsRepository: Pick<
    Sync.HiddenListingsRepository,
    "insertIfAbsent"
  >;
  readonly hydrated: boolean;
  readonly kv: KeyValuePort;
}): void => {
  const busy = useRef(false);
  useEffect(() => {
    if (!hyd || busy.current) return;
    const m = M.hiddenListingsToMove(M.readLocalHiddenListings(kv), rows);
    if (!m.moves.length && !m.contactsToClear.length) return;
    busy.current = true;
    const work = Effect.gen(function* () {
      for (const { author: authorPubkey, listingId } of m.moves)
        yield* hRepo.insertIfAbsent({
          id: Sync.hiddenListingIdFor(authorPubkey, listingId),
          authorPubkey,
          listingId,
        });
      for (const id of m.contactsToClear)
        yield* cRepo.update(id, { hiddenListingIdsJson: null });
    });
    void runWrite(work).then((r) => {
      busy.current = false;
      if (!r.ok) return;
      M.forgetLocalHiddenListings(kv);
      Misc.emitMig(
        "HiddenListingsMovedToTable",
        `Moved ${m.moves.length} hidden listings into their own table`,
        { moves: m.moves },
        { contact: [...m.contactsToClear] },
      );
    });
  }, [cRepo, hRepo, hyd, kv, rows]);
};
export const usePassOnListings = () => {
  const r = Misc.useSettingsRepository();
  return {
    passOnListings: Misc.useSetting("passOnListings") ?? true,
    setPassOnListings: (on: boolean) => (
      Misc.logApp(
        "settings.passOnListings",
        `Passing contacts' listings on turned ${on ? "on" : "off"}`,
        {
          passOnListings: on,
        },
      ),
      runWrite(r.set("passOnListings", on))
    ),
  };
};
const attachOne = (id: string, s: SharedListing) => {
  Misc.logApp(
    "listings.attached",
    `Listing attached to a chat: ${s.listing.side}`,
    { listingId: s.listing.id },
    { contact: id, pubkey: s.author },
  );
  return (c: Readonly<Record<string, SharedListing>>) => ({ ...c, [id]: s });
};
export const useAttachedListing = (id: string) => {
  const [m, set] = LR.useAtom(attachedListingsAtom);
  return {
    attached: m[id] ?? null,
    attach: (s: SharedListing) => set(attachOne(id, s)),
    clear: () =>
      set((c) =>
        Object.fromEntries(Object.entries(c).filter(([k]) => k !== id)),
      ),
  };
};
export const useAttachListingToChat = (open: (id: string) => void) => {
  const set = LR.useAtomSet(attachedListingsAtom);
  return (id: string, s: SharedListing) => (set(attachOne(id, s)), open(id));
};
