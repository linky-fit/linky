import type * as LS from "@linky-fit/linkshu";
import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { CashuOperationId as OpId } from "@linky-fit/linksync";
import { useCallback, useMemo } from "react";
import type { I18nKey, Translate } from "../../i18n/index";
import { isIssuedTransfer } from "../../lib/cashuTransfers";
import { linkshuCommandsAtom } from "../../state/linkshu/commands";
import { walletOpRunningAtom as opRunA } from "../../state/wallet/opQueue";
import * as TA from "../../state/wallet/tokenActivity";
import * as Tokens from "../../state/wallet/tokens";
import type { ContactIdentityRowLike } from "../../types/appTypes";
import * as H from "../helpers";
import * as Shell from "../shell";
import { useLatest } from "../useLatest";
import { useWalletBalance, useWalletInventory } from "./useWalletInventory";

type Cid = OpId;
type TokenCmds = ReturnType<typeof Tokens.makeTokensCommands> | null;
type RefreshRes = "ok" | "invalid" | "transient" | "skipped";
type SetSt = (s: string | null) => void;
type Len = { readonly length: number };
type ReclaimRep = { reclaimedAmount: number; reclaimedProofs: Len };
export interface WalletTokensNavigation {
  readonly leaveToWallet: () => void;
  readonly openToken: (id: Cid | null) => void;
  readonly openContacts: () => void;
}
type Nav = WalletTokensNavigation;
export const useInspectCashuProofStates = () =>
  H.useAsyncAtom(linkshuCommandsAtom)?.inspectCashuProofStates ?? null;
const amtA = TA.issueTokenAmountAtom;
const bulkA = TA.tokenBulkCheckBusyAtom;
const pickA = TA.tokenContactPickAtom;
const recA = TA.tokenRecoveryAtom;
const NO_STORE = "Cashu storage is not ready";
const SEND_STATUS: Partial<Record<string, I18nKey>> = {
  Queued: "chatQueued",
  InvalidToken: "cashuInvalid",
  ContactNotFound: "contactNotFound",
  MissingIdentity: "profileMissingNpub",
  MissingContactNpub: "chatMissingContactNpub",
};
const fmtReclaim = (t: Translate, k: I18nKey, r: ReclaimRep) =>
  t(k)
    .replace("{amount}", String(r.reclaimedAmount))
    .replace("{proofs}", String(r.reclaimedProofs.length));
const reclaimKey = (r: {
  unresolvedProofs: Len;
  reclaimedProofs: Len;
  spentProofs: Len;
}): I18nKey =>
  r.unresolvedProofs.length
    ? "cashuReclaimIncomplete"
    : r.reclaimedProofs.length
      ? "cashuReclaimDone"
      : r.spentProofs.length
        ? "cashuTokenClaimed"
        : "cashuNoProofs";
const findIssued = (ts: readonly LS.TokenTransfer[], id: Cid) =>
  ts.find((c) => String(c.id) === id && isIssuedTransfer(c)) ?? null;
