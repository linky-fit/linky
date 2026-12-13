import * as L from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import { listingKeysOf, normalizePeerListings } from "@linky-fit/linksync";
import { Cause, Effect, Exit } from "effect";
import { useEffect, useMemo, useRef, useState } from "react";
import { reportAppLog } from "../../inspector/appLog";
import * as Aud from "../../lib/listingAudience";
import { listingsPublishFingerprint as fpOf } from "../../lib/listings";
import { runWrite } from "../../lib/storeWrite";
import { blockListAtom } from "../../state/contacts/blockList";
import * as LS from "../../state/contacts/listings";
import { myProfileAtom } from "../../state/contacts/profiles";
import { platformAtom } from "../../state/platform";
import * as Store from "../../state/session/store";
import { nowSeconds } from "../../utils/time";
import { useExclusiveRun, useRegistry } from "../helpers";
import { ownProxyPaymentCurrencies as ownCur } from "../profile/useProxyPaymentCurrencies";
import { useProxyPaymentCurrenciesMigration as useCurMig } from "../profile/useProxyPaymentCurrenciesMigration";
import * as Sync from "../useLinksync";

type Recips = ReadonlyArray<Aud.ListingsRecipient>;
type PubOpts = {
  active?: boolean;
  holdUntilRead?: boolean;
  subscribeAppHidden: (l: () => void) => () => void;
};
type Payload = Parameters<typeof reportAppLog>[0]["payload"];
const NO_R: ReadonlyArray<L.RelayUrl> = [];
const NO_ROWS: ReadonlyArray<never> = [];
const PEERS = LS.peerListingsAtom;
const merge = LS.withNewerPeerListings;
const KEEP = { takeEqual: false };
const useV = LR.useAtomValue;
const useS = LR.useAtomSuspense;
const log = (tag: string, summary: string, payload: Payload) =>
  reportAppLog({ tag, summary, payload });
