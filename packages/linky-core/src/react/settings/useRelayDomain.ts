import * as LS from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import { Exit, Schema } from "effect";
import { useEffect, useMemo, useReducer, useRef } from "react";
import type { Translate } from "../../i18n/index";
import { reportAppLog } from "../../inspector/appLog";
import * as rm from "../../state/messages/relays";
import { platformAtom } from "../../state/platform";
import { makeNostrRelays, relayIdentity as rid } from "../../utils/nostrRelays";
import * as rec from "../../utils/recommendedRelays";
import { nowSeconds } from "../../utils/time";
import { useLatest } from "../useLatest";
import { useProvideOwnerCommands } from "../useProvideOwnerCommands";

const same = (
  ok: (u: string) => boolean,
  a: readonly string[],
  b: readonly string[],
) => {
  const sA = new Set(a.filter(ok).map(rid));
  const sB = new Set(b.filter(ok).map(rid));
  return sA.size === sB.size && [...sA].every((id) => sB.has(id));
};
const newest = (l: {
  relaysUpdatedAt: number | null;
  dmRelaysUpdatedAt: number | null;
}) => Math.max(l.relaysUpdatedAt ?? 0, l.dmRelaysUpdatedAt ?? 0);
const sKey = (npub: string, urls: readonly string[]) =>
  `${npub}|${[...new Set(urls.map((u) => u.trim()).filter(Boolean))].sort().join(",")}`;