const returnTok = async (
  cmds: TokenCmds,
  set: SetSt,
  t: Translate,
  id: Cid,
) => {
  const out = cmds ? await cmds.returnToWallet(id) : null;
  if (out?._tag === "Done") return set(t("cashuReturnedToWallet"));
  set(`${t("errorPrefix")}: ${out ? out.detail : NO_STORE}`);
};
export const useWalletTokens = (nav: Nav, mainMintUrl: string) => {
  const reg = H.useRegistry();
  const [cashuEmitAmount, setCashuEmitAmount] = useAtom(amtA);
  const bulkBusy = useAtomValue(bulkA);
  const recovery = useAtomValue(recA);
  const opRunning = useAtomValue(opRunA);
  const { cashuBalance } = useWalletBalance(mainMintUrl);
  const cmds = H.useAsyncAtom(Tokens.tokensCommandsAtom);
  const toast = Shell.usePushToast();
  const setStatus = Shell.useSetStatus();
  const { t } = Shell.useTranslation();
  const { transfers } = useWalletInventory();
  const st = (k: I18nKey) => setStatus(t(k));
  const ts = (k: I18nKey) => toast(t(k));
  const err = (d: string) => setStatus(`${t("errorPrefix")}: ${d}`);
  const onStart = (k: I18nKey) => ({ onStarted: () => st(k) });
  const upd = async (fn: "markExternalized" | "markIssued", id: Cid) => {
    const out = cmds ? await cmds[fn](id) : null;
    if (out?._tag === "Done") return true;
    err(out ? out.detail : NO_STORE);
    return false;
  };
  const checkIssued = useCallback(
    () => cmds?.checkIssuedClaims() ?? Promise.resolve({ claimed: [] }),
    [cmds],
  );
  const checkSingleIssuedCashuTokenIsClaimed = useCallback(
    async (id: Cid) => (await checkIssued()).claimed.some((e) => e.id === id),
    [checkIssued],
  );
  const fin = <R extends RefreshRes>(r: R, tk: I18nKey, v?: string | null) => {
    if (v !== undefined) setStatus(v);
    ts(tk);
    return r;
  };
  return {
    cashuBulkCheckIsBusy: bulkBusy,
    cashuEmitAmount,
    setCashuEmitAmount,
    tokenWorkIsBusy: opRunning || bulkBusy || recovery.busy,
    tokensRestoreIsBusy: recovery.busy,
    tokensRestoreProgress: recovery.progress,
    checkIssuedCashuTokensAndDeleteClaimed: checkIssued,
    checkSingleIssuedCashuTokenIsClaimed,
    markCashuTokenIssued: (id: Cid) => upd("markIssued", id),
    markCashuTokenExternalized: (id: Cid) => upd("markExternalized", id),
    returnCashuTokenToWallet: (id: Cid) => returnTok(cmds, setStatus, t, id),
    discardCashuDeferredReceive: async (id: LS.OperationId) => {
      if (!cmds) return err(NO_STORE);
      const out = await cmds.forget(id);
      if (out._tag === "Failed") return err(out.detail);
      const d = out._tag === "Done";
      st(d ? "cashuDeferredReceiveDiscarded" : "cashuDeferredAlreadyReceiving");
    },
    deleteCashuToken: async (id: Cid) => {
      if (!cmds) return ts("errorPrefix");
      const out = await cmds.forget(id);
      if (out._tag !== "Done") return err(out.detail);
      st("cashuDeleted");
      nav.leaveToWallet();
    },
    checkAndRefreshCashuToken: async (id: Cid) => {
      if (!cmds) return fin("skipped", "errorPrefix");
      const out = await cmds.checkToken(id, onStart("cashuChecking"));
      if (out._tag === "Live") return fin("ok", "cashuCheckOk", null);
      if (out._tag === "Spent") {
        const s = transfers.some(
          (x) => String(x.id) === id && x.kind === "send",
        );
        const k: I18nKey = s ? "cashuTokenClaimed" : "cashuInvalid";
        return fin("invalid", k, t(k));
      }
      if (out._tag === "Unavailable")
        return fin("transient", "cashuCheckFailed", t("cashuCheckFailed"));
      if (out._tag === "Unknown") return fin("skipped", "errorPrefix");
      return "skipped" as const;
    },
    checkAllCashuTokensAndDeleteInvalid: async () => {
      if (!cmds || reg.get(bulkA)) return;
      reg.set(bulkA, true);
      try {
        const out = await cmds.checkAllTokens(onStart("cashuChecking"));
        if (out._tag === "Busy") return;
        setStatus(null);
        const { markedSpent: ms, unavailableMints: um } = out.report;
        const ok = um.length ? "cashuCheckFailed" : "cashuCheckOk";
        ts(ms.length ? "cashuInvalid" : ok);
      } finally {
        reg.set(bulkA, false);
      }
    },
    reclaimCashuTransfer: async (id: Cid) => {
      const g = reg.get(TA.tokenRunGuardsAtom).reclaim;
      const busy = reg.get(opRunA) || reg.get(bulkA) || reg.get(recA).busy;
      if (busy || g.isRunning()) return;
      if (!cmds) return ts("seedMissing");
      g.enter();
      try {
        const out = await cmds.reclaimTransfer(id);
        if (out._tag === "Failed")
          return toast(`${t("errorPrefix")}: ${out.detail}`);
        toast(fmtReclaim(t, reclaimKey(out.report), out.report));
      } finally {
        g.leave();
      }
    },
    emitCashuToken: async (opts?: { note?: string | null }) => {
      const amt = Number.parseInt(reg.get(amtA).trim(), 10);
      if (!Number.isFinite(amt) || amt <= 0) return st("payInvalidAmount");
      if (reg.get(opRunA)) return;
      if (cashuBalance < amt) return st("payInsufficient");
      if (!cmds) return err(NO_STORE);
      const memo = (opts?.note ?? "").trim() || null;
      const a = { amountSat: amt, memo };
      const out = await cmds.issueToken(a, onStart("cashuEmitting"));
      if (out._tag === "Issued") {
        reg.set(amtA, "");
        setStatus(null);
        const rid = OpId.fromUnknown(out.receipt.operationId);
        nav.openToken(rid.ok ? rid.value : null);
      } else if (out._tag === "Insufficient") st("payInsufficient");
      else if (out._tag === "Failed") {
        const d = `${t("payFailed")}: ${out.detail}`;
        setStatus(out.insufficient ? t("payInsufficient") : d);
      }
    },
    startSendCashuTokenToContact: async (id: Cid) => (
      reg.set(pickA, id),
      st("cashuSelectContactToSend"),
      nav.openContacts()
    ),
  };
};
export const useIssuedTokenClaimWatch = (p: {
  walletProofs: ReadonlyArray<LS.StoredProof>;
  walletTransfers: ReadonlyArray<LS.TokenTransfer>;
}): void => {
  const isOut = (x: LS.StoredProof) =>
    x.state === "handedOut" || x.state === "externalized";
  const has =
    p.walletTransfers.some(isIssuedTransfer) || p.walletProofs.some(isOut);
  const cmds = H.useAsyncAtom(Tokens.tokensCommandsAtom);
  const fmt = Shell.useDisplayAmounts().formatDisplayedAmountText;
  const toast = Shell.usePushToast();
  const { t } = Shell.useTranslation();
  const ref = useLatest({ cmds, fmt, toast, t });
  H.useSerialPasses(has ? true : null, async (_, dead) => {
    try {
      const res = await ref.current.cmds?.checkIssuedClaims();
      if (!dead() && res) {
        const { fmt: f, toast: push, t: tr } = ref.current;
        const tpl = tr("cashuTokenClaimedWithAmount");
        for (const e of res.claimed)
          push(
            e.amount > 0
              ? tpl.replace("{amount}", f(e.amount))
              : tr("cashuTokenClaimed"),
          );
      }
    } catch {
      /* unreachable mint retried next tick */
    }
    return 60_000;
  });
};
export const useTokenRecovery = (s: {
  allowTestMints: boolean;
  defaultMintUrl: string | null;
  isMintDeleted: (mintUrl: string) => boolean;
  mainMintUrl: string;
  mintInfoDeduped: ReadonlyArray<{ canonicalUrl?: string | null }>;
  readSeenMints: () => string[];
  recoverEnvelopes: () => Promise<void>;
  rememberSeenMint: (mintUrl: string | null | undefined) => void;
  walletMints: ReadonlyArray<string>;
}) => {
  const reg = H.useRegistry();
  const patch = H.useAtomPatch(recA);
  const cmds = H.useAsyncAtom(Tokens.tokensCommandsAtom);
  const toast = Shell.usePushToast();
  const { t } = Shell.useTranslation();
  const run = async (mode: Tokens.RecoverMode) => {
    const g = reg.get(TA.tokenRunGuardsAtom).recover;
    if (g.isRunning() || reg.get(recA).busy || reg.get(opRunA)) return;
    if (!cmds) return toast(t("seedMissing"));
    g.enter();
    try {
      s.rememberSeenMint(s.mainMintUrl);
      const info = s.mintInfoDeduped.map((i) => i.canonicalUrl ?? "");
      const knownMints = [...s.walletMints, ...info, ...s.readSeenMints()];
      const cArgs = { ...s, defaultMint: s.defaultMintUrl, knownMints };
      const mints = Tokens.restoreCandidates(cArgs);
      const onProgress = (progress: LS.RestoreProgress) => patch({ progress });
      const { recoverEnvelopes } = s;
      const rArgs = { mode, mints, onProgress, recoverEnvelopes };
      const onStarted = () => patch({ busy: mode === "missing" });
      const out = await cmds.recoverTokens(rArgs, { onStarted });
      if (out._tag === "NothingToScan") toast(t("restoreNothing"));
      else if (out._tag === "Reclaimed") {
        const inc = out.incomplete;
        const k = inc ? "cashuReclaimIncomplete" : "cashuReclaimDone";
        toast(fmtReclaim(t, k, out.report));
      } else if (out._tag === "Restored") {
        const none = out.restore.restoredProofs === 0;
        const ok = none ? "restoreNothing" : "cashuMissingRestoreDone";
        const k = out.incomplete ? "cashuMissingRestoreIncomplete" : ok;
        toast(t(k).replace("{amount}", String(out.reclaim.reclaimedAmount)));
      } else if (out._tag === "Failed")
        toast(`${t("restoreFailed")}: ${out.detail}`);
    } finally {
      reg.set(recA, { busy: false, progress: null });
      g.leave();
    }
  };
  return {
    reclaimHandedOutTokens: () => run("reclaim"),
    restoreAndReclaimAllTokens: () => run("all"),
    restoreMissingTokens: () => run("missing"),
  };
};
export const useTokenContactSend = (openChat: (contactId: string) => void) => {
  const reg = H.useRegistry();
  const { transfers } = useWalletInventory();
  const pickId = useAtomValue(pickA);
  const cmds = H.useAsyncAtom(Tokens.tokensCommandsAtom);
  const setStatus = Shell.useSetStatus();
  const { t } = Shell.useTranslation();
  const pending = useMemo(() => {
    const tr = pickId ? findIssued(transfers, pickId) : null;
    return tr && pickId ? { amountSat: tr.amount, tokenId: pickId } : null;
  }, [pickId, transfers]);
  return {
    pendingCashuContactSend: pending,
    pendingCashuTokenContactPickId: pickId,
    cancelPendingCashuContactSend: async () => {
      reg.set(pickA, null);
      if (pending) await returnTok(cmds, setStatus, t, pending.tokenId);
    },
    sendCashuTokenToContact: async (c: ContactIdentityRowLike, id: Cid) => {
      reg.set(pickA, null);
      if (!cmds) return setStatus(`${t("errorPrefix")}: ${NO_STORE}`);
      const transfer = findIssued(transfers, id);
      const onClosed = () => openChat((c.id ?? "").trim());
      const args = { transfer, contact: c, onClosed };
      const out = await cmds.sendIssuedToken(args);
      if (out._tag === "Sent") return;
      const k = SEND_STATUS[out._tag];
      if (k) setStatus(t(k));
      else if (out._tag === "NotClosed" || out._tag === "Failed")
        setStatus(`${t("errorPrefix")}: ${out.detail}`);
    },
  };
};