export const useLoadedListingsRecipients = (own: L.Pubkey | null) => {
  const rows = Sync.useLoadedRows(Sync.useContactsRepository());
  const bl = useV(blockListAtom);
  return useMemo(
    () => rows && Aud.listingsRecipients(rows, bl, own),
    [bl, own, rows],
  );
};
export const usePeerListingsStore = (own: L.Pubkey): boolean => {
  const { kv } = useV(platformAtom);
  const repo = useS(Store.peerListingsRepositoryAtom).value;
  const loaded = Sync.useLoadedRows(repo);
  const { recs, stored } = useMemo(() => {
    const raw = (loaded ?? NO_ROWS).map(normalizePeerListings);
    const recs = raw.filter((r) => r !== null);
    return { recs, stored: LS.peerListingsOfRecords(recs, own) };
  }, [loaded, own]);
  const hyd = Sync.useAccountHydrated();
  const [ps, setPs] = LR.useAtom(PEERS);
  const run = useExclusiveRun();
  useEffect(
    () => (setPs(LS.loadLegacyPeerListings(kv, own) ?? {}), () => setPs({})),
    [kv, own, setPs],
  );
  useEffect(() => setPs((c) => merge(c, stored, KEEP)), [setPs, stored]);
  useEffect(() => {
    if (!hyd) return;
    const ws = LS.peerListingsToStore(ps, recs, own);
    // Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
    if (!ws.length) return LS.forgetLegacyPeerListings(kv, own);
    void run(async () => {
      const r = await runWrite(
        Effect.forEach(ws, repo.record, { discard: true }),
      );
      if (r.ok) return;
      const sum = `Storing contacts' listings failed: ${r.error}`;
      log("listings.storeFailed", sum, { authors: ws.map((w) => w.author) });
    });
  }, [hyd, kv, own, ps, recs, repo, run]);
  return loaded !== undefined && merge(ps, stored, KEEP) === ps;
};
export const useListingsWatch = (recips: Recips): void => {
  const reg = useRegistry();
  LR.useAtomMount(LR.listingsWatchAtom);
  useEffect(() => {
    reg.set(LR.listingsWatchHandlerAtom, {
      onEvent: ({ pubkey, document: d, updatedAt, reachesReader }) => {
        const entry = { [pubkey]: { document: d, updatedAt, reachesReader } };
        reg.update(PEERS, (c) => merge(c, entry, { takeEqual: true }));
        const { cash, proxyPaymentCurrencies = null } = d;
        const listings = d.listings.length;
        const sum = `Listings from ${pubkey.slice(0, 8)}: ${listings}, cash ${cash ?? "none"}`;
        const pl = {
          pubkey,
          cash,
          listings,
          proxyPaymentCurrencies,
          updatedAt,
          reachesReader,
        };
        log("listings.received", sum, pl);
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
  o: PubOpts,
) => {
  const hyd = Sync.useAccountHydrated();
  const recs = Sync.useLoadedRows(Sync.useListingsRepository());
  const cash = Sync.useLoadedSetting("cashIntent");
  const cur = Sync.useLoadedSetting("proxyPaymentCurrencies");
  const passOn = Sync.useLoadedSetting("passOnListings");
  const hid = Sync.useLoadedRows(
    useS(Store.hiddenListingsRepositoryAtom).value,
  );
  const ps = useV(PEERS);
  const { kv } = useV(platformAtom);
  const relays = useV(LR.linkstrConfigAtom)?.writeRelays ?? NO_R;
  const pub = LR.useLinkstrCommands().publishListings;
  const status = useV(myProfileAtom, (m) => m.status);
  const settingsRepository = Sync.useSettingsRepository();
  useCurMig({ setting: cur, status, settingsRepository, hydrated: hyd });
  const d = useMemo(() => {
    const proxyPaymentCurrencies = cur == null ? null : ownCur(cur, null);
    const hidden = listingKeysOf(hid ?? NO_ROWS);
    return Aud.buildListingsDraft({
      records: recs ?? NO_ROWS,
      cash: cash ?? null,
      proxyPaymentCurrencies,
      recipients: recips,
      peerDocuments: ps,
      passOn: passOn ?? true,
      hidden,
    });
  }, [cash, cur, hid, passOn, ps, recips, recs]);
  const read = [recs, cash, cur, passOn, hid].every((v) => v !== undefined);
  const ready =
    hyd && (o.active ?? true) && (read || !(o.holdUntilRead ?? false));
  const onHide = o.subscribeAppHidden;
  const key = `linky.listings.published.v1.${own}`;
  const busy = useRef(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!ready || busy.current) return;
    const refreshPeriod = Math.floor(nowSeconds() / 604_800);
    const fp = fpOf({ draft: d, relays, refreshPeriod });
    const prev = kv.getItem(key);
    const empty = !d.audiences.length && L.isEmptyListingsDocument(d.document);
    if (prev === fp || (prev === null && empty)) return;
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
      const [recipients, audiences] = [d.recipients.length, d.audiences.length];
      const [listings, passedOn] = [ls.length, po?.length ?? 0];
      const tag = ok ? "listings.published" : "listings.publishFailed";
      const sum = ok
        ? `Listings published to ${recipients} contacts`
        : `Listings publish failed: ${Cause.pretty(ex.cause)}`;
      const pl = ok
        ? { cash: c, listings, passedOn, audiences, recipients }
        : { recipients };
      log(tag, sum, pl);
      if (dead) setTick((n) => n + 1);
      else if (!ok) timer = setTimeout(() => void go(), 60_000);
    };
    timer = setTimeout(() => void go(), 1_500);
    const unsub = onHide(() => timer && (clearTimeout(timer), void go()));
    return () => ((dead = true), unsub(), clearTimeout(timer));
  }, [d, key, kv, onHide, pub, ready, relays, tick]);
};
