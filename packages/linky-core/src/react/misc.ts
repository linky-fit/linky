import * as L from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import * as LS from "@linky-fit/linksync";
import {
  isAwaitingFirstHydration,
  type KeyValueStorage,
} from "@linky-fit/linksync/evolu";
import * as React2 from "@linky-fit/linksync/react";
import { Effect, Exit, Option } from "effect";
import { AsyncResult, type Atom } from "effect/reactivity";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as Index from "../i18n/index";
import * as PC from "../lib/contacts";
import * as LM from "../lib/misc";
import * as CRM from "../state/contacts";
import { messageRowsAtom } from "../state/messages";
import * as S from "../state/session";
import * as DP from "../state/shell";
import * as H from "../state/wallet";
import * as DA from "../utils";

export { emitInspector, logApp } from "../state/session";
export const emitMig = (
  tag: string,
  summary: string,
  payload: unknown,
  links: Record<string, string | string[]> = {},
) =>
  S.emitInspector({ channel: "evolu.migration", tag, summary, links, payload });
export const useDisplayAmounts = () => {
  const { decimalAmountInputEnabled, displayCurrency, lang } = LR.useAtomValue(
    DP.displayPrefsAtom,
  );
  const fiatRates = LR.useAtomValue(DP.fiatRatesAtom);
  return useMemo(() => {
    const o = { displayCurrency, fiatRates, lang };
    const dec =
      displayCurrency === "btc" ||
      (decimalAmountInputEnabled &&
        DA.isFiatDisplayCurrency(displayCurrency) &&
        fiatRates !== null);
    return {
      applyAmountInputKey: (c: string, k: string) =>
        DA.applyAmountInputKey(c, k, o),
      applyAmountInputKeyWithDraft: (c: string, d: string | null, k: string) =>
        DA.applyAmountInputKeyWithDraft(c, d, k, o, dec),
      decimalAmountInputEnabled,
      decimalAmountInputKeyVisible: dec,
      displayCurrency,
      displayUnit: DA.getDisplayUnitLabel(displayCurrency, lang),
      fiatRates,
      formatDisplayedAmountParts: (sat: number) =>
        DA.formatDisplayAmountParts(sat, o),
      formatDisplayedAmountText: (sat: number) =>
        DA.formatDisplayAmountText(sat, o),
    };
  }, [decimalAmountInputEnabled, displayCurrency, fiatRates, lang]);
};
export const useDisplayCurrencyCycle = () => {
  const allowedDisplayCurrencies = LR.useAtomValue(
    DP.allowedDisplayCurrenciesAtom,
  );
  const set = LR.useAtomSet(DP.displayPrefsAtom);
  const cycleDisplayCurrency = useCallback(
    () =>
      set((p) => ({
        ...p,
        displayCurrency: DA.getNextDisplayCurrency(
          p.displayCurrency,
          allowedDisplayCurrencies,
        ),
      })),
    [allowedDisplayCurrencies, set],
  );
  return { allowedDisplayCurrencies, cycleDisplayCurrency };
};
/** Ref that always holds the latest value (updated during render). */
export const useLatest = <T>(value: T): React.RefObject<T> => {
  const ref = useRef(value);
  // eslint-disable-next-line react-hooks/refs -- deliberate latest-value mirror
  ref.current = value;
  return ref;
};
export const useAsyncAtom = <A, E>(
  a: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
) => Option.getOrNull(AsyncResult.value(LR.useAtomValue(a)));
export const useAtomPatch = <T>(a: Atom.Writable<T>) => {
  const set = LR.useAtomSet(a);
  return useCallback((p: Partial<T>) => set((c) => ({ ...c, ...p })), [set]);
};
export const useRegistry = () => React.useContext(LR.RegistryContext);
export const useExclusiveRun = () => {
  const ref = useRef(false);
  return useCallback(async (fn: () => Promise<void>) => {
    if (ref.current) return;
    ref.current = true;
    try {
      await fn();
    } finally {
      ref.current = false;
    }
  }, []);
};
export const useSetNavIntent = <K extends keyof DP.NavIntents>(key: K) => {
  const set = LR.useAtomSet(DP.navIntentsAtom);
  return useCallback(
    (v: DP.NavIntents[K]) =>
      set((c) => (c[key] === v ? c : { ...c, [key]: v })),
    [key, set],
  );
};
export const useReadNavIntent = <K extends keyof DP.NavIntents>(key: K) => {
  const reg = useRegistry();
  return useCallback(
    (): DP.NavIntents[K] => reg.get(DP.navIntentsAtom)[key],
    [key, reg],
  );
};
export const formatErrorStatus = (
  t: Index.Translate,
  err: unknown,
  fb = "unknown",
) => `${t("errorPrefix")}: ${DA.getUnknownErrorMessage(err, fb)}`;
export const useSerialPasses = <O>(
  owner: O | null,
  pass: (owner: O, isCancelled: () => boolean) => Promise<number | null>,
): (() => void) => {
  const passRef = useLatest(pass);
  const kickRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (owner === null) return;
    let [off, run, again] = [false, false, false];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const kick = () => {
      if (off) return;
      if (run) {
        again = true;
        return;
      }
      run = true;
      clearTimeout(timer);
      void (async () => {
        let ms: number | null = null;
        try {
          do {
            again = false;
            ms = await passRef.current(owner, () => off);
          } while (again && !off);
        } finally {
          run = false;
        }
        if (!off && ms !== null) timer = setTimeout(kick, ms);
      })();
    };
    kickRef.current = kick;
    kick();
    return () => {
      off = true;
      clearTimeout(timer);
    };
  }, [owner, passRef]);
  return useCallback(() => kickRef.current(), []);
};
export const useTranslation = (): { lang: Index.Lang; t: Index.Translate } => {
  const lang = LR.useAtomValue(DP.displayPrefsAtom, (p) => p.lang);
  const t = useCallback(
    (key: Index.I18nKey) => Index.translations[lang][key],
    [lang],
  );
  return { lang, t };
};
export const useSetLang = (): ((lang: Index.Lang) => void) => {
  const setPrefs = LR.useAtomSet(DP.displayPrefsAtom);
  return useCallback(
    (lang: Index.Lang) => setPrefs((p) => ({ ...p, lang })),
    [setPrefs],
  );
};
export const useSetStatus = () => LR.useAtomSet(DP.statusAtom);
export const usePushToast = () =>
  LR.useAtomValue(DP.toastCommandsAtom).pushToast;
