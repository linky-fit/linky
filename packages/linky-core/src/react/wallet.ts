import { isLinkauthLink } from "@linky-fit/linkauth/signer";
import * as LS from "@linky-fit/linkshu";
import * as PR from "@linky-fit/linkshu/payment-request";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import * as Linkstr from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import * as S from "@linky-fit/linksync";
import * as OT from "@linky-fit/onchain-transfer";
import { esploraApiUrl, makeEsploraClient } from "@linky-fit/onchain-transfer";
import * as PP from "@linky-fit/proxy-payment";
import * as RP from "@linky-fit/recurring-payment";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Cause, Effect, Exit, Result } from "effect";
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { I18nKey, Translate } from "../i18n/index";
import * as LCon from "../lib/contacts";
import * as PO from "../lib/misc";
import * as CT from "../lib/wallet";
import type { KeyValuePort, LifecyclePort } from "../platform";
import * as Onb from "../state/contacts";
import { contactsAtom, type SavedNpubContact } from "../state/contacts";
import * as Cmds from "../state/linkshu";
import type { ReplyContext } from "../state/messages";
import * as SS from "../state/session";
import * as Conf from "../state/shell";
import * as DM from "../state/wallet";
import * as AT from "../utils";
import * as CS from "./contacts";
import type * as Messa from "./messages";
import * as M from "./misc";
import { useOwnedLightningAddresses as useOwnedLn } from "./profile";

export { getUnknownErrorMessage } from "../utils";
export { useAsyncAtom, useRegistry } from "./misc";
const { useAtomValue: useV, useAtomSet: useSet } = LR;
const { logApp: log, useAsyncAtom, useLatest, useRegistry } = M;
type PayReq = CT.CashuPaymentRequestMessageInfo;
type Str = string | null;
export type Shortfall = Exclude<DM.FundsCheck, { readonly _tag: "Covered" }>;
type SetStatus = Dispatch<SetStateAction<Str>>;
interface UiBase {
  formatDisplayedAmountParts: (n: number) => AT.DisplayAmountParts;
  showPaidOverlay: (t?: string, d?: PO.PaidOverlayDetails) => void;
  t: Translate;
}
interface SendingUiParams extends UiBase {
  dismissPaymentSending: () => void;
  rememberFirstPayment: () => void;
  reportShortfall: (s: Shortfall) => void;
  routeKind: string;
  setStatus: SetStatus;
  showPaymentSending: (d: PO.PaidOverlayDetails) => void;
}
interface ReceiveUiParams extends UiBase, CT.ReceivingMintBookkeeping {
  logPaymentEvent: (e: AT.LoggedPaymentEventParams) => void;
  rememberCashuTokenKnown: (...tokens: readonly string[]) => void;
}
const paymentCopy = (tpl: string, a: AT.DisplayAmountParts, name = "") =>
  tpl
    .replace("{amount}", a.approxPrefix + a.amountText)
    .replace("{unit}", a.unitLabel)
    .replace("{name}", name);
const fmtAmt = (f: (n: number) => AT.DisplayAmountParts, n: number) =>
  paymentCopy("{amount} {unit}", f(n));
type PaidOpt = {
  dir?: "in" | "out";
  name?: string;
  contact?: PO.PaidOverlayContact | null;
};
const showPaid = (p: UiBase, amt: number, tpl: I18nKey, o?: PaidOpt) =>
  p.showPaidOverlay(
    amt > 0
      ? paymentCopy(p.t(tpl), p.formatDisplayedAmountParts(amt), o?.name)
      : p.t("cashuAccepted"),
    {
      direction: o?.dir ?? "out",
      amountSat: amt > 0 ? amt : null,
      ...(o?.contact !== undefined && { contact: o.contact }),
    },
  );
const ERR = {
  AuthorizationChanged: "payApprovalChanged",
  MissingIdentity: "profileMissingNpub",
  MissingContactNpub: "chatMissingContactNpub",
  InvalidContact: "payFailed",
  Insufficient: "payInsufficient",
  NetworkError: "payNetworkError",
} as const satisfies Record<string, I18nKey>;
type E = keyof typeof ERR;
const isErr = (s: string): s is E => s in ERR;
type PayErr =
  | Shortfall
  | { _tag: "Failed"; detail: string; insufficient?: boolean }
  | { _tag: "Pending" | "InvalidAmount" | "Busy" | "Invalid" | E };
const reportPayFailure = (p: SendingUiParams, o: PayErr, sf = false) => {
  const { t, setStatus: s } = p;
  if (o._tag === "Pending")
    return (s(t("payPending")), p.rememberFirstPayment(), true);
  if (o._tag === "NeedsMintMove") p.reportShortfall(o);
  else if (sf && o._tag === "Insufficient")
    p.reportShortfall({ _tag: "Insufficient" });
  else if (o._tag === "InvalidAmount")
    s(`${t("errorPrefix")}: ${t("payInvalidAmount")}`);
  else if (o._tag === "Failed")
    s(o.insufficient ? t("payInsufficient") : `${t("payFailed")}: ${o.detail}`);
  else if (isErr(o._tag)) s(t(ERR[o._tag]));
  return false;
};
const recordReceive = (
  p: ReceiveUiParams,
  r: LS.ReceiveReceipt,
  o?: { raw?: string; cid?: Str; extra?: Record<string, string> },
) => {
  p.rememberCashuTokenKnown(...(o?.raw ? [o.raw, r.tokenText] : [r.tokenText]));
  CT.touchReceivingMint(r.mint, p);
  p.logPaymentEvent({
    direction: "in",
    status: "ok",
    transactionId: S.transactionIdForOperation(r.operationId),
    amount: r.amount,
    contactId: o?.cid ?? null,
    details: { acceptedToken: r.tokenText, ...o?.extra },
    mint: r.mint,
    note: CT.readCashuTokenMemo(r.tokenText),
    unit: r.unit,
    method: "cashu_receive",
  });
};
const usePaymentsCommands = () => useAsyncAtom(DM.paymentsCommandsAtom);
export const useRememberFirstPayment = () => {
  const set = useSet(Onb.contactsOnboardingHasPaidAtom);
  return useCallback(() => set(true), [set]);
};
const useRememberLinkySupport = () => {
  const set = useSet(Onb.contactsOnboardingHasSupportedAtom);
  return (c: { readonly npub?: Str } | null) =>
    void (c && LCon.isLinkyContact(c) && set(true));
};
export const useAllowTestMints = () => {
  const repo = M.useSettingsRepository();
  return {
    allowTestMints: useV(SS.allowTestMintsAtom),
    setAllowTestMints: (allow: boolean) => {
      const sum = `Allow test mints turned ${allow ? "on" : "off"}`;
      log("settings.allowTestMints", sum, { allowTestMints: allow });
      return PO.runWrite(repo.set("allowTestMints", allow));
    },
  };
};
export interface AmountInput {
  decimalKeyEnabled: boolean;
  inputDisplayValue: Str;
  onKeyPress: (key: string) => void;
  pasteFromClipboard: () => Promise<boolean>;
}
export const useAmountInputKeypad = (p: {
  amount: string;
  displayAmounts: Pick<
    ReturnType<typeof M.useDisplayAmounts>,
    | "applyAmountInputKeyWithDraft"
    | "decimalAmountInputKeyVisible"
    | "displayCurrency"
  >;
  initialDisplayValue?: Str;
  onAmountChange: (amount: string) => void;
  readClipboardText: () => Promise<Str>;
}) => {
  const { displayAmounts: da, amount, initialDisplayValue: init } = p;
  const apply = da.applyAmountInputKeyWithDraft;
  const { decimalAmountInputKeyVisible: dec, displayCurrency: cur } = da;
  const [draft, setDraft] = useState(() =>
    init == null ? null : { amount, cur, v: init },
  );
  const val = draft?.amount === amount && draft.cur === cur ? draft.v : null;
  const commit = (r: { amountSat: string; displayValue: string }) => {
    setDraft({ amount: r.amountSat, cur, v: r.displayValue });
    p.onAmountChange(r.amountSat);
  };
  return {
    decimalKeyEnabled: dec,
    inputDisplayValue: dec ? val : null,
    onKeyPress: (key: string) => commit(apply(amount, val, key)),
    pasteFromClipboard: async () => {
      const s = (await p.readClipboardText())?.trim().replace(",", ".");
      const d = dec ? AT.getDisplayFractionDigits(cur) : 0;
      const re = d > 0 ? new RegExp(`^\\d+(?:\\.\\d{0,${d}})?$`) : /^\d+$/;
      if (s === undefined || !re.test(s)) return false;
      let r = { amountSat: "", displayValue: "" };
      for (const k of s) r = apply(r.amountSat, r.displayValue, k);
      return (commit(r), true);
    },
  };
};
export const useApplyDefaultMint = (serverUrl: string) => {
  const { reg, setStatus: set, t, toast } = M.useUi();
  const { setDefaultMint } = LR.useAtomSuspense(
    DM.defaultMintCommandsAtom,
  ).value;
  return async (mintUrl: string) => {
    const mint = AT.normalizeMintUrl(mintUrl);
    if (!URL.canParse(mint)) return (toast(t("mintUrlInvalid")), false);
    try {
      set(t("mintUpdating"));
      const currentNpub = reg.get(SS.currentNpubAtom);
      const currentNsec = reg.get(SS.currentNsecAtom);
      await DM.updateNpubCashMint({
        currentNpub,
        currentNsec,
        mint,
        serverUrl,
      });
    } catch (e) {
      const miss = String(e ?? "").includes("Missing nsec");
      return (
        toast(t(miss ? "profileMissingNpub" : "mintUpdateFailed")),
        set(null),
        false
      );
    }
    reg.set(DM.npubCashSyncedMintAtom, mint);
    await setDefaultMint(mint);
    return (set(t("mintSaved")), true);
  };
};
export const useCashuDomain = (p: {
  cashuTransfers: readonly LS.TokenTransfer[];
  walletLoaded: boolean;
}) => {
  const xfersRef = useLatest(p.cashuTransfers);
  const cashuTokensHydratedRef = useLatest(p.walletLoaded);
  const known = useRef(new Set<string>());
  return useMemo(() => {
    const has = (raw: string, ok: (t: LS.TokenTransfer) => boolean) => {
      const s = raw.trim();
      if (!s) return false;
      return (
        known.current.has(s) ||
        xfersRef.current.some((t) => t.tokenText === s && ok(t))
      );
    };
    return {
      cashuTokensHydratedRef,
      rememberCashuTokenKnown: (...tokens: readonly string[]) =>
        tokens.forEach((t) => t.trim() && known.current.add(t.trim())),
      isCashuTokenStored: (raw: string) =>
        has(raw, (t) => t.kind === "send" || t.status === "done"),
      isCashuTokenKnownAny: (r: string) =>
        has(r, (t) => !CT.isInterruptedReceive(t)),
    };
  }, [cashuTokensHydratedRef, xfersRef]);
};
type Q = DM.PaymentRequestQuote;
type QOut = DM.QuotePaymentRequestOutcome;
type Pending = Conf.PendingCashuPaymentRequest;
type Reviewed = Pending & { readonly quote: Q };
type Appr = "tap" | "scan";
export const needsPaymentRequestConfirmation = (a: {
  readonly autoPayLimit: number;
  readonly approval: Appr;
  readonly quote: Q | null;
  readonly recipientDiffers: boolean;
}) =>
  !a.quote ||
  a.recipientDiffers ||
  (a.quote._tag === "Lightning" && a.quote.addsMint) ||
  (a.approval === "scan" && a.quote.amount + a.quote.fee > a.autoPayLimit);
const isQ = (o: QOut): o is Q => o._tag === "Direct" || o._tag === "Lightning";
const penReqA = Conf.pendingCashuPaymentRequestAtom;
const { mintInfoRowsAtom: rowsA, mintRuntimeAtom: rtA } = DM;
const useTouchMintInfo = () => {
  const reg = useRegistry();
  const seen = LR.useAtomSuspense(DM.ownerStorageAtom).value.rememberSeenMint;
  return (u: string, now: number) => {
    const url = AT.normalizeMintUrl(u);
    const rows = reg.get(rowsA);
    if (!url || DM.isMintDeleted(rows, url)) return;
    seen(url);
    const next = DM.touchedMintInfoRows(rows, url, now);
    if (next) reg.set(rowsA, next);
  };
};
export const useRefreshMintInfo = () => {
  const reg = useRegistry();
  const fetch = useAsyncAtom(Cmds.linkshuCommandsAtom)?.fetchMintInfo;
  return async (u: string) => {
    const url = AT.normalizeMintUrl(u);
    const online = reg.get(SS.platformAtom).lifecycle.isOnline();
    if (!url || !fetch || !online || DM.isMintDeleted(reg.get(rowsA), url))
      return;
    const rf = reg.get(DM.mintInfoRefreshesAtom);
    if (rf.inFlight.has(url)) return;
    rf.inFlight.add(url);
    const t0 = performance.now();
    const now = AT.nowSeconds();
    const setRt = (latencyMs: number | null) => {
      const v = { lastCheckedAtSec: now, latencyMs };
      reg.update(rtA, (rt) => ({ ...rt, [url]: v }));
    };
    setRt(null);
    try {
      const res = await fetch(url).catch(() => null);
      if (res && Result.isSuccess(res)) {
        const f = CT.mintInfoRowFields(res.success);
        reg.update(rowsA, (r) => DM.refreshedMintInfoRows(r, url, f, now));
        setRt(Math.max(0, Math.round(performance.now() - t0)));
        rf.lastSuccessfulAtSec.set(url, now);
      }
    } finally {
      rf.inFlight.delete(url);
    }
  };
};
export const useMintInfoByUrl = () => LR.useAtomValue(DM.mintInfoByUrlAtom);
export const useMintInfo = () => {
  const rows = LR.useAtomValue(rowsA);
  return {
    isMintDeleted: (u: string) => DM.isMintDeleted(rows, u),
    mintInfoByUrl: useMintInfoByUrl(),
    mintInfoDeduped: LR.useAtomValue(DM.mintInfoDedupedAtom),
    refreshMintInfo: useRefreshMintInfo(),
    touchMintInfo: useTouchMintInfo(),
  };
};
export const useMintRuntime = () => {
  const rt = LR.useAtomValue(rtA);
  return (u: string) => rt[AT.normalizeMintUrl(u)] ?? null;
};
export const useMintIcons = () => {
  const byUrl = useMintInfoByUrl();
  const [failed, setFailed] = LR.useAtom(DM.failedMintIconUrlsAtom);
  return {
    getMintIconUrl: (m: string | null | undefined) =>
      CT.resolveMintIcon(
        m,
        byUrl.get(AT.normalizeMintUrl(m))?.infoJson ?? null,
        failed,
      ),
    markMintIconFailed: (u: string) =>
      setFailed((s) => (s.has(u) ? s : new Set(s).add(u))),
  };
};
export const useDeleteMint = () => {
  const set = LR.useAtomSet(rowsA);
  return (u: string) =>
    set((r) => DM.deletedMintInfoRows(r, AT.normalizeMintUrl(u)));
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
  walletProofs: readonly LS.StoredProof[];
}) => {
  const reg = useRegistry();
  const rows = LR.useAtomValue(rowsA);
  const [touch, refresh] = [useTouchMintInfo(), useRefreshMintInfo()];
  const ref = useLatest({ touch, refresh });
  const ranRef = useRef<string | null>(null);
  const hasFetch = Boolean(
    useAsyncAtom(Cmds.linkshuCommandsAtom)?.fetchMintInfo,
  );
  useEffect(() => {
    const now = AT.nowSeconds();
    const byUrl = reg.get(DM.mintInfoByUrlAtom);
    const rt = reg.get(rtA);
    const okMap = reg.get(DM.mintInfoRefreshesAtom).lastSuccessfulAtSec;
    const sync = (url: string) => {
      if (!url || DM.isMintDeleted(rows, url)) return;
      const ex = byUrl.get(url);
      if (!ex) return ref.current.touch(url, now);
      const ok = okMap.get(url) ?? ex.lastCheckedAtSec ?? 0;
      const tried = rt[AT.normalizeMintUrl(url)]?.lastCheckedAtSec ?? 0;
      if (net && now - ok > 86_400 && (!tried || now - tried > 60))
        void ref.current.refresh(url);
    };
    sync(AT.normalizeMintUrl(def ?? main));
    const enc = CT.getEncounteredMintUrls(proofs);
    if (enc.length) {
      const ded = reg.get(DM.mintInfoDedupedAtom).map((r) => r.canonicalUrl);
      const all = [...enc, ...pre, ...(def ? [def] : []), ...ded];
      for (const u of new Set(all)) {
        const url = u.trim().replace(/\/+$/, "");
        if (!AT.isHiddenTestMint(url, test)) sync(url);
      }
    }
    const sig = CT.buildMintDedupeSignature(rows);
    const next =
      sig && ranRef.current !== sig ? CT.dedupeMintInfoRows(rows) : null;
    if (sig) ranRef.current = sig;
    if (next) reg.set(rowsA, next);
  }, [def, hasFetch, main, net, pre, proofs, ref, reg, rows, test]);
};
export const useDefaultMintUrl = () => LR.useAtomValue(DM.defaultMintAtom);
export const useDefaultMintDisplay = () => {
  const u = useDefaultMintUrl();
  return u ? AT.formatMintHost(u) : null;
};
export const useDefaultMint = () => {
  const cmd = LR.useAtomSuspense(DM.defaultMintCommandsAtom).value;
  const synced = M.useSetting("defaultMint");
  useEffect(() => void cmd.seedOnboardingDefaultMint(), [cmd]);
  useEffect(() => cmd.adoptSyncedDefaultMint(synced), [cmd, synced]);
  return {
    defaultMintChoice: LR.useAtomValue(DM.defaultMintChoiceAtom),
    defaultMintUrl: LR.useAtomValue(DM.defaultMintAtom),
    setDefaultMint: cmd.setDefaultMint,
    suggestDefaultMint: cmd.suggestDefaultMint,
  };
};
export const useRequestMintUrls = (mainMintUrl: string): string[] => {
  const allowTestMints = LR.useAtomValue(SS.allowTestMintsAtom);
  const defaultMintUrl = useDefaultMintUrl();
  const rows = LR.useAtomValue(DM.mintInfoDedupedAtom);
  return useMemo(
    () =>
      CT.requestMintUrls({
        allowTestMints,
        defaultMintUrl,
        mainMintUrl,
        mintUrls: rows.map((e) => e.canonicalUrl),
      }),
    [allowTestMints, defaultMintUrl, mainMintUrl, rows],
  );
};
export const useWalletInventory = () => {
  const allow = LR.useAtomValue(SS.allowTestMintsAtom);
  const read = useAsyncAtom(Cmds.walletReadModelAtom);
  const m = read ?? Cmds.emptyReadModel;
  return useMemo(() => {
    const def = m.operations.filter(CT.isShownDeferredReceive);
    return {
      ...m,
      balances: CT.visibleWalletBalances(m.balances, allow),
      deferredReceives: CT.withoutHiddenTestMints(def, allow),
      loaded: read !== null,
      proofs: CT.withoutHiddenTestMints(m.unspentProofs, allow),
    };
  }, [allow, m, read]);
};
type Inv = ReturnType<typeof useWalletInventory>;
const NO_PROOFS: ReadonlyArray<LS.StoredProof> = [];
export const useOperationProofs = (id: LS.OperationId) =>
  useAsyncAtom(Cmds.operationProofsAtom(id)) ?? NO_PROOFS;