const log = (
  tag: string,
  summary: string,
  payload: unknown,
  links?: { wrap: string[] },
) => reportAppLog({ tag, summary, payload, ...(links ? { links } : {}) });
const REC_URL = "https://linky.fit/recommended-relays";
export const useRelayDomain = (p: {
  currentNpub: string | null;
  currentNsec: string | null;
  networkEnabled: boolean;
  selectedRelayUrl: string | null;
  openRelays: () => void;
  usesEnvRelays: boolean;
  setStatus: (value: string | null) => void;
  t: Translate;
}): void => {
  const {
    currentNpub: npub,
    currentNsec: nsec,
    networkEnabled: net,
    selectedRelayUrl: sel,
    usesEnvRelays: env,
  } = p;
  const [newUrl, setNewUrl] = LR.useAtom(rm.newRelayUrlAtom);
  const { kv, config: cfg } = LR.useAtomValue(platformAtom);
  const rs = useMemo(() => makeNostrRelays(cfg.nostrRelays), [cfg.nostrRelays]);
  const nTrim = (nsec ?? "").trim();
  const pk = nTrim ? (LS.identityFromNsec(nTrim)?.pubkey ?? null) : null;
  const [recR, setRecR] = LR.useAtom(rm.recommendedRelaysAtom);
  const [urls, setUrls] = LR.useAtom(rm.nostrRelayUrlsAtom);
  const [pendDel, setPendDel] = LR.useAtom(rm.pendingRelayDeleteUrlAtom);
  const { publishRelayLists, fetchOwnRelayLists } = LR.useLinkstrCommands();
  const synced = useRef<string | null>(null);
  const [attempt, retrySync] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!net || env) return;
    const ac = new AbortController();
    const go = async () => {
      try {
        const res = await fetch(REC_URL);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const got = Schema.decodeUnknownSync(rec.RecommendedRelayLists)(
          await res.json(),
        );
        const next = rec.withFetchedRecommendedRelays(
          rec.loadRecommendedRelays(kv, cfg.recommendedRelays),
          got,
        );
        rec.saveRecommendedRelays(kv, next);
        log(
          "recommendedRelays.fetched",
          "Fetched the recommended Nostr and Evolu relays",
          next,
        );
        if (!ac.signal.aborted)
          setRecR((c) =>
            JSON.stringify(c) === JSON.stringify(next) ? c : next,
          );
      } catch (error) {
        log(
          "recommendedRelays.fetchFailed",
          "Fetching the recommended relays failed; using the cached list",
          { error },
        );
      }
    };
    void go();
    const id = setInterval(() => void go(), 86_400_000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [cfg.recommendedRelays, env, kv, net, setRecR]);
  useEffect(() => {
    const cached = pk ? rs.loadCachedRelayLists(kv, pk)?.relayUrls : undefined;
    const next = rs.withRecommendedNostrRelays([...(cached ?? [])], recR);
    setUrls((cur) => (same(rs.isRelayUrl, cur, next) ? cur : next));
  }, [kv, pk, recR, rs, setUrls]);
  useEffect(() => {
    if (!pendDel) return;
    const id = setTimeout(() => setPendDel(null), 5000);
    return () => clearTimeout(id);
  }, [pendDel, setPendDel]);
  const pubLists = async (xs: string[]) => {
    if (!nsec) throw new Error("Missing nsec");
    const u = [...new Set(xs.map((x) => x.trim()))].filter(rs.isRelayUrl);
    const relays = u.map(
      (relay) => new LS.RelayListEntry({ relay, marker: null }),
    );
    const ex = await publishRelayLists(
      new LS.RelayListsDraft({ relays, dmRelays: u }),
    );
    if (Exit.isFailure(ex)) throw new Error("relay list publish failed");
    return ex.value;
  };
  const saveC = (
    relayUrls: readonly string[],
    rAt: number | null,
    dmAt: number | null,
  ) =>
    pk &&
    rs.saveCachedRelayLists(kv, pk, {
      relayUrls,
      relaysUpdatedAt: rAt,
      dmRelaysUpdatedAt: dmAt,
    });
  const syncRef = useLatest(async (sig: AbortSignal, onRetry: () => void) => {
    if (!npub) return;
    let pub = false;
    try {
      const ex = await fetchOwnRelayLists();
      if (Exit.isFailure(ex)) throw new Error("relay list fetch failed");
      const l = ex.value;
      const rU = [...new Set((l.relays ?? []).map((e) => e.relay))];
      const dmU = [...new Set(l.dmRelays ?? [])];
      const pubU = rU.length ? rU : dmU;
      if (sig.aborted) return;
      const c = pk ? rs.loadCachedRelayLists(kv, pk) : null;
      const src =
        !pubU.length || (c && newest(l) < newest(c))
          ? (c?.relayUrls ?? [])
          : pubU;
      const next = rs.withRecommendedNostrRelays(src, recR);
      if (same(rs.isRelayUrl, rU, next) && same(rs.isRelayUrl, dmU, next)) {
        saveC(next, l.relaysUpdatedAt, l.dmRelaysUpdatedAt);
      } else {
        pub = true;
        const r = await pubLists(next);
        if (sig.aborted) return;
        saveC(next, r.relayList.sentAt, r.dmRelayList.sentAt);
        const links = { wrap: [r.relayList.eventId, r.dmRelayList.eventId] };
        log(
          "relayList.reconciled",
          "Published the Nostr relay lists with the recommended relays",
          { relayUrls: next, previousRelayUrls: pubU },
          links,
        );
      }
      synced.current = sKey(npub, next);
      setUrls((cur) => (same(rs.isRelayUrl, cur, next) ? cur : next));
    } catch (error) {
      if (sig.aborted) return;
      synced.current = null;
      if (pub) onRetry();
      log("relayList.syncFailed", "Relay list sync from relays failed", {
        error,
      });
    }
  });
  useEffect(() => {
    if (!net || !npub || !nsec || synced.current === sKey(npub, urls)) return;
    const ac = new AbortController();
    let t: ReturnType<typeof setTimeout> | undefined;
    void syncRef.current(ac.signal, () => {
      t = setTimeout(retrySync, 30_000);
    });
    return () => {
      ac.abort();
      clearTimeout(t);
    };
  }, [attempt, net, npub, nsec, recR, syncRef, urls]);
  const commit = (next: string[]) => {
    if (npub) synced.current = sKey(npub, next);
    setUrls(next);
    const now = nowSeconds();
    saveC(next, now, now);
    void pubLists(next).catch((error) =>
      log("relayList.publishFailed", "Publishing the relay list failed", {
        error,
        relayCount: next.length,
      }),
    );
    p.openRelays();
  };
  const err = (k: "fillAtLeastOne" | "invalidRelayUrl") =>
    p.setStatus(`${p.t("errorPrefix")}: ${p.t(k)}`);
  useProvideOwnerCommands(rm.relayCommandsAtom, {
    saveNewRelay: () => {
      const url = newUrl.trim();
      if (!url) return err("fillAtLeastOne");
      if (!rs.isRelayUrl(url)) return err("invalidRelayUrl");
      const eq = (r: string) => rid(r) === rid(url);
      if (urls.some(eq)) return p.openRelays();
      const cur = rec.loadRecommendedRelays(kv, cfg.recommendedRelays);
      if (cur.retiredNostr.some(eq)) {
        const next = {
          ...cur,
          retiredNostr: cur.retiredNostr.filter((r) => !eq(r)),
        };
        rec.saveRecommendedRelays(kv, next);
        setRecR(next);
      }
      setNewUrl("");
      commit([...urls, url]);
    },
    requestDeleteSelectedRelay: () => {
      if (!sel || rs.isRecommendedNostrRelay(sel, recR)) return;
      if (urls.length <= 1) return err("fillAtLeastOne");
      if (pendDel === sel) {
        setPendDel(null);
        return commit(urls.filter((u) => u !== sel));
      }
      setPendDel(sel);
      p.setStatus(p.t("deleteArmedHint"));
    },
  });
};