export const useUi = () => ({
  reg: useRegistry(),
  setStatus: useSetStatus(),
  toast: usePushToast(),
  ...useTranslation(),
});
export const usePaidOverlayCommands = () => {
  const cmds = LR.useAtomValue(DP.paidOverlayCommandsAtom);
  const { t } = useTranslation();
  const showPaidOverlay = useCallback(
    (title?: string, details?: LM.PaidOverlayDetails) =>
      cmds.showPaid(title ?? t("paid"), details ?? null),
    [cmds, t],
  );
  return {
    dismissPaymentSending: cmds.dismissPaymentSending,
    showPaidOverlay,
    showPaymentSending: cmds.showPaymentSending,
  };
};
export const useArmedAction = (onArm?: () => void) => {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 5_000);
    return () => clearTimeout(id);
  }, [armed]);
  const confirm = (action: () => void) => {
    if (!armed) {
      setArmed(true);
      onArm?.();
      return;
    }
    setArmed(false);
    action();
  };
  return { armed, confirm };
};
type SetMap<T> = React.Dispatch<React.SetStateAction<Record<string, T | null>>>;
type Row = DA.ContactRowLike & { id: LS.ContactId };
interface Ctx {
  kv: KeyValueStorage;
  avatarCache: PC.AvatarCache | null;
  contacts: readonly Row[];
  contactsRepository: Pick<LS.ContactsRepository, "update">;
  routeKind: string;
  setNostrMetadataByNpub: SetMap<L.ProfileMetadata>;
  setNostrPictureByNpub: SetMap<string>;
  setNostrStatusByNpub: SetMap<string>;
}
const isForm = (k: string) => k === "contactEdit" || k === "contactNew";
const cacheProfile = (
  kv: KeyValueStorage,
  npub: string,
  p: L.ProfileUpdated | null,
) => {
  if (!p) return null;
  const c = PC.loadCachedProfile(kv, npub);
  if (
    c &&
    (p.updatedAt < c.updatedAt ||
      (p.updatedAt === c.updatedAt &&
        JSON.stringify(p.metadata) === JSON.stringify(c.metadata)))
  )
    return c.metadata;
  PC.saveCachedProfile(kv, npub, p.metadata, p.updatedAt);
  return p.metadata;
};
export const fetchAndCacheProfile = async (
  kv: KeyValueStorage,
  fetchOne: (pk: L.Pubkey) => Promise<Exit.Exit<L.ProfileFetchResult, unknown>>,
  npub: string,
) => {
  const pk = L.decodeNpub(npub);
  if (!pk) return null;
  const ex = await fetchOne(pk);
  return Exit.isFailure(ex) ? null : cacheProfile(kv, npub, ex.value.profile);
};
export const fetchAndCacheProfiles = async (
  kv: KeyValueStorage,
  fetchMany: (
    pks: ReadonlyArray<L.Pubkey>,
  ) => Promise<Exit.Exit<ReadonlyArray<L.ProfileFetchEntry>, unknown>>,
  npubs: ReadonlyArray<string>,
) => {
  const out = new Map<string, L.ProfileMetadata | null>();
  const byPk = new Map<L.Pubkey, string>();
  for (const n of npubs) {
    const pk = L.decodeNpub(n);
    if (pk) byPk.set(pk, n);
    else out.set(n, null);
  }
  if (!byPk.size) return out;
  const ex = await fetchMany([...byPk.keys()]);
  const res = new Map(
    Exit.isSuccess(ex) ? ex.value.map((e) => [e.pubkey, e.profile]) : [],
  );
  for (const [pk, n] of byPk)
    out.set(n, cacheProfile(kv, n, res.get(pk) ?? null));
  return out;
};
const diff = (v: string, cur: string, prev: string, ci = false) => {
  const eq = (a: string, b: string) =>
    ci ? a.toLowerCase() === b.toLowerCase() : a === b;
  if (v && !eq(v, cur) && v.length <= 1000) return v;
  return !v && cur && eq(cur, prev) ? null : undefined;
};
const syncContacts = (
  npub: string,
  meta: L.ProfileMetadata,
  prev: L.ProfileMetadata | null | undefined,
  ctx: Ctx,
  matching?: readonly Row[],
) => {
  if (isForm(ctx.routeKind)) return;
  const rows =
    matching ??
    ctx.contacts.filter(
      (c) => DA.normalizeNpubIdentifier(c.npub ?? "") === npub,
    );
  if (!rows.length) return;
  const [n1, n0] = [
    DA.getBestNostrName(meta) ?? "",
    prev ? (DA.getBestNostrName(prev) ?? "") : "",
  ];
  const [l1, l0] = [
    PC.getContactPublicProfile(npub, meta).lnAddress,
    PC.getContactPublicProfile(npub, prev).lnAddress,
  ];
  for (const c of rows) {
    const name = c.nameSetByUser ? undefined : diff(n1, S.trim(c.name), n0);
    const ln =
      c.lnAddressSetByUser === true
        ? undefined
        : diff(l1, S.trim(c.lnAddress), l0, true);
    const patch = {
      ...(name !== undefined && { name }),
      ...(ln !== undefined && { lnAddress: ln }),
    };
    if (Object.keys(patch).length)
      void LM.runWrite(ctx.contactsRepository.update(c.id, patch)).then(
        (r) =>
          !r.ok &&
          console.warn("[linky][contacts] profile sync write failed", r),
      );
  }
};
const applyEvent = (ev: L.ProfileWatchEvent, ctx: Ctx) => {
  const npub = L.encodeNpub(ev.pubkey);
  if (!npub) return;
  if (ev._tag !== "ProfileUpdated") {
    const c = PC.loadCachedStatus(ctx.kv, npub);
    if (c && ev.updatedAt <= c.updatedAt) return;
    PC.saveCachedStatus(ctx.kv, npub, ev.content, ev.updatedAt);
    return ctx.setNostrStatusByNpub((p) => ({
      ...p,
      [npub]: ev.content || null,
    }));
  }
  const c = PC.loadCachedProfile(ctx.kv, npub);
  if (
    c &&
    cacheProfile(ctx.kv, npub, ev) === c.metadata &&
    ev.updatedAt <= c.updatedAt
  )
    return syncContacts(npub, c.metadata, c.metadata, ctx);
  if (!c) cacheProfile(ctx.kv, npub, ev);
  ctx.setNostrMetadataByNpub((p) => ({ ...p, [npub]: ev.metadata }));
  const url = PC.getProfilePictureUrl(ev.metadata);
  if (url === null) {
    void ctx.avatarCache?.delete(npub);
    ctx.setNostrPictureByNpub((p) => ({ ...p, [npub]: null }));
  } else if (url !== PC.getProfilePictureUrl(c?.metadata)) {
    ctx.setNostrPictureByNpub((p) => ({ ...p, [npub]: url }));
    void ctx.avatarCache
      ?.cache(npub, url)
      .then((b) =>
        b
          ? ctx.setNostrPictureByNpub((p) => ({ ...p, [npub]: b }))
          : void ctx.avatarCache?.delete(npub),
      );
  }
  syncContacts(npub, ev.metadata, c?.metadata, ctx);
};
const mergeMap = <T>(
  set: SetMap<T>,
  rows: ReadonlyArray<readonly [string, T | null]>,
  truthy = false,
) => {
  if (!rows.length) return;
  set((prev) => {
    let next: Record<string, T | null> | null = null;
    for (const [k, v] of rows) {
      if (truthy ? prev[k] : k in prev) continue;
      (next ??= { ...prev })[k] = v;
    }
    return next ?? prev;
  });
};
export const useLinkstrProfileSync = ({
  currentNpub,
  enabled,
  ...ctx
}: Ctx & { currentNpub: string | null; enabled: boolean }) => {
  const setWatched = LR.useAtomSet(LR.watchedProfilesAtom);
  const setHandler = LR.useAtomSet(LR.profileWatchHandlerAtom);
  const { republishOwnProfile } = LR.useLinkstrCommands();
  const writeKey =
    LR.useAtomValue(LR.linkstrConfigAtom)?.writeRelays.join(" ") ?? "";
  LR.useAtomMount(LR.profileWatchAtom);
  useEffect(() => {
    if (enabled && writeKey) void republishOwnProfile();
  }, [enabled, republishOwnProfile, writeKey]);
  const { avatarCache, contacts, kv, routeKind } = ctx;
  const formOpen = isForm(routeKind);
  const ctxRef = useLatest(ctx);
  const watchedKey = useMemo(() => {
    const raw = [...contacts.map((c) => c.npub ?? ""), currentNpub ?? ""];
    return [...new Set(raw.flatMap((x) => DA.normalizeNpubIdentifier(x) ?? []))]
      .sort()
      .join("|");
  }, [contacts, currentNpub]);
  const watched = useMemo(
    () => (watchedKey ? watchedKey.split("|") : []),
    [watchedKey],
  );
  const byPkRef = useRef(new Map<L.Pubkey, string>());
  useEffect(() => {
    if (!enabled) return;
    const m = new Map<L.Pubkey, string>();
    for (const n of watched) {
      const pk = L.decodeNpub(n);
      if (pk !== null) m.set(pk, n);
    }
    byPkRef.current = m;
    setWatched([...m.keys()]);
    return () => setWatched([]);
  }, [enabled, setWatched, watched]);
  useEffect(() => {
    if (!enabled) return;
    setHandler({
      onEvent: (ev) => applyEvent(ev, ctxRef.current),
      knownUpdatedAt: (pk, kind) => {
        const n = byPkRef.current.get(pk) ?? L.encodeNpub(pk);
        if (kind === 0)
          return PC.loadCachedProfile(ctxRef.current.kv, n)?.updatedAt;
        return kind === 30315
          ? PC.loadCachedStatus(ctxRef.current.kv, n)?.updatedAt
          : undefined;
      },
    });
    return () => setHandler(null);
  }, [ctxRef, enabled, setHandler]);
  useEffect(() => {
    if (formOpen) return;
    const byN = new Map<string, Row[]>();
    for (const c of ctxRef.current.contacts) {
      const n = DA.normalizeNpubIdentifier(c.npub ?? "");
      if (!n) continue;
      const list = byN.get(n);
      if (list) list.push(c);
      else byN.set(n, [c]);
    }
    for (const n of watched) {
      const m = byN.get(n);
      const cached = m ? PC.loadCachedProfile(kv, n) : null;
      if (m && cached)
        syncContacts(n, cached.metadata, cached.metadata, ctxRef.current, m);
    }
  }, [ctxRef, formOpen, kv, watched]);
  useEffect(() => {
    let off = false;
    const {
      setNostrMetadataByNpub: setM,
      setNostrPictureByNpub: setP,
      setNostrStatusByNpub: setS,
    } = ctxRef.current;
    const meta: [string, L.ProfileMetadata][] = [];
    const pics: [string, string | null][] = [];
    const statuses: [string, string | null][] = [];
    for (const n of watched) {
      const p = PC.loadCachedProfile(kv, n);
      if (p) {
        meta.push([n, p.metadata]);
        const url = PC.getProfilePictureUrl(p.metadata);
        pics.push([n, url]);
        if (url && avatarCache)
          void avatarCache.load(n).then((b) => {
            if (!off && b)
              setP((prev) => (prev[n] === url ? { ...prev, [n]: b } : prev));
          });
      }
      const s = PC.loadCachedStatus(kv, n);
      if (s) statuses.push([n, s.content || null]);
    }
    mergeMap(setM, meta, true);
    mergeMap(setP, pics);
    mergeMap(setS, statuses);
    return () => void (off = true);
  }, [avatarCache, ctxRef, kv, watched]);
};
const NO_MSGS: ReadonlyArray<LS.MessageRecord> = [];
const NO_LISTS: ReadonlyArray<LS.ListingRecord> = [];
const NO_SUMS: ReadonlyArray<ShardSummary> = [];
const NO_IDS: ReadonlyArray<string> = [];
const SCOPES = Object.keys(LS.linkyScopes).filter((s): s is LS.LinkyScope =>
  Object.hasOwn(LS.linkyScopes, s),
);
const useS = <A, E>(a: Atom.Atom<AsyncResult.AsyncResult<A, E>>) =>
  LR.useAtomSuspense(a).value;