export const usePendingSendsSpentProofs = () =>
  useAsyncAtom(Cmds.pendingSendsSpentProofsAtom) ?? NO_PROOFS;
export const useWalletBalance = (m: string) =>
  useWalletBalanceOf(useWalletInventory(), m);
export const useWalletBalanceOf = ({ balances: b }: Inv, main: string) => {
  const { t } = M.useTranslation();
  const def = LR.useAtomValue(DM.defaultMintAtom);
  const { spendable: bal, total, perMint } = b;
  const plan = DM.planDefaultMintMove(perMint, def, main);
  const mint = AT.normalizeMintUrl(def ?? main);
  const host = mint && plan ? AT.formatMintHost(mint) : null;
  const lbl = host ? t("cashuMeltToMainMint").replace("{mint}", host) : null;
  return {
    canPayWithCashu: bal > 0,
    cashuBalance: bal,
    cashuBalanceAfterMelt: Math.max(bal, plan?.maxBalanceAfterMove ?? 0),
    cashuHasMultipleAcceptedMints:
      new Set(perMint.map((m) => AT.normalizeMintUrl(m.mint))).size > 1,
    cashuIsBusy: LR.useAtomValue(DM.walletOpRunningAtom),
    cashuMeltToMainMintButtonLabel: lbl,
    cashuTotalBalance: total,
    mintBalances: perMint,
  };
};
export const useCashuTokenMessageInfo = () =>
  useCashuTokenMessageInfoOf(useWalletInventory());
export const useCashuTokenMessageInfoOf = (inv: Inv) => {
  const allow = LR.useAtomValue(SS.allowTestMintsAtom);
  const { unspentProofs: u, operations: o, transfers: x } = inv;
  return useMemo(() => {
    const taken = CT.takenTokenProofs(x, o);
    const sent = CT.sentTokenClaims(x, u);
    const recv = CT.receivedTokenProofs(x);
    return (s: string) =>
      CT.getCashuTokenMessageInfo(s, taken, allow, sent, recv);
  }, [allow, o, u, x]);
};
type Chat = Pending["chat"];
type StartOpts = Pick<
  Pending,
  "isPaymentAuthorized" | "onPaid" | "recipientName" | "summary"
>;
interface Params extends Omit<SendingUiParams, "routeKind"> {
  autoPayLimit: number;
  chatMessages: readonly AT.LocalNostrMessage[];
  contacts: readonly AT.ContactRowLike[];
  currentNpub: Str;
  latestMessages: () => readonly AT.LocalNostrMessage[];
  mainMintUrl: string;
  nostrMessagesLocal: readonly AT.LocalNostrMessage[];
  nostrMessagesRecent: readonly AT.LocalNostrMessage[];
  openChat: (id: S.ContactId) => void;
  saveNpubContact: (npub: string) => SavedNpubContact | null;
  selectedChatContact: { readonly isUnknownContact?: boolean } | null;
  selectedContact: AT.ContactRowLike | null;
  walletOpRunning: boolean;
}
const PAY_ERR: Partial<Record<string, I18nKey>> = {
  NetworkError: "payNetworkError",
  AuthorizationChanged: "payApprovalChanged",
  MissingIdentity: "profileMissingNpub",
  InvalidContact: "payFailed",
  NoTransport: "paymentRequestNoTransport",
  InsecureTransport: "paymentRequestInsecureTransport",
  LockingUnsupported: "paymentRequestLockUnsupported",
};
const cHex = (c: AT.ContactRowLike) =>
  Linkstr.decodeNpub(AT.normalizeNpubIdentifier(c.npub ?? "") ?? "");
const replyOf = (m: AT.LocalNostrMessage): ReplyContext | null => {
  const replyToId = (m.rumorId ?? "").trim();
  if (!replyToId) return null;
  const rootMessageId = (m.rootMessageId ?? "").trim() || replyToId;
  return { replyToId, rootMessageId, replyToContent: m.content.trim() || null };
};
const hostOf = (url: string | null) => {
  try {
    return url ? new URL(url).hostname || null : null;
  } catch {
    return null;
  }
};
export const useCashuPaymentRequests = (p: Params) => {
  const { setStatus: set, t } = p;
  const reg = useRegistry();
  const cmds = usePaymentsCommands();
  const runExcl = M.useExclusiveRun();
  const cRef = useLatest(p.contacts);
  const openSaved = M.useSetNavIntent("openSavedContactNpub");
  const touchMint = useTouchMintInfo();
  const reqMints = useRequestMintUrls(p.mainMintUrl);
  const mintInfo = useMintInfoByUrl();
  const { balances } = useWalletInventory();
  const pending = useV(penReqA);
  const setPen = (v: Pending | null) => reg.set(penReqA, v);
  const noStore = () => set(`${t("errorPrefix")}: Cashu storage is not ready`);
  const findHex = (h: Str) =>
    h ? (cRef.current.find((c) => cHex(c) === h) ?? null) : null;
  const ensureC = (req: PayReq, open: boolean) => {
    const hex = LCon.normalizePubkeyHex(req.transportPubkeyHex);
    const ex = findHex(hex);
    if (!hex || ex?.id) return ex;
    const pk = Linkstr.parsePubkey(hex);
    const saved = pk ? p.saveNpubContact(Linkstr.encodeNpub(pk)) : null;
    if (saved?.created && open) openSaved(saved.npub);
    return saved?.contact ?? null;
  };
  const findMsg = (req: PayReq, cid: string) => {
    const enc = req.encodedRequest.trim();
    const tid = cid.trim();
    if (!tid || (!req.requestId && !enc)) return null;
    const all = [
      ...p.chatMessages,
      ...p.nostrMessagesRecent,
      ...p.nostrMessagesLocal,
    ];
    const match = (m: AT.LocalNostrMessage) => {
      const ok = m.contactId.trim() === tid && m.direction.trim() === "in";
      if (!ok || !(m.rumorId ?? "").trim()) return false;
      const x = CT.parseCashuPaymentRequestMessage(m.content);
      if (!x) return false;
      return req.requestId
        ? x.requestId === req.requestId
        : x.encodedRequest.trim() === enc;
    };
    return all.reverse().find(match) ?? null;
  };
  const pay = async (rev: Reviewed) => {
    const { chat, onPaid, quote: q, recipientDiffers: diff, request: r } = rev;
    if (!cmds) return noStore();
    if (q._tag === "Lightning" && q.addsMint)
      touchMint(q.targetMint, AT.nowSeconds());
    const useChat = chat !== null && !diff;
    const nostr = r.preferredTransport === "nostr";
    const rec = !nostr ? null : useChat ? chat.contact : ensureC(r, !onPaid);
    if (!rec && r.transportPostUrl === null)
      return set(t("paymentRequestUnknownContact"));
    const msg = useChat ? chat.message : rec?.id ? findMsg(r, rec.id) : null;
    const contact = PO.paidOverlayContact(rec);
    p.showPaymentSending({ direction: "out", amountSat: q.amount, contact });
    const auth = rev.isPaymentAuthorized;
    const replyContext = msg ? replyOf(msg) : null;
    const reqArgs = { request: r, quote: q, recipient: rec, replyContext };
    const out = await cmds.payPaymentRequest({
      ...reqArgs,
      ...(auth && { isPaymentAuthorized: auth }),
    });
    p.dismissPaymentSending();
    if (out._tag === "Paid") {
      const fb = hostOf(r.transportPostUrl) || r.description || t("appTitle");
      const name = (rec?.name ?? "").trim() || fb;
      showPaid(
        p,
        out.receipt.amount,
        out.queued ? "paidQueuedTo" : "paidSentTo",
        { name, contact },
      );
      p.rememberFirstPayment();
      if (onPaid) onPaid();
      else if (out.contactId) p.openChat(out.contactId);
    } else if (out._tag === "Failed") {
      const pts = p.formatDisplayedAmountParts(
        q._tag === "Lightning" ? q.moveAmount : q.amount,
      );
      if (out.movedTo !== null)
        set(
          paymentCopy(
            t("paymentRequestMovedNotPaid"),
            pts,
            AT.formatMintHost(out.movedTo),
          ),
        );
      else
        set(
          out.insufficient
            ? t("payInsufficient")
            : `${t("payFailed")}: ${out.detail}`,
        );
    } else {
      const k = PAY_ERR[out._tag];
      if (k) set(t(k));
    }
  };
  const reportUnpayable = (o: Exclude<QOut, Q>) => {
    if (o._tag === "Insufficient" || o._tag === "NeedsMintMove")
      return p.reportShortfall(o);
    const fb = t(PAY_ERR[o._tag] ?? "payNetworkError");
    set(o._tag === "Failed" ? `${t("payFailed")}: ${o.detail}` : fb);
  };
  const quoteReq = (req: PayReq, amt: number) =>
    cmds
      ? cmds.quotePaymentRequest(req, amt)
      : (noStore(), Promise.resolve(null));
  const start = (
    request: PayReq,
    chat: Chat,
    approval: Appr,
    opts: StartOpts = {},
  ) =>
    runExcl(async () => {
      if (p.walletOpRunning) return;
      const own = LCon.normalizePubkeyHex(
        Linkstr.decodeNpub(p.currentNpub ?? ""),
      );
      if (own && own === request.transportPubkeyHex) {
        const pts = p.formatDisplayedAmountParts(request.amount ?? 0);
        return p.showPaidOverlay(
          paymentCopy(t("paymentRequestSelfPayment"), pts),
        );
      }
      const tp = request.transportPubkeyHex;
      if (!tp && !request.transportPostUrl)
        return set(t("paymentRequestNoTransport"));
      const cPk = chat ? Linkstr.decodeNpub(chat.contact.npub ?? "") : null;
      const recipientDiffers = chat !== null && tp !== null && tp !== cPk;
      const found = (findHex(LCon.normalizePubkeyHex(tp))?.name ?? "").trim();
      const name = opts.recipientName || found;
      const base = {
        request,
        chat,
        recipientDiffers,
        ...opts,
        ...(name && { recipientName: name }),
      };
      if (request.amount === null)
        return setPen({ ...base, quote: null, insufficientAmount: null });
      const out = await quoteReq(request, request.amount);
      if (!out) return;
      if (!isQ(out)) return reportUnpayable(out);
      const rev = { ...base, quote: out, insufficientAmount: null };
      const a = {
        autoPayLimit: p.autoPayLimit,
        approval,
        quote: out,
        recipientDiffers,
      };
      return needsPaymentRequestConfirmation(a) ? setPen(rev) : pay(rev);
    });
  return {
    canPayCashuRequest: (req: PayReq) => {
      if (req.lockTo !== null) return false;
      const sendFee = (m: string, a: number) =>
        DM.sendFeeAllowance(
          CT.getMintFeePpk(mintInfo.get(AT.normalizeMintUrl(m))?.feesJson),
          a,
        );
      const plan = DM.planPaymentRequestMint({
        amount: req.amount ?? 1,
        acceptedMints: req.mintUrls,
        allowTestMints: reg.get(SS.allowTestMintsAtom),
        balances,
        defaultMint: reg.get(DM.defaultMintAtom),
        mainMintUrl: p.mainMintUrl,
        userMints: reqMints,
        sendFee,
      });
      return plan._tag === "Direct" || plan._tag === "NeedsMintMove";
    },
    closeCashuPaymentRequestConfirmation: () =>
      void (!p.walletOpRunning && setPen(null)),
    confirmCashuPaymentRequest: () =>
      runExcl(async () => {
        const cur = reg.get(penReqA);
        if (!cur || cur.quote === null || p.walletOpRunning) return;
        return (setPen(null), pay({ ...cur, quote: cur.quote }));
      }),
    enterCashuPaymentRequestAmount: (amt: number) =>
      runExcl(async () => {
        const cur = reg.get(penReqA);
        if (!cur || cur.quote !== null || p.walletOpRunning) return;
        const out = await quoteReq(cur.request, amt);
        if (!out) return;
        if (isQ(out))
          return setPen({ ...cur, quote: out, insufficientAmount: null });
        if (out._tag === "Insufficient")
          return setPen({ ...cur, insufficientAmount: amt });
        return (setPen(null), reportUnpayable(out));
      }),
    onPayChatPaymentRequest: async (msg: AT.LocalNostrMessage, req: PayReq) => {
      const sc = p.selectedChatContact;
      if (!sc || sc.isUnknownContact || !p.selectedContact) return;
      const chat = { message: { ...msg }, contact: { ...p.selectedContact } };
      const isPaymentAuthorized = () => {
        const c = cRef.current.find((x) => x.id === chat.contact.id) ?? null;
        return CT.isCurrentChatPaymentRequest(
          chat.message,
          req,
          chat.contact,
          p.latestMessages(),
          c,
        );
      };
      if (!isPaymentAuthorized()) return set(t("paymentRequestChanged"));
      await start({ ...req }, chat, "tap", { isPaymentAuthorized });
    },
    payCashuPaymentRequest: (req: PayReq) => start(req, null, "scan"),
    payOnchainTransferPaymentRequest: (
      r: PayReq,
      o: DM.OnchainTransferPaymentOptions,
    ) => start(r, null, "tap", o),
    pendingCashuPaymentRequestConfirmation: pending,
  };
};
export const useContactPayMethod = (p: {
  payWithCashuEnabled: boolean;
  routeKind: string;
  selectedContactLnAddress: string;
  selectedContactNpub: string;
  setContactPayMethod: (m: null | "cashu" | "lightning") => void;
}) => {
  const set = useLatest(p.setContactPayMethod);
  const m =
    p.routeKind !== "contactPay"
      ? null
      : p.payWithCashuEnabled && p.selectedContactNpub.trim()
        ? "cashu"
        : "lightning";
  useEffect(() => set.current(m), [m, set]);
};
export const useOwnNprofile = (currentNpub: string | null) => {
  const readRelays = LR.useAtomValue(LR.linkstrConfigAtom)?.readRelays;
  const pubkey = Linkstr.decodeNpub(currentNpub ?? "");
  return pubkey && readRelays
    ? Linkstr.encodeNprofile(pubkey, readRelays)
    : null;
};
type SendArg = { clearDraft: boolean; text: string };
export const useContactPaymentRequest = (p: {
  currentNpub: string | null;
  leaveTo: (dest: "chat" | "contact", id: S.ContactId) => void;
  logPaymentEvent: (e: AT.LoggedPaymentEventParams) => void;
  mainMintUrl: string;
  payAmount: string;
  contactId: S.ContactId | null;
  selectedContact: AT.ContactRowLike | null;
  sendChatMessage: (o: SendArg) => Promise<Messa.ChatSendOutcome>;
  setStatus: (m: string | null) => void;
  t: Translate;
}) => {
  const readBack = M.useReadNavIntent("contactPayBackToChat");
  const mintUrls = useRequestMintUrls(p.mainMintUrl);
  const recipientNprofile = useOwnNprofile(p.currentNpub);
  return async (opt?: { note?: string | null }) => {
    const { contactId: id, selectedContact: c, t, setStatus: set } = p;
    if (id === null || !c) return;
    const note = (opt?.note ?? "").trim() || null;
    const amount = Number.parseInt(p.payAmount.trim(), 10);
    if (!Number.isFinite(amount) || amount <= 0)
      return set(t("payInvalidAmount"));
    if (!AT.normalizeNpubIdentifier(c.npub ?? ""))
      return set(t("chatMissingContactNpub"));
    if (!recipientNprofile) return set(t("profileMissingNpub"));
    const requestId = PaymentRequestId.make(AT.makeLocalId());
    const requestText = CT.buildCashuPaymentRequestMessage({
      amount,
      description: note,
      mintUrls,
      recipientNprofile,
      requestId,
    });
    const msg = { clearDraft: false, text: requestText };
    if ((await p.sendChatMessage(msg)) !== "enqueued") return;
    const details = { mintUrls, recipientNprofile, requestId, requestText };
    p.logPaymentEvent({
      amount,
      contactId: id,
      details,
      direction: "in",
      method: "cashu_chat",
      mint: mintUrls[0] ?? null,
      note,
      status: "ok",
      transactionId: S.transactionIdForRequest(requestId),
      unit: "sat",
    });
    p.leaveTo((readBack() ?? "") === id ? "chat" : "contact", id);
  };
};
type BPO = Omit<
  ReturnType<typeof Messa.useBankPaymentOfferSettlement>,
  "respondToBankPaymentOfferWithGroupState"
