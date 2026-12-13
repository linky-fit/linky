import type { StoredProof } from "@linky-fit/linkshu";
import * as LR from "@linky-fit/linkstr-react";
import { Result } from "effect";
import { useEffect, useRef } from "react";
import * as H from "../../lib/mintInfoHelpers";
import { linkshuCommandsAtom } from "../../state/linkshu/commands";
import { platformAtom } from "../../state/platform";
import * as M from "../../state/wallet/mintInfo";
import { ownerStorageAtom } from "../../state/wallet/ownerStorage";
import { isHiddenTestMint, normalizeMintUrl as norm } from "../../utils/mint";
import { nowSeconds } from "../../utils/time";
import { useAsyncAtom, useRegistry } from "../helpers";
import { useLatest } from "../useLatest";

const { mintInfoRowsAtom: rowsA, mintRuntimeAtom: rtA } = M;
export const useTouchMintInfo = () => {
  const reg = useRegistry();
  const seen = LR.useAtomSuspense(ownerStorageAtom).value.rememberSeenMint;
  return (u: string, now: number) => {
    const url = norm(u);
    const rows = reg.get(rowsA);
    if (!url || M.isMintDeleted(rows, url)) return;
    seen(url);
    const next = M.touchedMintInfoRows(rows, url, now);
    if (next) reg.set(rowsA, next);
  };
};
export const useRefreshMintInfo = () => {
  const reg = useRegistry();
  const fetch = useAsyncAtom(linkshuCommandsAtom)?.fetchMintInfo;
  return async (u: string) => {
    const url = norm(u);
    const online = reg.get(platformAtom).lifecycle.isOnline();
    if (!url || !fetch || !online || M.isMintDeleted(reg.get(rowsA), url))
      return;
    const rf = reg.get(M.mintInfoRefreshesAtom);
    if (rf.inFlight.has(url)) return;
    rf.inFlight.add(url);
    const t0 = performance.now();
    const now = nowSeconds();
    const setRt = (latencyMs: number | null) => {
      const v = { lastCheckedAtSec: now, latencyMs };
      reg.update(rtA, (rt) => ({ ...rt, [url]: v }));
    };
    setRt(null);
    try {
      const res = await fetch(url).catch(() => null);
      if (res && Result.isSuccess(res)) {
        const f = H.mintInfoRowFields(res.success);
        reg.update(rowsA, (r) => M.refreshedMintInfoRows(r, url, f, now));
        setRt(Math.max(0, Math.round(performance.now() - t0)));
        rf.lastSuccessfulAtSec.set(url, now);
      }
    } finally {
      rf.inFlight.delete(url);
    }
  };
};
export const useMintInfoByUrl = () => LR.useAtomValue(M.mintInfoByUrlAtom);
export const useMintInfo = () => {
  const rows = LR.useAtomValue(rowsA);
  return {
    isMintDeleted: (u: string) => M.isMintDeleted(rows, u),
    mintInfoByUrl: useMintInfoByUrl(),
    mintInfoDeduped: LR.useAtomValue(M.mintInfoDedupedAtom),
    refreshMintInfo: useRefreshMintInfo(),
    touchMintInfo: useTouchMintInfo(),
  };
};
export const useMintRuntime = () => {
  const rt = LR.useAtomValue(rtA);
  return (u: string) => rt[norm(u)] ?? null;
};
export const useMintIcons = () => {
  const byUrl = useMintInfoByUrl();
  const [failed, setFailed] = LR.useAtom(M.failedMintIconUrlsAtom);
  return {
    getMintIconUrl: (m: string | null | undefined) =>
      H.resolveMintIcon(m, byUrl.get(norm(m))?.infoJson ?? null, failed),
    markMintIconFailed: (u: string) =>
      setFailed((s) => (s.has(u) ? s : new Set(s).add(u))),
  };
};
export const useDeleteMint = () => {
  const set = LR.useAtomSet(rowsA);
  return (u: string) => set((r) => M.deletedMintInfoRows(r, norm(u)));
};
export const useMintInfoWatchers = ({
  allowTestMints: test,
  canRunNetworkWork: net,
  defaultMintUrl: def,
  mainMintUrl: main,
  presetMints: pre,
  walletProofs: proofs,
}: {
  allowTestMints: boolean;
  canRunNetworkWork: boolean;
  defaultMintUrl: string | null;
  mainMintUrl: string;
  presetMints: readonly string[];
  walletProofs: readonly StoredProof[];
}) => {
  const reg = useRegistry();
  const rows = LR.useAtomValue(rowsA);
  const [touch, refresh] = [useTouchMintInfo(), useRefreshMintInfo()];
  const ref = useLatest({ touch, refresh });
  const ranRef = useRef<string | null>(null);
  const hasFetch = Boolean(useAsyncAtom(linkshuCommandsAtom)?.fetchMintInfo);
  useEffect(() => {
    const now = nowSeconds();
    const byUrl = reg.get(M.mintInfoByUrlAtom);
    const rt = reg.get(rtA);
    const okMap = reg.get(M.mintInfoRefreshesAtom).lastSuccessfulAtSec;
    const sync = (url: string) => {
      if (!url || M.isMintDeleted(rows, url)) return;
      const ex = byUrl.get(url);
      if (!ex) return ref.current.touch(url, now);
      const ok = okMap.get(url) ?? ex.lastCheckedAtSec ?? 0;
      const tried = rt[norm(url)]?.lastCheckedAtSec ?? 0;
      if (net && now - ok > 86_400 && (!tried || now - tried > 60))
        void ref.current.refresh(url);
    };
    sync(norm(def ?? main));
    const enc = H.getEncounteredMintUrls(proofs);
    if (enc.length) {
      const ded = reg.get(M.mintInfoDedupedAtom).map((r) => r.canonicalUrl);
      const all = [...enc, ...pre, ...(def ? [def] : []), ...ded];
      for (const u of new Set(all)) {
        const url = u.trim().replace(/\/+$/, "");
        if (!isHiddenTestMint(url, test)) sync(url);
      }
    }
    const sig = H.buildMintDedupeSignature(rows);
    const next =
      sig && ranRef.current !== sig ? H.dedupeMintInfoRows(rows) : null;
    if (sig) ranRef.current = sig;
    if (next) reg.set(rowsA, next);
  }, [def, hasFetch, main, net, pre, proofs, ref, reg, rows, test]);
};