export const useLinkyStore = () => useS(S.linkyStoreAtom);
export const useAppOwnerId = () => useS(S.appOwnerIdAtom);
export const useContactsRepository = () => useS(S.contactsRepositoryAtom);
export const useContactRows = () => LR.useAtomValue(CRM.contactRowsAtom);
export const useConversationsRepository = () =>
  useS(S.conversationsRepositoryAtom);
export const useConversationRows = () =>
  LR.useAtomValue(CRM.conversationRowsAtom);
export const useInboxCursorsRepository = () =>
  useS(S.inboxCursorsRepositoryAtom);
export const useUnknownSendersRepository = () =>
  useS(S.unknownSendersRepositoryAtom);
export const useMessageRows = () => LR.useAtomValue(messageRowsAtom) ?? NO_MSGS;
export const useIdentityRepository = () => useS(S.identityRepositoryAtom);
export const useSettingsRepository = () => useS(S.settingsRepositoryAtom);
export const useTransactionsRepository = () =>
  useS(S.transactionsRepositoryAtom);
export const useTransactionRecords = () =>
  LR.useAtomValue(H.transactionRecordsAtom);
export const useRecurringPaymentsRepository = () =>
  useS(S.recurringPaymentsRepositoryAtom);
export const useRecurringPaymentRecords = () =>
  LR.useAtomValue(H.recurringPaymentRecordsAtom);