>;
interface ContactPayParams extends SendingUiParams, BPO {
  cashuBalance: number;
  contactPayMethod: "cashu" | "lightning" | null;
  contacts: readonly AT.ContactRowLike[];
  payAmount: string;
  pushToast: (m: string) => void;
  respondToBankPaymentOfferWithGroupState: (
    m: AT.LocalNostrMessage,
    s: "settled",
  ) => Promise<boolean>;
  settleOnlyEnqueuedTokens?: boolean;
  selectedContact: (AT.ContactRowLike & { id?: S.ContactId | null }) | null;
  openChat: (id: S.ContactId) => void;
  openLnAddressPay: (ln: string) => void;
  setLnAddressPay: ReturnType<typeof useLnAddressPayDraft>["setLnAddressPay"];
  walletOpRunning: boolean;
}
export const useContactPayments = (p: ContactPayParams) => {
  const { t, setStatus: set, pushToast: toast } = p;
  const cmd = usePaymentsCommands();
  const sup = useRememberLinkySupport();
  const send = async (args: DM.ContactPayment) => {
    if (!cmd) return (set(`${t("errorPrefix")}: ${NO_STORE}`), null);
    const { amountSat, contact: c } = args;
    const name =
      (c.name ?? "").trim() || (c.lnAddress ?? "").trim() || t("appTitle");
    const oc = PO.paidOverlayContact(c);
    p.showPaymentSending({ direction: "out", amountSat, contact: oc });
    const o = await cmd.payContact(args);
    p.dismissPaymentSending();
    if (o._tag === "Sent") {
      for (const err of o.publishErrors) toast(`${t("payFailed")}: ${err}`);
      const tpl = o.queued ? "paidQueuedTo" : "paidSentTo";
      showPaid(p, o.receipt.amount, tpl, { name, contact: oc });
      p.rememberFirstPayment();
      sup(c);
      p.openChat(o.contactId);
      return o.queued ? ("stored" as const) : ("enqueued" as const);
    }
    reportPayFailure(p, o);
    return null;
  };
  return {
    paySelectedContact: async (opt?: { note?: string | null }) => {
      const c = p.selectedContact;
      if (p.walletOpRunning || p.routeKind !== "contactPay" || !c) return;
      const note = (opt?.note ?? "").trim() || null;
      const amt = Number.parseInt(p.payAmount.trim(), 10);
      if (!Number.isFinite(amt) || amt <= 0) return set(t("payInvalidAmount"));
      if (amt > p.cashuBalance && cmd) {
        const f = await cmd.fundsFor(amt);
        if (f._tag !== "Covered") return p.reportShortfall(f);
      }
      if (p.contactPayMethod === "lightning") {
        const ln = (c.lnAddress ?? "").trim();
        const contactId = c.id;
        if (!ln || !contactId) return set(t("payMissingLn"));
        p.setLnAddressPay({ amount: `${amt}`, note: note ?? "", contactId });
        return p.openLnAddressPay(ln);
      }
      await send({ contact: c, amountSat: amt, memo: note });
    },
    settleBankPaymentOffer: async (m: AT.LocalNostrMessage) => {
      if (p.walletOpRunning) return;
      const offer = p.getBankPaymentOfferForSettlement(m);
      if (!offer) return set(t("spdPaymentOfferFailed"));
      if (p.isBankPaymentOfferCanceled(offer.offerId))
        return set(t("bankPaymentOfferStatusCanceled"));
      if (!offer.amountSat) return set(t("payInvalidAmount"));
      const cid = m.contactId.trim();
      const contact = p.contacts.find((c) => (c.id ?? "").trim() === cid);
      if (!contact) return set(t("contactNotFound"));
      const sent = await send({
        contact,
        amountSat: offer.amountSat,
        logCompletedOnly: true,
        paymentNoticeContext: "bank_payment_offer",
        paymentNoticeOfferId: offer.offerId,
      });
      if (!sent) return;
      if (sent === "stored" && p.settleOnlyEnqueuedTokens)
        return set(t("bankPaymentOfferSettleNotSent"));
      await p.respondToBankPaymentOfferWithGroupState(m, "settled");
    },
  };
};
export type SubscribeReconnect = (listener: () => void) => () => void;
const useResumeOnLaunchAndOnline = (
  resume: (() => void) | null | undefined,
  sub: SubscribeReconnect,
) => {
  const ranRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!resume) return;
    if (ranRef.current !== resume) (ranRef.current = resume)();
    return sub(resume);
  }, [resume, sub]);
};
const useResumedPoll = <T>(
  ready: T | null,
  run: (v: T) => Promise<void>,
  sub: SubscribeReconnect,
  active: boolean,
  getDelay: (t0: number, n: number) => number,
  key?: string,
) => {
  const ref = useLatest({ run, getDelay });
  const busy = useRef<Promise<void> | null>(null);
  const pass = useMemo(() => {
    const clear = () => (busy.current = null);
    return ready
      ? () => (busy.current ??= ref.current.run(ready).finally(clear))
      : null;
  }, [ready, ref]);
  useResumeOnLaunchAndOnline(pass, sub);
  useEffect(() => {
    if (!active || !pass) return;
    const t0 = Date.now();
    let dead = false;
    let n = 0;
    let t: ReturnType<typeof setTimeout> | undefined;
    const go = () => (t = setTimeout(tick, ref.current.getDelay(t0, n++)));
    const tick = () => void pass().then(() => !dead && go());
    (key !== undefined ? tick : go)();
    return () => {
      dead = true;
      clearTimeout(t);
    };
  }, [active, key, pass, ref]);
};
export const useDeferredReceiveRetry = (
  p: ReceiveUiParams & {
    deferredCount: number;
    runQueued: DM.RunQueuedTask;
    onlineReady: boolean;
    resumeDeferredCashuReceives: Cmds.ResumeDeferredCashuReceives | null;
    subscribeReconnect: SubscribeReconnect;
  },
) =>
  useResumedPoll(
    p.onlineReady ? p.resumeDeferredCashuReceives : null,
    async (resume) => {
      try {
        const res = await p.runQueued(resume, { background: true });
        const recs = res.flatMap((x) => x.receipt ?? []);
        for (const r of recs) recordReceive(p, r);
        const sats = recs.filter((r) => r.unit === "sat");
        const sum = sats.reduce((a, r) => a + r.amount, 0);
        if (sats.length) showPaid(p, sum, "paidReceived", { dir: "in" });
      } catch (e) {
        const error = AT.getUnknownErrorMessage(e, "resumeDeferred failed");
        const sum = "A retry of tokens kept for their mint stopped early";
        log("receive.resumeDeferredRejected", sum, { error });
      }
    },
    p.subscribeReconnect,
    p.deferredCount > 0,
    (_, n) => Math.min(30_000 * 2 ** n, 600_000),
  );
const KEY = AT.FIAT_RATES_CACHE_STORAGE_KEY;
type KV = Pick<KeyValuePort, "getItem" | "setItem">;
export const useFiatRatesSync = (canRunNetworkWork: boolean, cache: KV) => {
  const set = useSet(Conf.fiatRatesAtom);
  useEffect(() => {
    const read = () => LS.decodeFiatRates(cache.getItem(KEY));
    set(read());
    if (!canRunNetworkWork) return;
    const ac = new AbortController();
    const sync = async () => {
      const cached = read();
      set(cached);
      if (!LS.isFiatRatesStale(cached)) return;
      const next = await LS.fetchFiatRates(ac.signal).catch(() => null);
      if (!next || ac.signal.aborted) return;
      cache.setItem(KEY, JSON.stringify(next));
      set(next);
    };
    void sync();
    const id = setInterval(() => void sync(), AT.FIAT_RATES_TTL_MS);
    return () => (ac.abort(), clearInterval(id));
  }, [cache, canRunNetworkWork, set]);
};
export const useInterruptedReceiveRecovery = (p: {
  cashuTransfers: readonly LS.TokenTransfer[];
  messages: readonly AT.LocalNostrMessage[];
  ready: boolean;
  saveCashuFromText: (t: string, o?: SaveCashuFromTextOptions) => Promise<void>;
}) => {
  const ref = useLatest(p);
  const ran = useRef(false);
  useEffect(() => {
    if (!p.ready || ran.current) return;
    ran.current = true;
    const { cashuTransfers, messages, saveCashuFromText } = ref.current;
    const carried = new Set(
      messages.flatMap((m) =>
        m.direction === "in" ? [CT.extractCashuTokenFromText(m.content)] : [],
      ),
    );
    for (const t of cashuTransfers)
      if (CT.isInterruptedReceive(t) && !carried.has(t.tokenText))
        void saveCashuFromText(t.tokenText, { automatic: true });
  }, [p.ready, ref]);
};
const failedAt = new Map<string, number>();
type State = LS.LightningFeeProbeResult | "failed" | "pending";
const pick = (m: string) =>
  AT.isTestMintUrl(m)
    ? null
    : (AT.PRODUCTION_MINTS.map(AT.normalizeMintUrl).find((c) => c !== m) ??
      null);
export const useLightningFeeProbe = (
  probe: Cmds.ProbeLightningFee | null,
  mint: string | null,
) => {
  const [byMint, setByMint] = useState<Record<string, State>>({});
  useEffect(() => {
    if (!probe || !mint || byMint[mint]) return;
    const set = (v: State) => setByMint((p) => ({ ...p, [mint]: v }));
    const at = failedAt.get(mint);
    const probeMint =
      at != null && Date.now() - at < 600_000 ? null : pick(mint);
    if (!probeMint) return set("failed");
    const fail = () => {
      failedAt.set(mint, Date.now());
      set("failed");
    };
    set("pending");
    void probe({ mint, probeMint }).then(
      (o) => (Result.isSuccess(o) ? set(o.success) : fail()),
      fail,
    );
  }, [byMint, mint, probe]);
  return (mint ? byMint[mint] : undefined) ?? ("pending" as const);
};
export const useLnAddressPayDraft = () => {
  const [d, set] = LR.useAtom(DM.lnAddressPayAtom);
  const setters = useMemo(
    () => ({
      setLnAddressPayAmount: (a: SetStateAction<string>) =>
        set((c) => ({
          ...c,
          amount: typeof a === "function" ? a(c.amount) : a,
        })),
      setLnAddressPayNote: (note: string) => set((c) => ({ ...c, note })),
      setLnAddressPayContactId: (contactId: S.ContactId | null) =>
        set((c) => ({ ...c, contactId })),
      setLnAddressPay: set,
    }),
    [set],
  );
  return { lnAddressPayAmount: d.amount, lnAddressPayNote: d.note, ...setters };
};
export const useKnownLnAddressPayContact = (route: string) => {
  const id = useV(DM.lnAddressPayAtom, (d) => d.contactId);
  const cs = useV(contactsAtom);
  const pics = CS.useNostrPictureByNpub();
  const hit = id ? (cs.find((x) => x.id === id) ?? null) : null;
  const c = route === "lnAddressPay" ? hit : null;
  return {
    knownLnAddressPayContact: c,
    knownLnAddressPayContactPictureUrl: LCon.contactPictureUrl(
      AT.normalizeNpubIdentifier(c?.npub ?? ""),
      pics,
    ),
  };
};
const penA = Conf.pendingLightningInvoiceAtom;
const quoA = Conf.lightningInvoiceQuoteAtom;
const postA = Conf.postPaySaveContactAtom;
const invPay = (k: DM.PayInvoiceOutcome["_tag"]): DM.LightningInvoicePayment =>
  k === "Paid"
    ? "paid"
    : /Pending|Failed|NetworkError/.test(k)
      ? "unknown"
      : "notSent";
export const useLightningPayments = (
  p: SendingUiParams & { leaveToWallet: () => void },
) => {
  const { t, setStatus: set } = p;
  const reg = useRegistry();
  const cmd = usePaymentsCommands();
  const sup = useRememberLinkySupport();
  const pen = useV(penA);
  const [round, requote] = useReducer((r: number) => r + 1, 0);
  const { knownLnAddressPayContact: contact } = useKnownLnAddressPayContact(
    p.routeKind,
  );
  useEffect(() => {
    if (!pen || pen.amountSat === null || !cmd) return reg.set(quoA, null);
    const { invoice } = pen;
    const ac = new AbortController();
    const setQ = (outcome: DM.QuoteLightningInvoiceOutcome | "pending") =>
      !ac.signal.aborted && reg.set(quoA, { invoice, outcome });
    const fail = (e: unknown) => {
      const detail = AT.getUnknownErrorMessage(e, "quote failed");
      setQ({ _tag: "Failed", detail });
    };
    setQ("pending");
    void cmd.quoteLightningInvoice(invoice).then(setQ, fail);
    return () => ac.abort();
  }, [cmd, pen, reg, round]);
  const noCmd = () => set(`${t("errorPrefix")}: ${NO_STORE}`);
  const payInv = async (inv: string, opts?: DM.PayInvoiceOptions) => {
    if (!cmd) return (noCmd(), "Invalid" as const);
    const prev = LS.getLightningInvoicePreview(inv.trim());
    const amt = prev?.amountSat ?? opts?.amountSat ?? null;
    p.showPaymentSending({ direction: "out", amountSat: amt });
    const o = await cmd.payLightningInvoice(inv, opts);
    p.dismissPaymentSending();
    if (o._tag === "Paid") {
      showPaid(p, o.receipt.paidAmount, "paidSent");
      p.rememberFirstPayment();
    } else if (!reportPayFailure(p, o, true)) return o._tag;
    if (/^(manual|lnInvoice)Pay$/.test(p.routeKind)) p.leaveToWallet();
    return o._tag;
  };
  return {
    payLightningInvoiceWithCashu: async (inv: string, amt?: number) =>
      invPay(await payInv(inv, amt != null ? { amountSat: amt } : undefined)),
    payLightningAddressWithCashu: async (
      lnAddress: string,
      amountSat: number,
      comment: string | null = null,
      preview: LS.LnurlPayPreview | null = null,
    ) => {
      if (!cmd) return noCmd();
      const oc = PO.paidOverlayContact(contact);
      p.showPaymentSending({ direction: "out", amountSat, contact: oc });
      const args = { lnAddress, amountSat, contact, comment, preview };
      const o = await cmd.payLightningAddress(args);
      p.dismissPaymentSending();
      if (o._tag === "Paid") {
        const paid = o.receipt.paidAmount;
        const { lightningAddress: ln, successAction: sa } = o;
        p.rememberFirstPayment();
        sup(contact);
        const name =
          (contact?.name ?? "").trim() ||
          LS.getLnurlPayDisplayText(lnAddress.trim());
        showPaid(p, paid, "paidSentTo", { name, contact: oc });
        if (sa?.tag === "message")
          set(t("lnurlSuccessActionMessage").replace("{message}", sa.message));
        else if (sa?.tag === "url") {
          const msg = t("lnurlSuccessActionUrl");
          const d = sa.description ?? "";
          set(msg.replace("{description}", d).replace("{url}", sa.url));
        }
        if (ln && !contact?.id)
          reg.set(postA, { lnAddress: ln, amountSat: paid });
      } else if (!reportPayFailure(p, o, true)) return;
      p.leaveToWallet();
    },
    closeLightningInvoiceConfirmation: () => reg.set(penA, null),
    confirmLightningInvoicePayment: async () => {
      if (!pen) return;
      const inv = pen.invoice;
      const st = reg.get(quoA);
      const q = st?.invoice === inv ? st.outcome : null;
      const quote = q && q !== "pending" && q._tag === "Quoted" ? q : undefined;
      const ended = await payInv(inv, { quote });
      if (ended === "Paid" || ended === "Pending") reg.set(penA, null);
      else requote();
    },
  };
};
type St = { error: Str; preview: LS.LnurlPayPreview | null; target: string };
export const useLnurlPayPreview = (raw: string, proxyOrigin: Str) => {
  const [st, setSt] = useState<St>({ error: null, preview: null, target: "" });
  const target = raw.trim();
  const loaded = target !== "" && st.target === target;
  const preview = loaded ? st.preview : null;
  useEffect(() => {
    if (!target) return;
    const ac = new AbortController();
    const put = (p: LS.LnurlPayPreview | null, error: Str) =>
      !ac.signal.aborted && setSt({ error, preview: p, target });
    const fb = CT.lnurlProxyFallback(proxyOrigin);
    void LS.fetchLnurlPayPreview(target, fb).then(
      (p) => put(p, null),
      (e: unknown) => put(null, AT.getUnknownErrorMessage(e, "LNURL error")),
    );
    return () => ac.abort();
  }, [proxyOrigin, target]);
  const min = preview?.minSendableSat;
  return {
    error: loaded ? st.error : null,
    fixedAmountSat: preview && min === preview.maxSendableSat ? min : null,
    loading: target !== "" && !loaded,
    preview,
  };
};
export const getLnurlPayAmountRangeError = (
  p: LS.LnurlPayPreview | null,
  amt: number,
  t: Translate,
) =>
  !p || !Number.isFinite(amt) || amt <= 0
    ? null
    : amt < p.minSendableSat
      ? t("lnurlPayAmountTooLow").replace("{min}", `${p.minSendableSat}`)
      : amt > p.maxSendableSat
        ? t("lnurlPayAmountTooHigh").replace("{max}", `${p.maxSendableSat}`)
        : null;
const { pendingLnurlWithdrawAtom: reqA, lnurlWithdrawBusyAtom: busyA } = Conf;
export const useLnurlWithdraw = (p: {
  defaultMintUrl: Str;
  setStatus: SetStatus;
  startBackgroundTopup: ReturnType<typeof useTopupFlow>["startBackgroundTopup"];
  t: Translate;
}) => {
  const { t, setStatus: set } = p;
  const reg = useRegistry();
  return {
    closeLnurlWithdrawConfirmation: () =>
      void (!reg.get(busyA) && reg.set(reqA, null)),
    confirmLnurlWithdraw: async () => {
      const req = reg.get(reqA);
      if (!req || reg.get(busyA)) return;
      const { config: cfg } = reg.get(SS.platformAtom);
      const mint = AT.normalizeMintUrl(p.defaultMintUrl ?? cfg.mainMintUrl);
      if (!mint) return set(t("topupInvoiceFailed"));
      reg.set(busyA, true);
      try {
        set(t("lnurlWithdrawPreparing"));
        const { amountSat, callback, k1 } = req;
        const res = await p.startBackgroundTopup({ amountSat, mint });
        if (Result.isFailure(res))
          return set(M.formatErrorStatus(t, res.failure));
        const fb = CT.lnurlProxyFallback(cfg.lnurlProxyOrigin);
        const invoice = res.success.invoice;
        await LS.redeemLnurlWithdraw({ callback, invoice, k1 }, fb);
        reg.set(reqA, null);
        set(t("lnurlWithdrawPending"));
      } catch (e) {
        set(M.formatErrorStatus(t, e, t("lnurlWithdrawFailed")));
      } finally {
        reg.set(busyA, false);
      }
    },
  };
};
export interface UseMeltRecoveryParams {
  online: boolean;
  operations: ReadonlyArray<LS.StoredOperation>;
  pushToast: (m: string) => void;
  records: ReadonlyArray<S.TransactionRecord>;
  resumePendingCashuMelts: Cmds.ResumePendingCashuMelts | null;
  subscribeReconnect: SubscribeReconnect;
  t: Translate;
  transactions: Pick<S.TransactionsRepository, "update">;
  visible: boolean;
}
const report = CT.reportMeltHistoryResolved;
export const useMeltRecovery = (p: UseMeltRecoveryParams) => {
  const { operations: ops, records: recs, t } = p;
  const closed = ops.flatMap((o) => CT.settledMeltOfOperation(o) ?? []);
  const pend = ops.filter((o) => o.kind === "melt" && o.status === "pending");
  const isStale = (r: S.TransactionRecord) =>
    r.status === "pending" &&
    closed.some((m) => CT.isPendingTransactionOf(r, m));
  const ids = [
    ...pend.map((o) => o.id),
    ...recs.filter(isStale).map((r) => r.id),
  ];
  const key = ids.sort().join(",");
  useResumedPoll(
    p.resumePendingCashuMelts,
    async (resume) => {
      const res = await resume().catch((e: unknown) =>
        console.warn("[linky][melt] resumePending failed", e),
      );
      if (!res) return;
      const fromRes = res.flatMap((r) => CT.settledMeltOfResult(r) ?? []);
      const settled = [...fromRes, ...closed];
      for (const r of recs) {
        if (r.status !== "pending") continue;
        const m = settled.find((s) => CT.isPendingTransactionOf(r, s));
        if (!m) continue;
        try {
          await Effect.runPromise(p.transactions.update(r.id, m.patch));
          const { quoteId, patch } = m;
          report({ quoteId, status: patch.status, transactionId: r.id });
        } catch (e) {
          console.warn("[linky][melt] history update failed", e);
        }
      }
      for (const { patch } of fromRes) {
        const msg =
          patch.status === "ok" ? "payPendingPaid" : "payPendingFailed";
        p.pushToast(t(msg));
      }
    },
    p.subscribeReconnect,
    key !== "" && p.visible && p.online,
    (t0) => (Date.now() - t0 < 60_000 ? 3_000 : 30_000),
    key,
  );
};
export type { ConfirmedMintMove, MintMove } from "../state/wallet";
const UN = { _tag: "Unavailable" } as const;
export const useMoveMintFunds = (opt?: {
  readonly exactEstimates?: boolean;
}) => {
  const exact = opt?.exactEstimates ?? false;
  const cmd = useAsyncAtom(DM.moveFundsCommandsAtom);
  const { formatDisplayedAmountParts: parts } = M.useDisplayAmounts();
  const { setStatus: set, t } = M.useUi();
  const priceMintMove = async (move: DM.MintMove) =>
    cmd ? cmd.estimateMintMove(move, { exact }) : UN;
  return {
    priceMintMove,
    estimateMintMove: async (move: DM.MintMove) => {
      const o = await priceMintMove(move);
      if (o._tag === "Estimated") return o.estimate;
      set(
        o._tag === "Unavailable"
          ? t("mintMoveUnavailable")
          : `${t("mintMoveEstimateFailed")}: ${o.detail}`,
      );
      return null;
    },
    moveConfirmedMintFunds: async (move: DM.ConfirmedMintMove) => {
      const o = cmd
        ? await cmd.moveConfirmedMintFunds(move, {
            onStarted: () => set(t("mintMoveProcessing")),
          })
        : UN;
      if (o._tag === "Changed") return (set(t("mintMoveChanged")), o);
      if (o._tag === "Moved")
        set(
          t("mintMoveDone")
            .replace("{amount}", fmtAmt(parts, o.receipt.movedAmount))
            .replace("{mint}", AT.formatMintHost(move.targetMint))
            .replace("{fee}", fmtAmt(parts, o.receipt.feePaid)),
        );
      else if (o._tag === "ClaimPending") set(t("mintMovePending"));
      else if (o._tag === "Unavailable") set(t("mintMoveUnavailable"));
      else if (o._tag === "Failed") set(`${t("mintMoveFailed")}: ${o.detail}`);
      const moved = o._tag === "Moved" || o._tag === "ClaimPending";
      return { _tag: moved ? ("Moved" as const) : ("NotMoved" as const) };
    },
  };
};
const syncedA = DM.npubCashSyncedMintAtom;
type OwnedLn = Omit<Parameters<typeof useOwnedLn>[0], "enabled">;
interface NpubCashParams
  extends Omit<ReceiveUiParams, "logPaymentEvent">, OwnedLn {
  copyText: (v: string) => Promise<void>;
  defaultMintChoice: DM.DefaultMintChoice;
  maybeShowPwaNotification: (a: string, b: string, c?: string) => Promise<void>;
  networkEnabled: boolean;
  npubCashInfoInFlightRef: RefObject<boolean>;
  npubCashInfoLoadedAtMsRef: RefObject<number>;
  npubCashInfoLoadedForNpubRef: RefObject<Str>;
  profileNetworkEnabled?: boolean;
  pushToast: (m: string, o?: Conf.PushToastOptions) => void;
  routeKind: string;
  setStatus: SetStatus;
  suggestDefaultMint: (mint: string) => void;
}
export const useNpubCash = (p: NpubCashParams) => {
  const { currentNpub: npub, currentNsec: nsec, serverUrl: url } = p;
  const net = p.networkEnabled;
  const profNet = p.profileNetworkEnabled ?? true;
  const isTopup = p.routeKind === "topupInvoice";
  const reg = useRegistry();
  const ref = useLatest({ p, cmd: useAsyncAtom(DM.npubCashCommandsAtom) });
  useEffect(() => {
    if (!profNet || !p.defaultMintChoice.chosen) return;
    const mint = AT.normalizeMintUrl(p.defaultMintChoice.mint ?? "");
    if (!mint || reg.get(syncedA) === mint) return;
    reg.set(syncedA, mint);
    const args = { currentNpub: npub, currentNsec: nsec, mint, serverUrl: url };
    void DM.updateNpubCashMint(args).catch(() => reg.set(syncedA, null));
  }, [npub, nsec, p.defaultMintChoice, profNet, reg, url]);
  useOwnedLn({ ...p, enabled: profNet });
  useEffect(() => {
    if (!net || (!isTopup && (!npub || !nsec))) return;
    const ac = new AbortController();
    const s0 = ref.current.p;
    const busy = s0.npubCashInfoInFlightRef;
    const at = s0.npubCashInfoLoadedAtMsRef;
    const forNpub = s0.npubCashInfoLoadedForNpubRef;
    const stale =
      forNpub.current !== npub || Date.now() - at.current >= 600_000;
    if (npub && nsec && !busy.current && stale) {
      busy.current = true;
      void DM.fetchNpubCashInfo(url, nsec, ac.signal)
        .then((info) => {
          if (!info || ac.signal.aborted) return;
          const { mintUrl } = AT.parseNpubCashProfileInfo(info);
          if (mintUrl) ref.current.p.suggestDefaultMint(mintUrl);
          forNpub.current = npub;
          at.current = Date.now();
        })
        .catch(() => {})
        .finally(() => (busy.current = false));
    }
    const claim = () => {
      const { p: s, cmd: c } = ref.current;
      if (!s.networkEnabled || !c) return;
      const { formatDisplayedAmountParts: fp, setStatus: set, t } = s;
      const fast = s.routeKind === "topupInvoice";
      const copy = (tok: string) => [
        { label: t("copy"), onClick: () => void s.copyText(tok) },
      ];
      void c.claim(
        { fast },
        {
          onReceived: ({ amount: a, knownTokens, mint }) => {
            s.rememberCashuTokenKnown(...knownTokens);
            CT.touchReceivingMint(mint, s);
            if (!fast) showPaid(s, a, "paidReceived", { dir: "in" });
            const body = a > 0 ? fmtAmt(fp, a) : t("cashuAccepted");
            void s.maybeShowPwaNotification(t("mints"), body, "cashu_claim");
          },
          onReceiveFailed: (d) => set(`${t("cashuAcceptFailed")}: ${d}`),
          onUnsaved: (tok) =>
            s.pushToast(t("npubCashClaimUnsaved"), { actions: copy(tok) }),
        },
      );
    };
    claim();
    const id = setInterval(claim, isTopup ? 5_000 : 30_000);
    return () => (ac.abort(), clearInterval(id));
  }, [isTopup, net, npub, nsec, ref, url]);
};
type Repo = ReturnType<typeof M.useOnchainTransfersRepository>;
type Txs = NonNullable<ReturnType<typeof DM.onchainTransfersAtom.read>>;
const runCheck = async (repo: Repo, txs: Txs, addr: string, url: string) => {
  const baseUrl = esploraApiUrl(url);
  const esplora = makeEsploraClient({ baseUrl, fetch: (u) => fetch(u) });
  const checks = await Effect.runPromise(
    CT.checkOnchainPayouts(txs, addr, esplora),
  );
  for (const { id, check: c } of checks) {
    const links = { onchainTransfer: id };
    if (c._tag !== "found") {
      const miss = "No payout of the on-chain send on chain yet";
      const err = `Could not look up the payout address: ${c._tag === "failed" ? c.message : ""}`;
      log(
        "onchainTransfer.payoutChecked",
        c._tag === "failed" ? err : miss,
        c,
        links,
      );
      continue;
    }
    const w = await PO.runWrite(repo.update(id, { payoutTxid: c.txid }));
    const tail = w.ok ? `: ${c.txid}` : ` but could not store it: ${w.error}`;
    const sum = `Found the payout of the on-chain send on chain${tail}`;
    log(
      "onchainTransfer.payoutFound",
      sum,
      { txid: c.txid, stored: w.ok },
      links,
    );
  }
};
export const useOnchainPayoutCheck = () => {
  const reg = useRegistry();
  const repo = M.useOnchainTransfersRepository();
  return (addr: string, url: string) =>
    void runCheck(repo, reg.get(DM.onchainTransfersAtom) ?? [], addr, url);
};
type LogPayload = Parameters<typeof log>[2];
type Tr = CT.OnchainTransferView;
type Cfg = OT.OnchainConfig;
type Tid = S.OnchainTransferId;
const trA = DM.onchainTransfersAtom;
const paidA = DM.paidOnchainSendIdsAtom;
const UNAVAIL: DM.OnchainConfigState = { status: "unavailable" };
const tLog = (
  id: string,
  tag: string,
  s: string,
  p: LogPayload,
  r?: string,
) => {
  const b = { onchainTransfer: id, paymentRequest: id };
  log(`onchainTransfer.${tag}`, s, p, r ? { ...b, rumor: r } : b);
};
export const useOnchainTransfersSync = (
  op: AT.OnchainOperator | null,
): void => {
  const recs = M.useOnchainTransferRecords();
  const txs = M.useTransactionRecords();
  const set = useSet(trA);
  useEffect(() => {
    if (!op) return;
    const paidAtSec = CT.paidAtSecByRequestId(txs);
    const h = { paidAtSec, received: CT.receivedSatByRequestId(txs) };
    set(recs.flatMap((r) => CT.onchainTransferView(r, op.pubkey, h) ?? []));
  }, [op, recs, set, txs]);
  useEffect(() => () => set(null), [set]);
};
export const useOnchainConfig = (
  op: AT.OnchainOperator | null,
): DM.OnchainConfigState => {
  const st = useV(DM.onchainConfigAtom);
  if (!op) return UNAVAIL;
  if (LR.AsyncResult.isSuccess(st)) return st.value;
  return LR.AsyncResult.isFailure(st) ? UNAVAIL : { status: "loading" };
};
interface CmdOpts {
  readonly openChat: (id: S.ContactId) => void;
  readonly openTransfer: (id: Tid) => void;
  readonly rememberPaidSends?: boolean;
}
export const useOnchainTransferCommands = (
  op: AT.OnchainOperator | null,
  opt: CmdOpts,
) => {
  const reg = useRegistry();
  const { enqueueOutbox } = LR.useLinkstrCommands();
  const { formatDisplayedAmountText: fmt } = M.useDisplayAmounts();
  const ownNp = useOwnNprofile(useV(SS.currentNpubAtom));
  const saveC = CS.useSaveNpubContact();
  const { setStatus, t } = M.useUi();
  const transfers = M.useOnchainTransfersRepository();
  const rem = opt.rememberPaidSends ?? false;
  const abort = (m: string): false => (setStatus(m), false);
  const fail = (d: string) => abort(`${t("errorPrefix")}: ${d}`);
  const send = async (pk: Linkstr.Pubkey, msg: OT.OnchainTransferMessage) => {
    const draft = OT.onchainTransferChannel.draft(pk, msg);
    const ref = Linkstr.OutboxRef.make(
      `onchainTransfer:${msg.type}:${msg.transferId}`,
    );
    const opMsg = { _tag: "appMessage" as const, draft };
    const exit = await enqueueOutbox({ op: opMsg, ref });
    if (Exit.isSuccess(exit)) return exit.value.rumorId;
    fail(Cause.pretty(exit.cause));
    return null;
  };
  type SendTr = Pick<Tr, "id" | "amount" | "sendAmount" | "payoutAddress">;
  const paySend = (tr: SendTr, cfg: Cfg) => {
    if (!op || tr.payoutAddress === null) return;
    const raw = CT.onchainSendPaymentRequest(tr, cfg.mintUrl, op.pubkey);
    const req = CT.parseCashuPaymentRequestMessage(raw);
    if (!req) return setStatus(t("onchainTransferRequestFailed"));
    const sum = `Paying the on-chain operator ${tr.sendAmount} sat for the transfer`;
    tLog(tr.id, "sendTapped", sum, { amount: tr.sendAmount });
    const summary = t("onchainSendConfirmSummary").replace(
      "{amount}",
      fmt(tr.amount),
    );
    const isPaymentAuthorized = () => {
      if (rem && reg.get(paidA).includes(tr.id)) return false;
      const row = (reg.get(trA) ?? []).find((x) => x.id === tr.id);
      return !row || CT.isOnchainSendUnpaid(row);
    };
    const onPaid = () => {
      if (rem) reg.set(paidA, [...reg.get(paidA), tr.id]);
      const w = transfers.update(tr.id, { sentAtSec: AT.nowSeconds() });
      void PO.runWrite(w).then((o) => !o.ok && fail(o.error));
    };
    const recipientName = AT.formatMiddleDots(tr.payoutAddress, 20);
    const opts = { isPaymentAuthorized, recipientName, summary, onPaid };
    const wCmd = reg.get(DM.walletCommandsAtom)?.read();
    void wCmd?.payOnchainTransferPaymentRequest(req, opts);
  };
  return {
    contactSupport: (tid: Tid | null) => {
      if (!op) return;
      const cid = saveC(op.npub)?.contact.id ?? null;
      const links = tid === null ? {} : { onchainTransfer: tid };
      const sum = "The user opened the support chat from an on-chain transfer";
      log(
        "onchainTransfer.supportOpened",
        sum,
        { opened: cid !== null },
        links,
      );
      if (cid !== null) opt.openChat(cid);
    },
    requestOnchainTransfer: async (d: CT.NewOnchainTransferDraft, cfg: Cfg) => {
      if (!op || CT.newOnchainTransferProblem(d, cfg) !== null) return false;
      const operator = op.pubkey;
      const id = S.createId<"OnchainTransfer">();
      let userPaymentRequest: Str = null;
      if (d.direction === "receive") {
        if (!ownNp) return abort(t("profileMissingNpub"));
        const requestId = PaymentRequestId.make(id);
        const a = { amount: null, mintUrls: [cfg.mintUrl], requestId };
        const reqArgs = { ...a, recipientNprofile: ownNp };
        userPaymentRequest = CT.buildCashuPaymentRequestMessage(reqArgs);
      }
      const p0 = {
        draft: d,
        config: cfg,
        id,
        nowSec: AT.nowSeconds(),
        operator,
      };
      const planned = CT.planOnchainTransfer({ ...p0, userPaymentRequest });
      if (!planned) return abort(t("onchainTransferRequestFailed"));
      const stored = await PO.runWrite(transfers.insert(planned.row));
      if (!stored.ok) return fail(stored.error);
      const rid = await send(operator, planned.request);
      if (!rid) {
        const cancelledAtSec = planned.row.createdAtSec;
        void PO.runWrite(transfers.update(id, { cancelledAtSec }));
        return false;
      }
      const { direction: dir, amount } = d;
      const any = "Requested an on-chain receive of any amount";
      const sum =
        amount === null ? any : `Requested an on-chain ${dir} of ${amount} sat`;
      const { feeBasisPoints: fp, payoutAddress } = planned.request;
      const p0l = { direction: dir, amount, feeBasisPoints: fp };
      tLog(id, "requested", sum, { ...p0l, network: cfg.network }, rid);
      if (dir === "send" && amount !== null) {
        const sendAmount = OT.amountWithServiceFee(amount, fp);
        const pa = payoutAddress ?? null;
        paySend({ id, amount, sendAmount, payoutAddress: pa }, cfg);
      }
      opt.openTransfer(id);
      return true;
    },
    cancelOnchainTransfer: async (tr: Tr) => {
      if (!op || !OT.canUserCancel(tr.phase)) return;
      const msg = { v: 1 as const, type: "cancel" as const, transferId: tr.id };
      const rid = await send(op.pubkey, msg);
      if (!rid) return;
      const upd = transfers.update(tr.id, { cancelledAtSec: AT.nowSeconds() });
      const w = await PO.runWrite(upd);
      if (!w.ok) fail(w.error);
      const sum = `Asked the on-chain operator to cancel the transfer (${tr.phase})`;
      const pl = { phase: tr.phase, direction: tr.direction };
      tLog(tr.id, "cancelSent", sum, pl, rid);
    },
    sendOnchainTransferPayment: (tr: Tr, cfg: Cfg) => {
      if (CT.isOnchainSendUnpaid(tr)) paySend(tr, cfg);
    },
  };
};
const EMPTY: readonly CT.OnchainTransferView[] = [];
export const useOnchainTransfersShown = () =>
  useV(DM.onchainTransfersAtom, (t) => t !== null);