export const useListingsRepository = () => useS(S.listingsRepositoryAtom);
export const useListingRecords = () =>
  LR.useAtomValue(CRM.listingRecordsAtom) ?? NO_LISTS;
export const useOnchainTransfersRepository = () =>
  useS(S.onchainTransfersRepositoryAtom);
export const useOnchainTransferRecords = () =>
  LR.useAtomValue(H.onchainTransferRecordsAtom);
export const useWalletRepository = () => useS(S.walletRepositoryAtom);
export const useLoadedRows = <Row>(
  repo: React2.LiveSource<ReadonlyArray<Row>>,
) => React2.useLiveValue<ReadonlyArray<Row> | undefined>(repo, undefined);
export const useLoadedSetting = <K extends LS.SettingKey>(key: K) => {
  const s = useSettingsRepository();
  const src = useMemo(
    () => ({ all: s.get(key), subscribe: s.subscribe }),
    [key, s],
  );
  return React2.useLiveValue<LS.SettingValues[K] | null | undefined>(
    src,
    undefined,
  );
};
export const useSetting = <K extends LS.SettingKey>(key: K) =>
  useLoadedSetting(key) ?? null;
export interface ShardSummary {
  readonly scope: LS.LinkyScope;
  readonly index: number;
  readonly ownerId: string;
  readonly visibleOwnerIds: ReadonlyArray<string>;
  readonly rotates: boolean;
}
const usePointerLive = <A>(all: Effect.Effect<A>, init: A) => {
  const store = useLinkyStore();
  const src = useMemo(
    () => ({ all, subscribe: store.subscribePointers }),
    [all, store.subscribePointers],
  );
  return React2.useLiveValue(src, init);
};
export const useShardSummaries = (): ReadonlyArray<ShardSummary> => {
  const store = useLinkyStore();
  const all = useMemo(
    () =>
      Effect.forEach(SCOPES, (scope) =>
        Effect.map(
          store.visibleShards(scope),
          (shards): ShardSummary => ({
            scope,
            index: shards.at(-1)?.index ?? 0,
            ownerId: shards.at(-1)?.owner.id ?? "",
            visibleOwnerIds: shards.map((s) => s.owner.id),
            rotates:
              LS.linkyScopes[scope].owner === "shard" &&
              LS.linkyScopes[scope].rotation !== null,
          }),
        ),
      ),
    [store],
  );
  return usePointerLive(all, NO_SUMS);
};
export const useSyncOwnerIds = (): ReadonlyArray<string> => {
  const store = useLinkyStore();
  const all = useMemo(
    () => Effect.map(store.syncOwners(), (os) => os.map((o) => o.id)),
    [store],
  );
  return usePointerLive(all, NO_IDS);
};
export const useShardRotation = () => {
  const store = useLinkyStore();
  const [busyScope, setBusyScope] = LR.useAtom(S.rotatingShardScopeAtom);
  const rotate = useCallback(
    async (scope: LS.LinkyScope) => {
      setBusyScope(scope);
      try {
        await Effect.runPromise(store.rotate(scope));
      } catch (e) {
        S.logApp(
          "evolu.shardRotationFailed",
          `Manual rotation of the ${scope} shard failed`,
          {
            scope,
            error: S.errMsg(e),
          },
        );
      } finally {
        setBusyScope(null);
      }
    },
    [setBusyScope, store],
  );
  return { busyScope, rotate };
};
export const useAccountHydrated = () => React2.useHydrated(useLinkyStore());
export const useAwaitingFirstHydration = () =>
  isAwaitingFirstHydration(
    LR.useAtomValue(S.platformAtom).kv,
    useLinkyStore().appOwner.id,
  );