export const useOnchainTransfers = () => useV(DM.onchainTransfersAtom) ?? EMPTY;
const ROUTES = /^(manual|contact|lnAddress|lnInvoice)Pay$|^cashuTokenEmit$/;
export const usePaymentMintWarmup = (p: {
  readonly mintBalances: ReadonlyArray<LS.MintBalance>;
  readonly routeKind: string;
  readonly warmCashuMint: Cmds.WarmCashuMint | null;
}) => {
  const active = useV(Conf.scanIsOpenAtom) || ROUTES.test(p.routeKind);
  const { lifecycle } = useV(SS.platformAtom);
  const { mintBalances: bals, warmCashuMint: warm } = p;
  useEffect(() => {
    if (!active || !warm || !lifecycle.isOnline()) return;
    for (const { mint, amount } of bals)
      if (amount > 0) void warm(mint).catch(() => {});
  }, [active, bals, lifecycle, warm]);
};
export const useReceivedSatByRequestId = () =>
  useV(DM.receivedSatByRequestIdAtom);
export const useRecurringPaymentOrders = (): RP.RecurringPaymentOrder[] => {
  const records = M.useRecurringPaymentRecords();
  return useMemo(
    () =>
      records
        .flatMap((r) => RP.readRecurringPaymentOrder(r) ?? [])
        .sort((a, b) => a.schedule.nextDueAtSec - b.schedule.nextDueAtSec),
    [records],
  );
};
export const recurringRecipientLabel = (
  o: RP.RecurringPaymentOrder,
  contacts: ReadonlyMap<string, CS.ContactSummary>,
) => {
  const c = contacts.get(o.contactId);
  return c ? CS.contactSummaryLabel(c) : "?";
};
export type { RecurringPaymentInput } from "../lib/wallet";
export const useRecurringMintUrl = (mainMintUrl: string) =>
  AT.normalizeMintUrl(useV(DM.defaultMintAtom) ?? mainMintUrl);
type O = RP.RecurringPaymentOrder;
type In = CT.RecurringPaymentInput;
const delArm = DM.recurringDeleteArm;
const schedA = DM.recurringSchedulerAtom;
const rLog = (
  id: string,
  tag: string,
  s: string,
  p: LogPayload = null,
  c?: string,
) => {
  const b = { recurringPayment: id };
  log(`recurring.${tag}`, s, p, c ? { ...b, contact: c } : b);
};
export const useRecurringPaymentsActions = (mainMintUrl: string) => {
  const pendingDeleteId = useV(delArm.valueAtom);
  const reg = useRegistry();
  const mintUrl = useRecurringMintUrl(mainMintUrl);
  const { toast, t } = M.useUi();
  const repo = M.useRecurringPaymentsRepository();
  const fail = (err: string): false => (
    console.warn("[linky][recurring] write failed", err),
    toast(t("recurringSaveFailed")),
    false
  );
  const contact = (id: string) =>
    reg.get(contactsAtom).find((c) => c.id === id);
  const noRec = (): false => (toast(t("recurringRecipientUnavailable")), false);
  return {
    pendingRecurringPaymentDeleteId: pendingDeleteId,
    createRecurringPayment: async (i: In) => {
      const cid = CT.readContactId(i.contactId);
      if (!cid) return false;
      const rail = CT.pickRecurringRail(
        contact(cid),
        reg.get(DM.payWithCashuEnabledAtom),
      );
      if (!rail) return noRec();
      const id = S.createId<"RecurringPayment">();
      const pr = { runCount: 0, nextDueAtSec: i.firstDueAtSec };
      const progress = RP.recurringProgressColumn(pr);
      const b = { id, createdAtSec: AT.nowSeconds(), mintUrl, rail, progress };
      const row = { ...b, ...CT.recurringPaymentColumns(i, cid) };
      const out = await PO.runWrite(repo.insert(row));
      if (!out.ok) return fail(out.error);
      const { amount, firstDueAtSec, interval, note } = i;
      const pl = { amount, firstDueAtSec, interval, note, mintUrl, rail };
      rLog(id, "created", "recurring payment created", pl, i.contactId);
      return true;
    },
    updateRecurringPayment: async (o: O, i: In) => {
      const cid = CT.readContactId(i.contactId);
      if (!cid) return false;
      if (!CT.recurringRecipient(contact(cid), o.rail)) return noRec();
      const upd = CT.recurringPaymentUpdate(RP.editPatch(o, i.firstDueAtSec));
      const row = { note: null, ...CT.recurringPaymentColumns(i, cid), ...upd };
      const out = await PO.runWrite(repo.update(o.id, row));
      if (!out.ok) return fail(out.error);
      const { amount, firstDueAtSec, interval, note } = i;
      const { interval: iv, nextDueAtSec } = o.schedule;
      const { amount: oa, contactId: oc } = o;
      const previous = {
        amount: oa,
        contactId: oc,
        interval: iv,
        nextDueAtSec,
      };
      const pl = { amount, firstDueAtSec, interval, note, previous };
      rLog(o.id, "updated", "recurring payment edited", pl, i.contactId);
      return true;
    },
    setRecurringPaymentPaused: async (o: O, paused: boolean) => {
      const now = AT.nowSeconds();
      const p = paused ? RP.pausePatch(now) : RP.resumePatch(o, now);
      const u = repo.update(o.id, CT.recurringPaymentUpdate(p));
      const out = await PO.runWrite(u);
      if (!out.ok) return void fail(out.error);
      const st = paused ? "paused" : "resumed";
      rLog(o.id, st, `recurring payment ${st}`);
    },
    requestDeleteRecurringPayment: async (o: O) => {
      const arm = reg.get(delArm.commandsAtom);
      if (pendingDeleteId !== o.id) return (arm.arm(o.id), false);
      const out = await PO.runWrite(repo.remove(o.id));
      arm.disarm();
      if (!out.ok) return fail(out.error);
      rLog(o.id, "deleted", "recurring payment deleted");
      void reg.get(schedA)?.read().runNow();
      return true;
    },
  };
};
type OpId = LS.OperationId | null;
type Order = RP.RecurringPaymentOrder;
type Run = RP.RecurringRun;
type RunAct = RP.RecurringRunAction;
type Act = RP.RecurringTickAction;
type EnvRun = Pick<Run, "order" | "runIndex">;
type SkipAct = Extract<Act, { kind: "skip" }>;
type WaitAct = Extract<Act, { kind: "waitFunds" | "waitRates" }>;
type LogEv = {
  m: string;
  a: number;
  tx: S.TransactionId;
  d: Record<string, string>;
  f?: number;
  p?: "melt";
};
type RunRes =
  | { kind: "paid"; sat: number; sent: boolean; op: OpId }
  | { kind: "waiting" | "mixed"; op: OpId }
  | { kind: "busy" | "unfunded" | "noRecipient" }
  | { kind: "failed"; err: string; op: OpId };
interface SchedParams {
  acquireWalletWorkGuard: () => Promise<() => void>;
  contacts: readonly AT.ContactRowLike[];
  dismissPaymentSending: () => void;
  envelopes: Cmds.CashuEnvelopes | null;
  fetchLnurlInvoice: ReturnType<typeof CT.makeLnurlInvoiceFetcher>;
  fiatRates: AT.FiatRates | null;
  formatDisplayedAmountParts: (n: number) => AT.DisplayAmountParts;
  isOnline: () => boolean;
  hydrated: boolean;
  logPaymentEvent: (e: AT.LoggedPaymentEventParams) => void;
  maybeShowPwaNotification: (t: string, b: string, k?: string) => Promise<void>;
  mintBalances: LS.PlanSendMintArgs["balances"];
  pushToast: (m: string) => void;
  repository: S.RecurringPaymentsRepository;
  sendTokenMessage: Messa.SendTokenMessage;
  showPaidOverlay: (t: string, d: PO.PaidOverlayDetails) => void;
  showPaymentSending: (d: PO.PaidOverlayDetails) => void;
  subscribeWakeups: (wake: () => void) => () => void;
  t: Translate;
  withTabLockIfFree: LifecyclePort["withTabLockIfFree"];
  dependencies?: { nowSec?: () => number; tickIntervalMs?: number };
}
const RETRY = RP.RECURRING_RUN_RETRY_DELAY_SEC;
const SKIP_BODY = {
  failed: "recurringSkippedFailingBody",
  insufficientFunds: "recurringSkippedNoFundsBody",
  invalidRecipient: "recurringSkippedRecipientBody",
} as const;
const DEL_BODY = {
  delivered: "recurringDeletedTokenSentBody",
  noRecipient: "recurringDeletedTokenKeptBody",
  partlySpent: "recurringDeletedTokenPartlySpentBody",
} as const;
const DEL_SUM = {
  delivered: "delivered",
  noRecipient: "kept: its contact is unknown here",
  partlySpent: "kept: part of it was spent elsewhere",
} as const;
const rk = (r: EnvRun) => RP.recurringEnvelopeKey(r.order.id, r.runIndex);
const envRef = (r: EnvRun) => ({ mint: r.order.mintUrl, key: rk(r) });
const readOrders = (rows: ReadonlyArray<RP.RecurringPaymentColumns>) =>
  rows.flatMap((r) => RP.readRecurringPaymentOrder(r) ?? []);
const cName = (c?: AT.ContactRowLike) => {
  const np = String(c?.npub ?? "").trim();
  const nm = String(c?.name ?? "").trim() || String(c?.lnAddress ?? "").trim();
  return nm || (np ? AT.formatShortNpub(np) : "");
};
const isDue = (m: Map<string, number | "settled">, k: string, now: number) => {
  const n = m.get(k) ?? 0;
  return typeof n === "number" && now >= n;
};
const errRes = (e: { readonly _tag: string }, op: OpId): RunRes =>
  e._tag === "EnvelopeBusy" || e._tag === "EnvelopeNotFound"
    ? { kind: "busy" }
    : e._tag === "InsufficientFunds"
      ? { kind: "unfunded" }
      : { kind: "failed", err: AT.describeTaggedCashuError(e) ?? e._tag, op };
const settledOf = (s: LS.EnvelopeState): RunRes | null =>
  s.status === "spent"
    ? { kind: "paid", sat: s.amount, sent: false, op: s.operationId }
    : s.status === "pending"
      ? { kind: "waiting", op: s.operationId }
      : s.status === "mixed"
        ? { kind: "mixed", op: s.operationId }
        : null;
const failKey = (kind: string, rail: string): I18nKey =>
  kind !== "mixed"
    ? "recurringRunFailedToast"
    : rail === "cashu"
      ? "recurringNeedsAttentionCashu"
      : "recurringNeedsAttention";
const makeScheduler = (getS: () => SchedParams) => {
  let inFlight: Promise<void> | null = null;
  const retryAt = new Map<S.RecurringPaymentId, number>();
  const seen = new Set<string>();
  const recChecks = new Map<string, number | "settled">();
  const envChecks = new Map<string, number>();
  const funded = new Map<string, number>();
  const nowOf = () => getS().dependencies?.nowSec?.() ?? AT.nowSeconds();
  const findC = (id: string) => getS().contacts.find((c) => c.id === id);
  const oLog = (o: Order, t: string, s: string, p: LogPayload, op?: OpId) => {
    const l = { recurringPayment: o.id, contact: o.contactId };
    log(`recurring.${t}`, s, p, op ? { ...l, operation: op } : l);
  };
  const fmtBody = (s: SchedParams, k: I18nKey, n: number, o: Order) => {
    const c = cName(findC(o.contactId));
    const txt = paymentCopy(s.t(k), s.formatDisplayedAmountParts(n), c);
    return txt.replaceAll("{mint}", AT.formatMintHost(o.mintUrl));
  };
  const notify = (o: Order, n: number, k: I18nKey, tag: string) => {
    const s = getS();
    const b = fmtBody(s, k, n, o);
    const p = s.maybeShowPwaNotification(s.t("recurringPaymentTitle"), b, tag);
    void p.catch(() => {});
  };
  const outDet = (o: Order, amountSat: number): PO.PaidOverlayDetails => {
    const contact = PO.paidOverlayContact(findC(o.contactId));
    return { direction: "out", amountSat, contact };
  };
  const patch = async (o: Order, p: RP.RecurringPaymentPatch) => {
    const u = getS().repository.update(o.id, CT.recurringPaymentUpdate(p));
    const w = await PO.runWrite(u);
    if (!w.ok) console.warn("[linky][recurring] row update failed", w.error);
  };
  const withGuard = async <A>(
    fb: A,
    fn: (e: Cmds.CashuEnvelopes) => Promise<A>,
  ) => {
    const s = getS();
    const rel = s.envelopes
      ? await s.acquireWalletWorkGuard().catch(() => null)
      : null;
    return rel && s.envelopes ? fn(s.envelopes).finally(rel) : fb;
  };
  const logPay = (r: Run, e: LogEv) => {
    const { id, contactId, note, rail } = r.order;
    const rd = RP.recurringRunDetails({
      recurringPaymentId: id,
      dueAtSec: r.dueAtSec,
    });
    const method =
      rail === "cashu"
        ? ("cashu_chat" as const)
        : ("lightning_address" as const);
    const b = { amount: e.a, contactId, details: { ...e.d, ...rd }, method };
    const c = { direction: "out" as const, fee: e.f ?? null, mint: e.m, note };
    const phase = e.p ?? ("complete" as const);
    const k = { phase, status: "ok" as const, transactionId: e.tx };
    getS().logPaymentEvent({ ...b, ...c, ...k, unit: "sat" });
  };
  const sendTok = async (
    e: Cmds.CashuEnvelopes,
    r: Run,
    npub: string,
  ): Promise<RunRes> => {
    const tok = await e.send({ ...envRef(r), memo: r.order.note });
    if (Result.isFailure(tok)) return errRes(tok.failure, null);
    const { amount: a, operationId: op, tokenText } = tok.success;
    const h = bytesToHex(sha256(utf8ToBytes(rk(r)))).slice(0, 32);
    const { contactId, mintUrl: m } = r.order;
    const msg = {
      amount: a,
      clientId: Linkstr.ClientId.make(h),
      contactId,
      mint: m,
    };
    const del = await getS().sendTokenMessage({
      ...msg,
      contactNpub: npub,
      tokenText,
    });
    if (del.status === "failed") return { kind: "failed", err: del.error, op };
    if (del.status === "queued") return { kind: "waiting", op };
    const tx = S.transactionIdForOperation(op);
    logPay(r, { m, a, tx, d: { issuedToken: tokenText } });
    return { kind: "paid", sat: a, sent: true, op };
  };
  const payRun = async (
    e: Cmds.CashuEnvelopes,
    r: RunAct,
    rec: Str,
  ): Promise<RunRes> => {
    const ref = envRef(r);
    if (!rec) {
      const st = await e.state(ref);
      return Result.isFailure(st)
        ? errRes(st.failure, null)
        : (settledOf(st.success) ?? { kind: "noRecipient" });
    }
    const opened = await e.open({ ...ref, amountSat: r.amountSat });
    if (Result.isFailure(opened)) return errRes(opened.failure, null);
    const { amount, operationId: op } = opened.success;
    const st = await e.state(ref);
    if (Result.isFailure(st)) return errRes(st.failure, op);
    const hit = settledOf(st.success);
    if (hit) return hit;
    if (st.success.status === "absent")
      return { kind: "failed", err: "the mint does not know the envelope", op };
    if (r.order.rail === "cashu") return sendTok(e, r, rec);
    let inv: string;
    try {
      const n = r.order.note ?? undefined;
      inv = (await getS().fetchLnurlInvoice(rec, amount, n)).pr;
    } catch (er) {
      const err = AT.getUnknownErrorMessage(er, "invoice fetch failed");
      return { kind: "failed", err, op };
    }
    const d = { lightningAddress: rec, lightningInvoice: inv };
    const m = await e.melt({ ...ref, invoice: inv });
    if (Result.isFailure(m)) {
      const f = m.failure;
      if (f._tag !== "PaymentPending") return errRes(f, op);
      const tx = S.transactionIdForOperation(f.operationId);
      const md = { ...d, meltQuoteId: f.quoteId };
      logPay(r, { m: f.mint, a: f.amount, tx, d: md, p: "melt" });
      return { kind: "waiting", op };
    }
    const rc = m.success;
    const tx = S.transactionIdForQuote("melt", rc.mint, rc.quoteId);
    const f = rc.feePaid + rc.swapFee;
    logPay(r, { m: rc.mint, a: rc.paidAmount, tx, d, f });
    return { kind: "paid", sat: rc.paidAmount, sent: true, op };
  };
  const reportWait = (a: WaitAct) => {
    const { order: o, dueAtSec } = a;
    const k = `${a.kind}:${o.id}:${dueAtSec}`;
    if (seen.has(k)) return;
    seen.add(k);
    const funds = a.kind === "waitFunds";
    const s = getS();
    const tk: I18nKey = funds
      ? "recurringWaitingForFunds"
      : "recurringWaitingForRates";
    s.pushToast(s.t(tk).replace("{mint}", AT.formatMintHost(o.mintUrl)));
    if (funds) {
      const amt = RP.recurringAmountSat(o.amount, s.fiatRates) ?? 0;
      const wTag = `recurring-waiting:${o.id}:${dueAtSec}`;
      notify(o, amt, "recurringWaitingForFundsBody", wTag);
    }
    const bal = s.mintBalances.find((b) => b.mint === o.mintUrl)?.amount ?? 0;
    const tag = funds ? "waitingForFunds" : "waitingForRates";
    const end = funds ? "funds at its mint" : "an exchange rate";
    const p = { amount: o.amount, balanceSat: bal, dueAtSec, mint: o.mintUrl };
    oLog(o, tag, `recurring payment waits for ${end}`, p);
  };
  type SkipR = keyof typeof SKIP_BODY;
  const skip = async (
    a: Run | SkipAct,
    r: SkipR,
    amt?: number,
    sum?: string,
  ) => {
    const o = a.order;
    const n = amt ?? RP.recurringAmountSat(o.amount, getS().fiatRates) ?? 0;
    await patch(o, RP.runSkippedPatch(a, nowOf()));
    const tag = `recurring-skipped:${o.id}:${a.dueAtSec}`;
    notify(o, n, SKIP_BODY[r], tag);
    const msg = sum ?? `recurring payment skipped (${r})`;
    oLog(o, "skipped", msg, { dueAtSec: a.dueAtSec, reason: r });
  };
  const executeRun = (a: RunAct) =>
    withGuard(undefined, async (envs) => {
      const { order: o, amountSat, dueAtSec, missedCount, runIndex } = a;
      const { amount, contactId, id, mintUrl: mint, rail } = o;
      const rec = CT.recurringRecipient(findC(contactId), rail);
      const res = await payRun(envs, a, rec);
      const miss = ["busy", "unfunded", "noRecipient"].includes(res.kind);
      const found = res.kind === "failed" ? res.op !== null : !miss;
      if (found && !funded.has(rk(a))) funded.set(rk(a), amountSat);
      const s = getS();
      const now = nowOf();
      const retry = () => retryAt.set(id, now + RETRY);
      const nTag = (p: string) => `recurring-${p}:${id}:${dueAtSec}`;
      if (res.kind === "paid") {
        await patch(o, RP.runPaidPatch(a, now));
        if (res.sent) {
          const title = fmtBody(s, "paidSentTo", res.sat, o);
          s.showPaidOverlay(title, outDet(o, res.sat));
          notify(o, res.sat, "recurringSentBody", nTag("sent"));
        }
      } else if (res.kind === "failed" || res.kind === "mixed") {
        await patch(o, RP.runFailedPatch(now));
        retry();
        const tk = failKey(res.kind, rail);
        s.pushToast(s.t(tk).replace("{mint}", AT.formatMintHost(mint)));
        notify(o, amountSat, "recurringFailedBody", nTag("failed"));
      } else if (res.kind === "unfunded") {
        retry();
        const next = RP.unfundedAction(a, now);
        if (next.kind === "skip") await skip(next, next.reason);
        else reportWait(next);
      } else if (res.kind === "noRecipient") {
        s.pushToast(s.t("recurringRecipientUnavailable"));
        const sum = "recurring payment skipped (recipient cannot be paid)";
        await skip(a, "invalidRecipient", amountSat, sum);
      } else if (res.kind === "busy") retry();
      const op = "op" in res ? res.op : null;
      const extra =
        res.kind === "paid"
          ? { delivered: res.sent, paidSat: res.sat }
          : res.kind === "failed"
            ? { error: res.err }
            : {};
      const b = { amount, amountSat, dueAtSec, missedCount, mint, runIndex };
      const pl = { ...b, status: res.kind, ...extra };
      oLog(o, "run", `recurring payment run: ${res.kind}`, pl, op);
    });
  const settleDeleted = (r: Run, st: LS.EnvelopeState) =>
    withGuard(false, async (envs) => {
      const { order: o } = r;
      if (o.rail === "lightning" && st.status === "pending") return false;
      if (st.status !== "unspent" && st.status !== "mixed") return true;
      if (o.rail === "lightning") {
        const ref = envRef(r);
        const rel = await envs.release(ref);
        const ok = Result.isSuccess(rel);
        const opL = st.operationId ? { operation: st.operationId } : {};
        const t = ok
          ? { amount: rel.success.amount }
          : { error: rel.failure._tag };
        const end = ok ? "released" : "could not be released";
        const sum = `envelope of a deleted recurring payment ${end}`;
        const links = { recurringPayment: o.id, ...opL };
        log("recurring.envelopeReleased", sum, { ...ref, ...t }, links);
        return ok;
      }
      const u = st.status === "unspent";
      const rec = u ? CT.recurringRecipient(findC(o.contactId), o.rail) : null;
      const sent = rec ? (await sendTok(envs, r, rec)).kind === "paid" : false;
      if (rec && !sent) return false;
      const kind = !u ? "partlySpent" : rec ? "delivered" : "noRecipient";
      const key = rk(r);
      const nTag = `recurring-deleted-${kind}:${key}`;
      if (!seen.has(nTag)) {
        seen.add(nTag);
        notify(o, st.amount, DEL_BODY[kind], nTag);
      }
      const tagEnd = kind === "delivered" ? "Delivered" : "Kept";
      const sum = `token of a deleted recurring payment ${DEL_SUM[kind]}`;
      oLog(o, `deletedToken${tagEnd}`, sum, { key, amountSat: st.amount });
      return kind === "delivered";
    });
  const recoverOrder = async (order: Order, deleted: boolean) => {
    const envs = getS().envelopes;
    if (!envs) return { settled: false, paid: false };
    const checked: Array<{ key: string; status: LS.EnvelopeStatus }> = [];
    let settled = true;
    let paid = false;
    for (let runIndex = order.schedule.runCount; ; runIndex += 1) {
      const r = { order, runIndex, dueAtSec: order.schedule.nextDueAtSec };
      const res = await envs.state(envRef(r));
      if (Result.isFailure(res)) {
        settled = false;
        break;
      }
      const { status, amount } = res.success;
      checked.push({ key: rk(r), status });
      if (status === "absent") break;
      funded.set(rk(r), amount);
      if (deleted) settled &&= await settleDeleted(r, res.success);
      else if (status === "spent" && runIndex === order.schedule.runCount) {
        await executeRun({ ...RP.runNowAction(order, amount), ...r });
        paid = true;
      }
    }
    const d = deleted ? "deleted " : "";
    const sum = `checked ${checked.length} envelopes of a ${d}recurring payment`;
    const p = { deleted, envelopes: checked, mint: order.mintUrl, settled };
    oLog(order, "envelopesRecovered", sum, p);
    return { settled, paid };
  };
  const tick = (): Promise<void> => {
    if (inFlight) return inFlight;
    const s0 = getS();
    if (!s0.envelopes || !s0.isOnline()) return Promise.resolve();
    const fn = async () => {
      const repo = getS().repository;
      const orders = readOrders(await Effect.runPromise(repo.all));
      const deleted = readOrders(await Effect.runPromise(repo.deleted));
      const paidInRec = new Set<S.RecurringPaymentId>();
      for (const isDel of [false, true]) {
        for (const o of isDel ? deleted : orders) {
          const ek = RP.recurringEnvelopeKey(o.id, o.schedule.runCount);
          const k = `${isDel ? "deleted" : "live"}:${ek}`;
          const now = nowOf();
          if (!isDue(recChecks, k, now)) continue;
          const { settled, paid } = await recoverOrder(o, isDel);
          recChecks.set(k, settled ? "settled" : now + RETRY);
          if (paid) paidInRec.add(o.id);
        }
      }
      const s = getS();
      const bal = new Map(s.mintBalances.map((b) => [b.mint, b.amount]));
      const live = orders.filter((o) => !paidInRec.has(o.id));
      const a0 = { orders: live, nowSec: nowOf(), balanceSatByMint: bal };
      const a1 = { fiatRates: s.fiatRates, fundedEnvelopeSat: funded };
      const a2 = { ...a1, retryNotBeforeSec: retryAt };
      for (const planned of RP.planRecurringPaymentTick({ ...a0, ...a2 })) {
        let a = planned;
        const envs = getS().envelopes;
        if (RP.isRecurringUnfunded(planned) && envs) {
          const k = rk(planned.run);
          const now = nowOf();
          if (isDue(envChecks, k, now)) {
            envChecks.set(k, now + RETRY);
            const res = await envs.state(envRef(planned.run));
            if (Result.isSuccess(res) && res.success.status !== "absent") {
              funded.set(k, res.success.amount);
              a = { ...planned.run, amountSat: res.success.amount };
            }
          }
        }
        if (a.kind === "skip") await skip(a, a.reason);
        else if (a.kind === "run") {
          getS().showPaymentSending(outDet(a.order, a.amountSat));
          await executeRun(a).finally(() => getS().dismissPaymentSending());
        } else reportWait(a);
      }
    };
    const logErr = (e: unknown) =>
      console.warn("[linky][recurring] scheduler tick failed", e);
    const lock = { key: "linky.recurringPayments", ttlMs: 30_000, fn };
    const p = s0.withTabLockIfFree(lock).then(() => undefined, logErr);
    return (inFlight = p.finally(() => (inFlight = null)));
  };
  return {
    runNow: tick,
    recoverEnvelopes: async () => {
      while (inFlight) await inFlight;
      recChecks.clear();
      return tick();
    },
  };
};
export const useRecurringPaymentsScheduler = (params: SchedParams) => {
  const latest = useLatest(params);
  const enabled = params.envelopes !== null && params.hydrated;
  const tickMs = params.dependencies?.tickIntervalMs ?? 15_000;
  const sched = useMemo(() => makeScheduler(() => latest.current), [latest]);
  useEffect(() => {
    if (!enabled) return;
    const run = () => void sched.runNow();
    run();
    const id = setInterval(run, tickMs);
    const unsub = latest.current.subscribeWakeups(run);
    return () => (clearInterval(id), unsub());
  }, [enabled, latest, sched, tickMs]);
  return sched;
};
export const useRouteAmountResetEffects = (p: {
  routeKind: string;
  setContactPaymentIntent: (i: "pay" | "request") => void;
  setLnAddressPayAmount: (a: string) => void;
  setLnAddressPayNote: (n: string) => void;
  setLnAddressPayContactId: (id: S.ContactId | null) => void;
  setPayAmount: (a: string) => void;
}): void => {
  const setBack = M.useSetNavIntent("contactPayBackToChat");
  const ref = useLatest(p);
  useEffect(() => {
    const s = ref.current;
    if (p.routeKind !== "contactPay") {
      setBack(null);
      s.setContactPaymentIntent("pay");
      s.setPayAmount("");
    }
    if (p.routeKind !== "lnAddressPay") {
      s.setLnAddressPayAmount("");
      s.setLnAddressPayNote("");
      s.setLnAddressPayContactId(null);
    }
  }, [p.routeKind, ref, setBack]);
};
type Res = "terminal" | "transient";
const TERM = "terminal" as const;
const TR = "transient" as const;
export interface SaveCashuFromTextOptions {
  automatic?: boolean;
  contactId?: string;
  navigateToTokens?: boolean;
  navigateToWallet?: boolean;
  requestId?: string;
  onResolved?: (resolution: Res) => void;
}
export type SaveCashuDestination = "cashuTokens" | "wallet";
interface SaveCashuParams extends ReceiveUiParams {
  allowTestMints: boolean;
  findContact?: (contactId: string) => PO.PaidOverlayContact | null;
  isCashuTokenStored: (tokenRaw: string) => boolean;
  navigate: (destination: SaveCashuDestination) => void;
  receiveCashuToken: Cmds.ReceiveCashuToken | null;
  setCashuDraft: Dispatch<SetStateAction<string>>;
  runQueued: DM.RunQueuedTask;
  setStatus: SetStatus;
}
const save = async (
  p: SaveCashuParams,
  text: string,
  opt?: SaveCashuFromTextOptions,
) => {
  const { t } = p;
  const auto = opt?.automatic === true;
  const nav = () =>
    opt?.navigateToTokens
      ? p.navigate("cashuTokens")
      : opt?.navigateToWallet && p.navigate("wallet");
  const done = (msg: string, res?: Res, go = false) => {
    if (!auto) p.setStatus(msg);
    if (res) opt?.onResolved?.(res);
    if (go) nav();
  };
  const fail = (d: string, res: Res = TR) =>
    done(`${t("cashuAcceptFailed")}: ${d}`, res);
  const raw = text.trim();
  if (!raw) return done(t("pasteEmpty"));
  if (p.isCashuTokenStored(raw)) return done(t("cashuExists"), TERM, true);
  if (!p.receiveCashuToken) return done(`${t("errorPrefix")}: ${NO_STORE}`, TR);
  if (
    AT.isHiddenTestMint(LS.parseTokenText(raw)?.mint ?? null, p.allowTestMints)
  )
    return done(t("cashuTestMintRejected"), TERM);
  const cid = (opt?.contactId ?? "").trim();
  const unk = LCon.isUnknownContactId(cid) ? cid : null;
  const extra = {
    rawToken: raw,
    ...(unk && { unknownContactId: unk }),
    ...(opt?.requestId && { requestId: opt.requestId }),
  };
  const restore = () => !auto && p.setCashuDraft((d) => d || raw);
  if (!auto) p.setCashuDraft("");
  done(t("cashuAccepting"));
  const receive = p.receiveCashuToken;
  await p.runQueued(async () => {
    try {
      const res = await receive(raw, { automatic: auto });
      if (Result.isFailure(res)) {
        const e = res.failure;
        if (e._tag === "TokenAlreadyKnown")
          return done(t("cashuExists"), TERM, true);
        if (e._tag === "ReceiveDeferred")
          return done(t("cashuReceiveDeferred"), TR);
        const tr = AT.isTransientCashuErrorTag(e._tag);
        if (tr) restore();
        return fail(AT.describeTaggedCashuError(e) ?? e._tag, tr ? TR : TERM);
      }
      const r = res.success;
      opt?.onResolved?.(TERM);
      recordReceive(p, r, { raw, cid: unk ? null : cid || null, extra });
      const fc = p.findContact;
      const contact = opt?.contactId && fc ? fc(opt.contactId) : null;
      showPaid(p, r.amount, "paidReceived", { dir: "in", contact });
      nav();
    } catch (e) {
      restore();
      fail(AT.getUnknownErrorMessage(e, "Accept failed"));
    }
  });
};
export const useSaveCashuFromText = (params: SaveCashuParams) => {
  const ref = useLatest(params);
  return useCallback(
    (text: string, o?: SaveCashuFromTextOptions) => save(ref.current, text, o),
    [ref],
  );
};
type SaveOpts = { navigateToTokens?: boolean; navigateToWallet?: boolean };
export type ScanDestination =
  | {
      readonly route: "onchainSend";
      readonly payoutAddress: string;
      readonly amount?: number;
    }
  | { readonly route: "bankPayment"; readonly spdPayload: string }
  | { readonly route: "profile" }
  | { readonly route: "contact"; readonly id: S.ContactId }
  | { readonly route: "lnAddressPay"; readonly lnAddress: string }
  | { readonly route: "lnInvoicePay"; readonly invoice: string }
  | {
      readonly route: "recurringPaymentNew";
      readonly contactId: S.ContactId;
      readonly amountSat: number | null;
    };