export const useMuteListSync = ({
  enabled,
  pubkey,
  retryKey,
}: {
  enabled: boolean;
  pubkey: string | null;
  retryKey?: number;
}) => {
  const { kv } = LR.useAtomValue(S.platformAtom);
  const sync = LR.useAtomValue(CRM.syncMuteListAtom);
  const merge = LR.useAtomValue(CRM.mergeWatchedMuteListAtom);
  const setH = LR.useAtomSet(LR.muteListWatchHandlerAtom);
  LR.useAtomMount(LR.muteListWatchAtom);
  const [synced, setSynced] = useState<{
    pubkey: string;
    merged: boolean;
    retryKey: number | undefined;
  } | null>(null);
  const mergedBefore = useMemo(
    () => pubkey !== null && PC.hasMergedMuteList(kv, pubkey),
    [kv, pubkey],
  );
  useEffect(() => {
    if (!enabled || pubkey === null) return;
    if (
      synced?.pubkey === pubkey &&
      (synced.merged || synced.retryKey === retryKey)
    )
      return;
    void sync().then((merged) => {
      if (merged) PC.recordMuteListMerged(kv, pubkey);
      setSynced({ pubkey, merged, retryKey });
    });
  }, [enabled, kv, pubkey, retryKey, sync, synced]);
  useEffect(() => {
    if (!enabled || pubkey === null) return;
    setH({ onList: merge });
    return () => setH(null);
  }, [enabled, merge, pubkey, setH]);
  const startSyncSettled = pubkey !== null && synced?.pubkey === pubkey;
  return { muteListSynced: mergedBefore || startSyncSettled, startSyncSettled };
};
/** Hands the owner's latest `commands` to every screen that reads `atom`. */
export const useProvideOwnerCommands = <C>(
  atom: Atom.Writable<DP.OwnerCommands<C> | null>,
  commands: C,
): void => {
  const latest = useLatest(commands);
  const setCommands = LR.useAtomSet(atom);
  useEffect(() => {
    setCommands({ read: () => latest.current });
    return () => setCommands(null);
  }, [latest, setCommands]);
};
export const useStatusToasts = (): void => {
  const [status, setStatus] = LR.useAtom(DP.statusAtom);
  const pushToast = usePushToast();
  useEffect(() => {
    if (!status) return;
    pushToast(status);
    setStatus(null);
  }, [pushToast, setStatus, status]);
};
export const useSyncedNostrIdentityToAdopt = (
  currentNsec: string,
): LM.SyncedNostrIdentity | null => {
  const { kv } = LR.useAtomValue(S.platformAtom);
  const { current, subscribe } = useS(S.identityRepositoryAtom);
  const src = useMemo(
    () => ({ all: current, subscribe }),
    [current, subscribe],
  );
  const row = React2.useLiveValue<LS.NostrIdentityRecord | null>(src, null);
  return useMemo(() => {
    const synced = row === null ? null : LM.toSyncedNostrIdentity(row);
    if (!synced) return null;
    return LM.syncedNostrIdentityMatchesLocal(synced, {
      nsec: currentNsec,
      source: DA.getInitialNostrIdentitySource(kv),
      switchedAtSec: DA.getInitialNostrIdentitySwitchedAtSec(kv),
    })
      ? null
      : synced;
  }, [currentNsec, kv, row]);
};
export const useTopDownTilt = ({
  enabled,
  onChange,
  subscribeGravityY,
}: {
  enabled: boolean;
  onChange: (topDown: boolean) => void;
  subscribeGravityY: LM.SubscribeGravityY;
}): void => {
  const onChangeRef = useLatest(onChange);
  useEffect(() => {
    if (!enabled) return;
    let topDown = false;
    const report = (next: boolean) => onChangeRef.current(next);
    const unsubscribe = subscribeGravityY((gravityY) => {
      const next = LM.nextTopDownState(
        topDown,
        LM.gravityYToElevationDeg(gravityY),
      );
      if (next === topDown) return;
      topDown = next;
      report(next);
    });
    return () => {
      unsubscribe();
      if (topDown) report(false);
    };
  }, [enabled, onChangeRef, subscribeGravityY]);
};