export interface UseScannedTextHandlerParams<
  TContact extends AT.ContactRowLike,
> {
  canPayCashuRequest: (request: PayReq) => boolean;
  closeScan: () => void;
  contacts: readonly TContact[];
  currentNpub: Str;
  extractCashuTokenFromText: (text: string) => Str;
  contactsRepository: Pick<S.ContactsRepository, "insert">;
  lightningInvoiceAutoPayLimit: number;
  lnurlProxyOrigin: Str;
  navigate: (destination: ScanDestination) => void;
  onchainSendEnabled: boolean;
  onContactIdentifierScanned: ((identifier: string) => Promise<void>) | null;
  openSavedContact: (npub: string) => void;
  payCashuPaymentRequest: (requestInfo: PayReq) => Promise<void>;
  payLightningInvoiceWithCashu: DM.WalletCommands["payLightningInvoiceWithCashu"];
  requestLightningInvoiceConfirmation: (p: LS.LightningInvoicePreview) => void;
  requestLnurlAuthConfirmation: (p: LS.LnurlAuthPreview) => void;
  requestLnurlWithdrawConfirmation: (p: LS.LnurlWithdrawPreview) => void;
  requestLinkauthLogin: (link: string) => Promise<void>;
  requestSiteLoginConfirmation: (login: PO.SiteLoginRequest) => Promise<void>;
  saveCashuFromText: (text: string, opts?: SaveOpts) => Promise<void>;
  scanAcceptsBankPayment: boolean;
  scanEntryPoint: Conf.ScanEntryPoint | null;
  setStatus: SetStatus;
  t: Translate;
}
const parseReq = CT.parseCashuPaymentRequestMessage;
const EMPTY_INV = { amountSat: null, description: null, expiresAtSec: null };
export const useScannedTextHandler =
  <TContact extends AT.ContactRowLike>(
    s: UseScannedTextHandlerParams<TContact>,
  ) =>
  async (rawValue: string, entryPoint?: Conf.ScanEntryPoint): Promise<void> => {
    const raw = rawValue.trim();
    if (!raw) return;
    const ep = entryPoint ?? s.scanEntryPoint;
    const err = (m: string) => `${s.t("errorPrefix")}: ${m}`;
    const close = <R>(fn: () => R) => (s.closeScan(), fn());
    const nav = (d: ScanDestination) => close(() => s.navigate(d));
    const fail = (m: string) => close(() => s.setStatus(m));
    const noRecv = () =>
      ep === "receive" && (fail(s.t("scanReceiveUnsupportedPayment")), true);
    const openOnchain = (text: string) => {
      const tgt = s.onchainSendEnabled ? CT.onchainPayoutTarget(text) : null;
      if (!tgt) return false;
      if (noRecv()) return true;
      const amt = tgt.amountSat === null ? {} : { amount: tgt.amountSat };
      nav({ route: "onchainSend", payoutAddress: tgt.address, ...amt });
      return true;
    };
    let text = (AT.parseNativeDeepLinkUrl(raw)?.text ?? raw).trim();
    const nc = Linkstr.parseNostrConnectUri(text);
    if (nc) {
      const login: PO.SiteLoginRequest = { channel: "relay", request: nc };
      return close(() => void s.requestSiteLoginConfirmation(login));
    }
    if (isLinkauthLink(text))
      return close(() => void s.requestLinkauthLogin(text));
    const bip321 = PR.parseBip321Uri(text);
    if (bip321) {
      const canPayCashuRequest = (c: string) => {
        const r = parseReq(c);
        return r !== null && s.canPayCashuRequest(r);
      };
      const leg = PR.pickBip321PayableLeg(bip321, { canPayCashuRequest });
      if (!leg) {
        if (!openOnchain(text)) fail(s.t("scanUnsupportedBitcoinUri"));
        return;
      }
      text = leg.value;
    }
    if (PP.isBankPaymentPayload(text)) {
      if (noRecv()) return;
      if (!s.scanAcceptsBankPayment) return fail(err(s.t("scanUnsupported")));
      try {
        const { payload: spdPayload } = PP.parseBankPayment(text);
        return nav({ route: "bankPayment", spdPayload });
      } catch (e) {
        const miss = e instanceof Error && e.message === "spd-missing-account";
        const k = miss ? "spdPaymentMissingAccount" : "scanUnsupported";
        return fail(err(s.t(k)));
      }
    }
    const norm = text.replace(/^(nostr|lightning|cashu):/i, "").trim();
    const req = parseReq(norm) ?? parseReq(text) ?? parseReq(raw);
    if (req)
      return noRecv() ? undefined : close(() => s.payCashuPaymentRequest(req));
    const ex = s.extractCashuTokenFromText;
    const cashu = ex(norm) ?? ex(text) ?? ex(raw);
    const saveFn = s.saveCashuFromText;
    if (cashu) return close(() => saveFn(cashu, { navigateToWallet: true }));
    try {
      const pk = Linkstr.decodeNpub(norm);
      if (pk) {
        const npub = Linkstr.encodeNpub(pk);
        if ((s.currentNpub ?? "").trim() === npub)
          return (fail(s.t("contactIsYou")), s.navigate({ route: "profile" }));
        const hit = s.contacts.find((c) => (c.npub ?? "").trim() === npub);
        if (hit)
          return (
            fail(s.t("contactExists")),
            void (
              hit.id &&
              s.navigate({ route: "contact", id: S.ContactId.orThrow(hit.id) })
            )
          );
        if (ep === "contacts" && s.onContactIdentifierScanned)
          return (await s.onContactIdentifierScanned(npub), s.closeScan());
        const row = { id: S.createId<"Contact">(), npub };
        const res = await PO.runWrite(s.contactsRepository.insert(row));
        if (res.ok) {
          s.setStatus(s.t("contactSaved"));
          s.openSavedContact(npub);
        } else s.setStatus(err(res.error));
        return s.closeScan();
      }
    } catch {
      /* not a valid npub */
    }
    const openLn = () =>
      void (!noRecv() && nav({ route: "lnAddressPay", lnAddress: norm }));
    if (LS.isLightningAddress(norm)) return openLn();
    const auth = LS.parseLnurlAuthTarget(norm);
    if (auth) return close(() => s.requestLnurlAuthConfirmation(auth));
    if (LS.isLnurlWithdrawTarget(norm)) {
      try {
        const fb = CT.lnurlProxyFallback(s.lnurlProxyOrigin);
        const p = await LS.fetchLnurlWithdrawPreview(norm, fb);
        return close(() => s.requestLnurlWithdrawConfirmation(p));
      } catch (e) {
        if (!(e instanceof LS.LnurlTagMismatchError))
          return fail(M.formatErrorStatus(s.t, e));
      }
    }
    if (LS.isLnurlPayTarget(norm)) return openLn();
    if (/^(lnbc|lntb|lnbcrt)/i.test(norm)) {
      if (noRecv()) return;
      const p = LS.getLightningInvoicePreview(norm);
      s.closeScan();
      const lim = s.lightningInvoiceAutoPayLimit;
      if (p?.amountSat != null && p.amountSat <= lim)
        return void (await s.payLightningInvoiceWithCashu(norm));
      if (p && p.amountSat === null)
        return s.navigate({ route: "lnInvoicePay", invoice: norm });
      return s.requestLightningInvoiceConfirmation(
        p ?? { invoice: norm, ...EMPTY_INV },
      );
    }
    if (!openOnchain(norm)) fail(err(s.t("scanUnsupported")));
  };
type Snap<T> = readonly [
  Cmds.InspectCashuProofStates,
  readonly T[],
  number,
  readonly LS.ProofStateSnapshot[],
  number,
];
export const useTokenProofStates = <T>(
  tokens: readonly T[],
  inspect: Cmds.InspectCashuProofStates | null,
) => {
  const [rev, setRev] = useState(0);
  const [snap, setSnap] = useState<Snap<T> | null>(null);
  const cur = snap?.[0] === inspect && snap[1] === tokens && snap[2] === rev;
  useEffect(() => {
    if (!inspect) return;
    const ac = new AbortController();
    const done = (r: readonly LS.ProofStateSnapshot[]) =>
      !ac.signal.aborted && setSnap([inspect, tokens, rev, r, AT.nowSeconds()]);
    void inspect().then(done, () => done([]));
    return () => ac.abort();
  }, [inspect, rev, tokens]);
  return {
    reports: cur ? snap[3] : [],
    checkedAt: cur ? snap[4] : null,
    loading: inspect !== null && !cur,
    refresh: () => setRev((v) => v + 1),
  };
};
type TopUi = Pick<
  ReceiveUiParams,
  "formatDisplayedAmountParts" | "logPaymentEvent" | "showPaidOverlay" | "t"
>;
interface TopupParams extends TopUi {
  defaultMintUrl: Str;
  leaveInvoice: () => void;
  mainMintUrl: string;
  receivedSatByRequestId: CT.ReceivedSatByRequestId;
  requestMintUrls: readonly string[];
  resumePendingCashuTopups: Cmds.ResumePendingCashuTopups | null;
  routeKind: string;
  startCashuTopup: Cmds.StartCashuTopup | null;
  subscribeReconnect: SubscribeReconnect;
  topupRecipientNprofile: Str;
}
const actA = DM.activeTopupAtom;
const amtA = DM.topupAmountAtom;
const noteA = DM.topupNoteAtom;
const topBusyA = DM.topupInvoiceBusyAtom;
const creqA = DM.topupInvoiceCashuRequestAtom;
const errA = DM.topupInvoiceErrorAtom;
const qrA = DM.topupInvoiceQrPayloadAtom;
type Reg = ReturnType<typeof useRegistry>;
type Adopter = { has: (m: string, q: string) => boolean } | null;
type TopupRes = Result.Result<LS.TopupReceipt, LS.TopupError>;
const topErr = (e: LS.TopupError) => AT.describeTaggedCashuError(e) ?? e._tag;
const makeTopupFlow = (
  reg: Reg,
  getS: () => TopupParams & { adopting: Adopter },
) => {
  let navTimer: ReturnType<typeof setTimeout> | null = null;
  let startedKey: Str = null;
  const finalized = new Set<string>();
  const watched = new Set<string>();
  const notes = new Map<string, string>();
  const clearDraft = () => (reg.set(amtA, ""), reg.set(noteA, ""));
  const setDone = (e: Str = null) => (
    reg.set(errA, e),
    reg.set(topBusyA, false)
  );
  const failTxt = (e?: LS.TopupError) => {
    const b = getS().t("topupInvoiceFailed");
    return e ? `${b}: ${topErr(e)}` : b;
  };
  const clearTimer = () =>
    void (navTimer !== null && clearTimeout(navTimer), (navTimer = null));
  const close = (q: LS.TopupQuote) => {
    if (reg.get(actA)?.quote.quoteId !== q.quoteId) return;
    reg.set(actA, null);
    clearDraft();
    startedKey = null;
    if (getS().routeKind !== "topupInvoice") return;
    clearTimer();
    navTimer = setTimeout(() => {
      navTimer = null;
      if (getS().routeKind === "topupInvoice") getS().leaveInvoice();
    }, 1400);
  };
  const complete = (q: LS.TopupQuote, gainedToken: Str) => {
    if (finalized.has(q.quoteId)) return;
    finalized.add(q.quoteId);
    const s = getS();
    if (s.adopting?.has(q.mint, q.quoteId)) return;
    const desc = LS.getLightningInvoicePreview(q.invoice)?.description;
    const tok = gainedToken ? { gainedToken } : {};
    const details = { ...tok, lightningInvoice: q.invoice };
    const transactionId = S.transactionIdForQuote("topup", q.mint, q.quoteId);
    const note = notes.get(q.quoteId) ?? desc ?? null;
    const b = { amount: q.amount, details, direction: "in" as const };
    const c = { method: "lightning_invoice" as const, mint: q.mint, note };
    s.logPaymentEvent({ ...b, ...c, status: "ok", transactionId, unit: "sat" });
    showPaid(s, q.amount, "topupOverlay", { dir: "in" });
    close(q);
  };
  const fail = (q: LS.TopupQuote, e: LS.TopupError) => {
    if (e._tag === "MintUnreachable") return;
    const info = { error: e._tag, mint: q.mint };
    console.warn("[linky][topup] topup ended without minting", info);
    if (reg.get(actA)?.quote.quoteId !== q.quoteId) return;
    reg.set(actA, null);
    startedKey = null;
    if (e._tag !== "QuoteExpired") reg.set(errA, failTxt(e));
  };
  const watch = (h: Cmds.CashuTopupHandle) => {
    const { quoteId } = h.quote;
    if (watched.has(quoteId)) return;
    watched.add(quoteId);
    const ok = (r: TopupRes) =>
      Result.isSuccess(r)
        ? complete(h.quote, r.success.tokenText)
        : fail(h.quote, r.failure);
    const p = h.completion.then(ok).catch(() => {});
    void p.finally(() => watched.delete(quoteId));
  };
  return {
    clearDraft,
    clearTimer,
    close,
    setDone,
    watch,
    resetKey: () => (startedKey = null),
    startInvoice: async (mint: string, amountSat: number, note: Str) => {
      const key = `${mint}|${amountSat}|${note ?? ""}`;
      const start = getS().startCashuTopup;
      if (startedKey === key || !start) return;
      startedKey = key;
      reg.set(errA, null);
      reg.set(topBusyA, true);
      try {
        const desc = note ? { description: note } : {};
        const out = await start({ amountSat, mint, ...desc });
        if (Result.isSuccess(out)) {
          if (note) notes.set(out.success.quote.quoteId, note);
          watch(out.success);
        }
        if (startedKey !== key) return;
        if (Result.isFailure(out)) return setDone(failTxt(out.failure));
        const requestId = PR.PaymentRequestId.make(AT.makeLocalId());
        const { quote } = out.success;
        reg.set(actA, { amountSat, mint, note, quote, requestId });
        reg.set(topBusyA, false);
      } catch (e) {
        if (startedKey !== key) return;
        console.warn("[linky][topup] topup start failed", e);
        setDone(failTxt());
      }
    },
    startBackgroundTopup: async (args: { amountSat: number; mint: string }) => {
      const start = getS().startCashuTopup;
      if (!start) return Result.fail(failTxt());
      const out = await start(args);
      if (Result.isFailure(out)) return Result.fail(topErr(out.failure));
      watch(out.success);
      return Result.succeed(out.success.quote);
    },
  };
};
const logResErr = (e: unknown) =>
  console.warn("[linky][topup] resumePending failed", e);
export const useTopupFlow = (p: TopupParams) => {
  const reg = useRegistry();
  const active = useV(actA);
  const amount = useV(amtA);
  const noteRaw = useV(noteA);
  const adopting = useAsyncAtom(DM.npubCashAdoptingQuotesAtom);
  const latest = useLatest({ ...p, adopting });
  const flow = useMemo(
    () => makeTopupFlow(reg, () => latest.current),
    [latest, reg],
  );
  useEffect(() => flow.clearTimer, [flow]);
  const { defaultMintUrl: dm, mainMintUrl: mm, routeKind: rk } = p;
  const { requestMintUrls: rm, resumePendingCashuTopups: res } = p;
  const { receivedSatByRequestId: recv, startCashuTopup: start } = p;
  const np = p.topupRecipientNprofile;
  const onResume = useMemo(() => {
    if (!res) return null;
    return () => void res().then((hs) => hs.forEach(flow.watch), logResErr);
  }, [flow, res]);
  useResumeOnLaunchAndOnline(onResume, p.subscribeReconnect);
  useEffect(() => {
    if (rk !== "topupInvoice" || !start) return;
    const amt = Number.parseInt(amount.trim(), 10);
    if (!Number.isFinite(amt) || amt <= 0) return void flow.setDone(null);
    const mint = AT.normalizeMintUrl(dm ?? mm);
    if (!mint) return void flow.setDone(latest.current.t("topupInvoiceFailed"));
    const note = noteRaw.trim() || null;
    const same =
      active?.amountSat === amt && active.mint === mint && active.note === note;
    if (!same) void flow.startInvoice(mint, amt, note);
  }, [active, amount, dm, flow, latest, mm, noteRaw, rk, start]);
  useEffect(() => {
    if (rk !== "topupInvoice" || !active)
      return void (reg.set(qrA, null), reg.set(creqA, null));
    const { amountSat: a, mint, note: description, quote, requestId } = active;
    const args = { amount: a, description, mintUrls: [mint, ...rm] };
    const reqArgs = np ? { ...args, recipientNprofile: np, requestId } : null;
    const creq = reqArgs ? CT.buildCashuPaymentRequestMessage(reqArgs) : null;
    reg.set(creqA, creq);
    const inv = quote.invoice;
    const uri = creq && PR.buildBip321PaymentUri({ creq, lightning: inv });
    reg.set(qrA, uri || inv);
  }, [active, np, reg, rk, rm]);
  useEffect(() => {
    if (rk === "topupInvoice") return;
    flow.resetKey();
    flow.setDone(null);
    if (rk !== "topup" && !reg.get(actA)) flow.clearDraft();
  }, [flow, reg, rk]);
  useEffect(() => {
    if (!active) return;
    const { amountSat, quote, requestId } = active;
    if (!CT.isRequestPaidInFull(recv, requestId, amountSat)) return;
    const links = { paymentRequest: requestId, quote: quote.quoteId };
    const sum = "A cashu payment of the topup QR's request arrived";
    log("topup.paidByCashuRequest", sum, null, links);
    flow.close(quote);
  }, [active, flow, recv]);
  return { startBackgroundTopup: flow.startBackgroundTopup };
};
export const useTopupInvoice = () => {
  const [topupAmount, setTopupAmount] = LR.useAtom(amtA);
  const [topupNote, setTopupNote] = LR.useAtom(noteA);
  const active = useV(actA);
  return {
    setTopupAmount,
    setTopupNote,
    topupAmount,
    topupNote,
    topupInvoice: active?.quote.invoice ?? null,
    topupInvoiceCashuRequest: useV(creqA),
    topupInvoiceError: useV(errA),
    topupInvoiceIsBusy: useV(topBusyA),
    topupInvoiceQrPayload: useV(qrA),
    topupMintUrl: active?.mint ?? null,
  };
};
export type Tone = "neutral" | "accent" | "warning" | "danger" | "info";
export type TransactionHistory = ReturnType<typeof useTransactionHistory>;
type Item = CT.TransactionItem;
type ReqSt = CT.TransactionRequestStatus;
type Detail = {
  label: string;
  values: { copyValue?: string; value: string }[];
};
type AmtFmt = Pick<TransactionHistory, "formatAmountText">;
type AmtItem = Pick<Item, "amount" | "direction" | "unit">;
type StrMap = ReadonlyMap<string, string>;
type Fmt = (a: number | null, u: Str) => string;
const compact = (v: string, max: number, h: number, tl: number) =>
  v.length <= max ? v : `${v.slice(0, h)}...${v.slice(-tl)}`;
export const readLnurlSuccessMessage = (item: Item) => {
  const d = CT.readJsonRecord(item.details);
  const msg = AT.asNonEmptyString(d?.lnurlSuccessMessage);
  if (msg) return msg;
  const url = AT.asNonEmptyString(d?.lnurlSuccessUrl);
  const desc = AT.asNonEmptyString(d?.lnurlSuccessUrlDescription);
  return url ? (desc ? `${desc} ${url}` : url) : null;
};
const buildPill = (t: Translate, i: Item, req: ReqSt) => {
  const pill = (tone: Tone, k: I18nKey) => ({ tone, label: t(k) });
  if (i.hiddenReason === "duplicate")
    return pill("neutral", "transactionDuplicate");
  if (i.isReturned) return pill("neutral", "transactionReturned");
  const pend = req === "pending" || i.status === "pending";
  if (pend || i.pendingLabel === "pending")
    return pill("warning", "transactionPending");
  if (req === "declined")
    return pill("neutral", "paymentRequestStatusDeclined");
  if (i.status === "error" || i.status === "declined")
    return pill("danger", "transactionFailed");
  return null;
};
const buildDetails = (t: Translate, i: Item, tokRef: StrMap, fmt: Fmt) => {
  const d = CT.readJsonRecord(i.details);
  const arr = CT.readStringArrayFromJson;
  const res = (leg: string[], ids: Parameters<typeof arr>[0]) => [
    ...new Set([...leg, ...arr(ids).flatMap((id) => tokRef.get(id) ?? [])]),
  ];
  const usedTokens = res(arr(d?.usedInputTokens), d?.usedTokenIds);
  const legG = [d?.gainedToken, d?.acceptedToken].flatMap(
    (v) => AT.asNonEmptyString(v) ?? [],
  );
  const gainedTokens = res(legG, d?.gainedTokenIds);
  const { amount, fee: fallbackFee } = i;
  const fIn = { amount, fallbackFee, gainedTokens, usedTokens };
  const fee =
    i.direction === "out" ? CT.calculateTransactionHistoryFee(fIn) : null;
  const inv = AT.asNonEmptyString(d?.lightningInvoice);
  const invDesc = inv ? LS.getLightningInvoicePreview(inv)?.description : null;
  const pre = AT.asNonEmptyString(d?.lightningPreimage);
  const url = AT.asNonEmptyString(d?.lnurlSuccessUrl);
  const desc = AT.asNonEmptyString(d?.lnurlSuccessUrlDescription);
  const rows: Detail[] = [];
  const add = (k: I18nKey, v: Str | undefined, cp?: string) => {
    if (!v) return;
    const item = cp ? { value: v, copyValue: cp } : { value: v };
    rows.push({ label: t(k), values: [item] });
  };
  const toVal = (v: string) => ({
    copyValue: v,
    value: compact(v, 28, 12, 12),
  });
  const addT = (k: I18nKey, toks: string[]) => {
    if (toks.length) rows.push({ label: t(k), values: toks.map(toVal) });
  };
  add("paymentsHistoryFee", fee !== null ? fmt(fee, i.unit) : "");
  add("transactionDetailMint", i.mint);
  add("transactionDetailError", i.error);
  addT("transactionDetailUsedToken", usedTokens);
  addT("transactionDetailGainedToken", gainedTokens);
  add(
    "transactionDetailLnurlSuccessMessage",
    AT.asNonEmptyString(d?.lnurlSuccessMessage),
  );
  if (url)
    add("transactionDetailLnurlSuccessUrl", desc ? `${desc} ${url}` : url, url);
  add("transactionDetailLightningMemo", i.note === null ? invDesc : null);
  if (inv)
    add("transactionDetailLightningInvoice", compact(inv, 20, 8, 6), inv);
  if (pre)
    add("transactionDetailLightningPreimage", compact(pre, 20, 8, 6), pre);
  return rows;
};
export const useTransactionHistory = () => {
  const { lang, t } = M.useTranslation();
  const { formatDisplayedAmountText: fmtSat } = M.useDisplayAmounts();
  const nostrPictureByNpub = CS.useNostrPictureByNpub();
  const orders = useRecurringPaymentOrders();
  const tokRef = useV(DM.tokenByReferenceIdAtom);
  const contactsById = useV(DM.historyContactsByIdAtom);
  const allTx = useV(DM.allTransactionsAtom);
  const recv = useV(DM.receivedSatByRequestIdAtom);
  const transactionsById = useV(DM.transactionsByIdAtom);
  const declined = useV(DM.declinedRequestIdsAtom);
  const onchain = useOnchainTransfers();
  const recurringIntervalById: StrMap = useMemo(() => {
    const f = (o: (typeof orders)[number]) =>
      [o.id, CT.describeRecurringInterval(o.schedule.interval, t)] as const;
    return new Map(orders.map(f));
  }, [orders, t]);
  const entries = useMemo(
    () =>
      CT.withOnchainTransfers(
        allTx.filter((i) => !i.hiddenReason),
        onchain,
      ),
    [allTx, onchain],
  );
  const formatAmountText: Fmt = (a, u) =>
    a === null
      ? ""
      : u && u !== "sat"
        ? `${AT.formatInteger(a, lang)} ${u}`
        : fmtSat(a);
  return {
    entries,
    transactionsById,
    contactsById,
    nostrPictureByNpub,
    recurringIntervalById,
    t,
    formatAmountText,
    formatTimeText: (sec: number) => AT.formatClockTime(sec, lang),
    getRequestStatus: (i: Item) =>
      CT.transactionRequestStatus(i, recv, declined),
    buildProblemStatusPill: (i: Item, st: ReqSt) => buildPill(t, i, st),
    buildDetailEntries: (i: Item) =>
      buildDetails(t, i, tokRef, formatAmountText),
    buildTitle: (i: Item) => {
      if (CT.isPaymentRequestTransaction(i)) return t("requestPaymentLabel");
      const c = i.contactId ? contactsById.get(i.contactId) : null;
      if (!c) return t(CT.transactionTitleKey(i));
      const inD = i.direction === "in";
      const k = inD
        ? "transactionReceivedFromContact"
        : "transactionSentToContact";
      return c.name || c.lnAddress || t(k);
    },
  };
};
export const signedAmountText = (h: AmtFmt, i: AmtItem) => {
  const s = i.direction === "in" ? "+" : "−";
  return i.amount === null
    ? ""
    : `${s} ${h.formatAmountText(i.amount, i.unit)}`;
};
export const historyAmountText = (h: AmtFmt, i: AmtItem) =>
  i.direction === "in"
    ? h.formatAmountText(i.amount, i.unit)
    : signedAmountText(h, i);
const keysOf = (ms: readonly AT.LocalNostrMessage[]) =>
  new Set(ms.flatMap((m) => CT.tokenProofsKey(m.content) ?? []));
const hasKey = (ks: Set<string>, s: string) => {
  const k = CT.tokenProofsKey(s);
  return k !== null && ks.has(k);
};
export const useTransferCleanup = ({
  chatMessages: c,
  contacts: cs,
  currentNpub: npub,
  lifecycle: lc,
  nostrMessagesLocal: loc,
  nostrMessagesRecent: rec,
  walletTransfers: xs,
}: {
  chatMessages: readonly AT.LocalNostrMessage[];
  contacts: readonly AT.ContactRowLike[];
  currentNpub: Str;
  lifecycle: Cmds.CashuTransferLifecycle | null;
  nostrMessagesLocal: readonly AT.LocalNostrMessage[];
  nostrMessagesRecent: readonly AT.LocalNostrMessage[];
  walletTransfers: readonly LS.TokenTransfer[];
}) => {
  const triedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!lc) return;
    const sends = xs.filter((t) => t.kind === "send");
    const pend = sends.filter((t) => t.status === "pending");
    if (pend.length) {
      const out = loc.filter(
        (m) => m.direction === "out" && (m.status ?? "sent") !== "pending",
      );
      const ks = keysOf(out);
      for (const t of pend) if (hasKey(ks, t.tokenText)) void lc.forget(t.id);
    }
    const pub = LCon.decodeNpubOnce(npub ?? "");
    const tried = triedRef.current;
    const open = pub
      ? sends.filter((t) => CT.isOpenTransfer(t) && !tried.has(t.id))
      : [];
    if (!open.length) return;
    const self = new Set(
      cs.flatMap((x) =>
        LCon.decodeNpubOnce(x.npub ?? "") === pub ? [String(x.id).trim()] : [],
      ),
    );
    self.delete("");
    const ok = (m: AT.LocalNostrMessage) =>
      m.direction === "in" || self.has(String(m.contactId ?? "").trim());
    const ks = keysOf([...c, ...rec, ...loc].filter(ok));
    for (const t of open)
      if (hasKey(ks, t.tokenText)) {
        tried.add(t.id);
        void lc.returnToWallet(t.id);
      }
  }, [c, cs, lc, loc, npub, rec, xs]);
};
export const useWalletOps = () => {
  const ops = useV(DM.walletOpsAtom);
  return {
    runExclusive: ops.runExclusiveTask,
    runQueued: ops.runQueuedTask,
    walletOpRunning: useV(DM.walletOpRunningAtom),
  };
};
export const useWalletResumes = ({
  resumePendingCashuAutoswapClaims: claims,
  ...rest
}: Omit<UseMeltRecoveryParams, "records"> & {
  resumePendingCashuAutoswapClaims: Cmds.ResumePendingCashuAutoswapClaims | null;
}) => {
  const fn = useMemo(
    () =>
      claims &&
      (() =>
        void claims().catch((e: unknown) =>
          console.warn("[linky][autoswap] resumePendingClaims failed", e),
        )),
    [claims],
  );
  useResumeOnLaunchAndOnline(fn, rest.subscribeReconnect);
  useMeltRecovery({ ...rest, records: M.useTransactionRecords() });
};
export const usePaymentLog = () => LR.useAtomSuspense(DM.paymentLogAtom).value;
export const useOwnerStorage = () =>
  LR.useAtomSuspense(DM.ownerStorageAtom).value;
type Cid = S.CashuOperationId;
type TokenCmds = ReturnType<typeof DM.makeTokensCommands> | null;
type RefreshRes = "ok" | "invalid" | "transient" | "skipped";
type SetSt = (s: Str) => void;
type Len = { readonly length: number };
type ReclaimRep = { reclaimedAmount: number; reclaimedProofs: Len };
export interface WalletTokensNavigation {
  readonly leaveToWallet: () => void;
  readonly openToken: (id: Cid | null) => void;
  readonly openContacts: () => void;
}
export const useInspectCashuProofStates = () =>
  useAsyncAtom(Cmds.linkshuCommandsAtom)?.inspectCashuProofStates ?? null;
const emitAmtA = DM.issueTokenAmountAtom;
const bulkA = DM.tokenBulkCheckBusyAtom;
const pickA = DM.tokenContactPickAtom;
const recA = DM.tokenRecoveryAtom;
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
  ts.find((c) => String(c.id) === id && CT.isIssuedTransfer(c)) ?? null;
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
export const useWalletTokens = (
  nav: WalletTokensNavigation,
  mainMintUrl: string,
) => {
  const reg = useRegistry();
  const [cashuEmitAmount, setCashuEmitAmount] = LR.useAtom(emitAmtA);
  const bulkBusy = useV(bulkA);
  const recovery = useV(recA);
  const opRunning = useV(DM.walletOpRunningAtom);
  const { cashuBalance } = useWalletBalance(mainMintUrl);
  const cmds = useAsyncAtom(DM.tokensCommandsAtom);
  const { toast, setStatus, t } = M.useUi();
  const { transfers } = useWalletInventory();
  const st = (k: I18nKey) => setStatus(t(k));
  const ts = (k: I18nKey) => toast(t(k));
  const err = (d: string) => setStatus(`${t("errorPrefix")}: ${d}`);
  const onStart = (k: I18nKey) => ({ onStarted: () => st(k) });
  const upd = async (fn: "markExternalized" | "markIssued", id: Cid) => {
    const out = cmds ? await cmds[fn](id) : null;
    if (out?._tag === "Done") return true;
    return (err(out ? out.detail : NO_STORE), false);
  };
  const checkIssued = useCallback(
    () => cmds?.checkIssuedClaims() ?? Promise.resolve({ claimed: [] }),
    [cmds],
  );
  const checkSingleIssuedCashuTokenIsClaimed = useCallback(
    async (id: Cid) => (await checkIssued()).claimed.some((e) => e.id === id),
    [checkIssued],
  );
  const fin = <R extends RefreshRes>(r: R, tk: I18nKey, v?: Str) => {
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
      const g = reg.get(DM.tokenRunGuardsAtom).reclaim;
      const busy =
        reg.get(DM.walletOpRunningAtom) || reg.get(bulkA) || reg.get(recA).busy;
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
    emitCashuToken: async (opts?: { note?: Str }) => {
      const amt = Number.parseInt(reg.get(emitAmtA).trim(), 10);
      if (!Number.isFinite(amt) || amt <= 0) return st("payInvalidAmount");
      if (reg.get(DM.walletOpRunningAtom)) return;
      if (cashuBalance < amt) return st("payInsufficient");
      if (!cmds) return err(NO_STORE);
      const memo = (opts?.note ?? "").trim() || null;
      const out = await cmds.issueToken(
        { amountSat: amt, memo },
        onStart("cashuEmitting"),
      );
      if (out._tag === "Issued") {
        reg.set(emitAmtA, "");
        setStatus(null);
        const rid = S.CashuOperationId.fromUnknown(out.receipt.operationId);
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
    p.walletTransfers.some(CT.isIssuedTransfer) || p.walletProofs.some(isOut);
  const cmds = useAsyncAtom(DM.tokensCommandsAtom);
  const fmt = M.useDisplayAmounts().formatDisplayedAmountText;
  const { toast, t } = M.useUi();
  const ref = useLatest({ cmds, fmt, toast, t });
  M.useSerialPasses(has ? true : null, async (_, dead) => {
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
  defaultMintUrl: Str;
  isMintDeleted: (mintUrl: string) => boolean;
  mainMintUrl: string;
  mintInfoDeduped: ReadonlyArray<{ canonicalUrl?: Str }>;
  readSeenMints: () => string[];
  recoverEnvelopes: () => Promise<void>;
  rememberSeenMint: (mintUrl: Str | undefined) => void;
  walletMints: ReadonlyArray<string>;
}) => {
  const reg = useRegistry();
  const patch = M.useAtomPatch(recA);
  const cmds = useAsyncAtom(DM.tokensCommandsAtom);
  const { toast, t } = M.useUi();
  const run = async (mode: DM.RecoverMode) => {
    const g = reg.get(DM.tokenRunGuardsAtom).recover;
    if (g.isRunning() || reg.get(recA).busy || reg.get(DM.walletOpRunningAtom))
      return;
    if (!cmds) return toast(t("seedMissing"));
    g.enter();
    try {
      s.rememberSeenMint(s.mainMintUrl);
      const info = s.mintInfoDeduped.map((i) => i.canonicalUrl ?? "");
      const knownMints = [...s.walletMints, ...info, ...s.readSeenMints()];
      const cArgs = { ...s, defaultMint: s.defaultMintUrl, knownMints };
      const mints = DM.restoreCandidates(cArgs);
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
  const reg = useRegistry();
  const { transfers } = useWalletInventory();
  const pickId = useV(pickA);
  const cmds = useAsyncAtom(DM.tokensCommandsAtom);
  const { setStatus, t } = M.useUi();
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
    sendCashuTokenToContact: async (c: AT.ContactIdentityRowLike, id: Cid) => {
      reg.set(pickA, null);
      if (!cmds) return setStatus(`${t("errorPrefix")}: ${NO_STORE}`);
      const transfer = findIssued(transfers, id);
      const onClosed = () => openChat((c.id ?? "").trim());
      const out = await cmds.sendIssuedToken({
        transfer,
        contact: c,
        onClosed,
      });
      if (out._tag === "Sent") return;
      const k = SEND_STATUS[out._tag];
      if (k) setStatus(t(k));
      else if (out._tag === "NotClosed" || out._tag === "Failed")
        setStatus(`${t("errorPrefix")}: ${out.detail}`);
    },
  };
};
