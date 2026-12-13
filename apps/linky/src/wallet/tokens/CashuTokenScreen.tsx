import { CashuOperationId, type ContactId } from "@linky-fit/linksync";
import * as Lsh from "@linky-fit/linkshu";
import { useAtom, useAtomValue as useV } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import * as U from "@linky-fit/linky-core/utils";
import * as LW from "@linky-fit/linky-core/lib/wallet";
import { useContacts } from "@linky-fit/linky-core/react/contacts";
import * as RM from "@linky-fit/linky-core/react/misc";
import * as RW from "@linky-fit/linky-core/react/wallet";
import type { InspectCashuProofStates } from "@linky-fit/linky-core/state/linkshu";
import { localMessagesAtom } from "@linky-fit/linky-core/state/messages";
import * as SW from "@linky-fit/linky-core/state/wallet";
import * as UI from "@linky-fit/ui";
import { useIsFocused } from "expo-router";
import {
  Component,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as Helpe from "../../contacts/helpers";
import { ShareOptionsSheet } from "../../contacts/ShareOptionsSheet";
import { AppScreen } from "../../navigation/AppScreen";
import * as Nav from "../../navigation/navigate";
import { canWriteNfc } from "../../nfc/nfc";
import { useWriteTokenToNfc } from "../../nfc/useNfcWrite";
import { useNetworkReady } from "../../shell/shellHooks";
import * as H from "../hooks";
import { AmountKeypad, DisplayAmount, PaymentNoteInput } from "../screens";
const R_TOKENS = { kind: "cashuTokens" } as const;
const R_NEW = { kind: "cashuTokenNew" } as const;
const R_EMIT = { kind: "cashuTokenEmit" } as const;
const R_PROOFS = { kind: "cashuProofs" } as const;
const SEND_ST: Partial<Record<Lsh.TokenTransfer["status"], I18nKey>> = {
  issued: "cashuTransferIssued",
  pending: "cashuPendingHint",
  externalized: "cashuOnNfc",
  returned: "cashuTransferReturned",
  done: "cashuTransferClaimed",
};
const RECV_ST: Partial<Record<Lsh.TokenTransfer["status"], I18nKey>> = {
  pending: "cashuReceivePending",
  done: "cashuTransferReceived",
};
const MINT_ST: Record<Lsh.ProofStateSnapshot["state"], I18nKey> = {
  unspent: "cashuMintStateUnspent",
  pending: "cashuMintStatePending",
  spent: "cashuMintStateSpent",
  unknown: "cashuMintStateUnknown",
};
const SEC_KEY = {
  available: "cashuProofStateAvailable",
  held: "cashuProofStateHeld",
  handedOut: "cashuProofStateHandedOut",
} as const;
type Sec = keyof typeof SEC_KEY;
type ProofItem =
  | { kind: "section" | "empty"; section: Sec }
  | { kind: "proof"; proof: Lsh.StoredProof };
const trKey = (tr: Lsh.TokenTransfer) => tr.id;
const pfKey = (it: ProofItem) =>
  it.kind === "proof" ? it.proof.id : `${it.kind}-${it.section}`;
const idOf = (it: { id: CashuOperationId }) => it.id;
const isOut = (s: Lsh.ProofState) => s === "handedOut" || s === "externalized";
const useAutoCheck = (hasOut: boolean, run: () => void) => {
  const ran = useRef(false);
  useEffect(() => {
    if (!hasOut || ran.current) return;
    ran.current = true;
    run();
  }, [hasOut, run]);
};
class QrFits extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
function TokenHandoff(p: {
  transfer: Lsh.TokenTransfer;
  chats: ReadonlyArray<U.LocalNostrMessage>;
  contacts: ReadonlyArray<{ id: ContactId; name?: string | null }>;
}) {
  const { t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const { kind, status } = p.transfer;
  const loc: I18nKey =
    status === "externalized"
      ? "cashuHandoffNfc"
      : kind === "receive"
        ? "cashuHandoffReceived"
        : status === "issued"
          ? "cashuHandoffIssued"
          : status === "returned"
            ? "cashuHandoffReclaimed"
            : "cashuHandoffUnknown";
  return H.col(
    { alignItems: "flex-start", gap: "$xs" },
    !p.chats.length
      ? H.txt(t(loc))
      : p.chats.map((m) => {
          const k: I18nKey =
            m.direction === "in"
              ? "cashuReceivedInChat"
              : m.status === "pending"
                ? "cashuQueuedInChat"
                : "cashuSentInChat";
          const who =
            p.contacts.find((c) => c.id === m.contactId)?.name ||
            t("cashuChatContact");
          return H.gbtn(
            `${t(k)} · ${who}`,
            () => push({ kind: "chat", id: m.contactId }),
            { key: m.id, icon: "MessageCircle" },
          );
        }),
    p.chats.length > 0 &&
      status === "externalized" &&
      H.txt(t("cashuHandoffNfc")),
  );
}
function TokenQr(p: {
  tokenText: string;
  copyText: (s: string) => Promise<void>;
}) {
  const { t } = RM.useTranslation();
  const [vis, setVis] = useState(false);
  const val = p.tokenText.trim();
  if (!vis)
    return H.sbtn(t("cashuShowTokenQr"), () => setVis(true), {
      testID: "token-qr-show",
      disabled: !val,
    });
  return (
    <QrFits fallback={H.muted(t("cashuTokenStaticQrUnavailable"))}>
      <UI.QRCode
        value={val}
        testID="token-qr"
        accessibilityLabel={t("copy")}
        tooltip={t("copy")}
        onPress={() => void p.copyText(val)}
      />
    </QrFits>
  );
}
function TokenProofStatus(p: {
  proofs: ReadonlyArray<Lsh.StoredProof>;
  inspect: InspectCashuProofStates | null;
  busy: boolean;
}) {
  const { t, lang } = RM.useTranslation();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const { reports, loading, refresh, checkedAt } = RW.useTokenProofStates(
    p.proofs,
    p.inspect,
  );
  const byId = new Map(reports.map((r) => [r.proofId, r.state]));
  const s = { unspent: 0, pending: 0, spent: 0, unknown: 0 };
  for (const pr of p.proofs)
    s[pr.state === "spent" ? "spent" : (byId.get(pr.id) ?? "unknown")] +=
      pr.amount;
  const rows: ReadonlyArray<readonly [boolean, I18nKey, number]> = [
    [true, "cashuUnspentProofs", s.unspent],
    [true, "cashuPendingAtMint", s.pending],
    [s.spent > 0, "cashuSpentProofs", s.spent],
    [s.unknown > 0, "cashuUnknownProofs", s.unknown],
  ];
  return (
    <UI.Card aria-label={t("cashuProofStatus")} testID="token-proof-status">
      {H.sec(
        t("cashuProofStatus"),
        loading ? (
          H.loading(t("cashuCheckingProofs"))
        ) : (
          <>
            {rows.map(([ok, k, v]) => (ok ? H.kv(t(k), fmt(v)) : null))}
            {s.pending > 0 && H.cap(t("cashuPendingQuoteExpiryHint"))}
            {s.unknown > 0 && H.cap(t("cashuUnknownProofsHint"))}
            {checkedAt !== null &&
              H.cap(
                `${t("cashuProofLastChecked")}: ${U.formatTimeAgo(checkedAt, lang)}`,
              )}
          </>
        ),
      )}
      {H.sbtn(t("cashuRefreshProofs"), refresh, {
        size: "sm",
        alignSelf: "flex-start",
        disabled: loading || p.busy || !p.inspect,
      })}
    </UI.Card>
  );
}
export function CashuTokenScreen() {
  const { t } = RM.useTranslation();
  const route = Nav.useRoute("cashuToken");
  const { loaded, transfers } = RW.useWalletInventory();
  const items = useMemo(
    () =>
      transfers.flatMap((transfer) => {
        const id = CashuOperationId.fromUnknown(transfer.id);
        return id.ok ? [{ id: id.value, transfer }] : [];
      }),
    [transfers],
  );
  const item = Nav.useRouteItem(
    "cashuToken",
    "id",
    loaded ? items : null,
    idOf,
  );
  return H.itemScreen(
    route,
    R_TOKENS,
    item._tag === "NotFound",
    item._tag === "Found" ? (
      <TokenDetail key={item.value.id} {...item.value} />
    ) : null,
    t("loading"),
  );
}
function TokenDetail({
  id,
  transfer: tr,
}: {
  id: CashuOperationId;
  transfer: Lsh.TokenTransfer;
}) {
  const { lang, t } = RM.useTranslation();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const setStatus = RM.useSetStatus();
  const { showPaidOverlay } = RM.usePaidOverlayCommands();
  const copyText = Helpe.useCopyText();
  const shareText = Helpe.useShareText();
  const { replace } = Nav.useNavigate();
  const contacts = useContacts();
  const messages = useV(localMessagesAtom);
  const proofs = RW.useOperationProofs(Lsh.OperationId.make(id));
  const inspect = RW.useInspectCashuProofStates();
  const tokens = H.useWalletTokens();
  const nfc = useWriteTokenToNfc(tokens.markCashuTokenExternalized);
  const del = RM.useArmedAction(() => setStatus(t("deleteArmedHint")));
  const busy = tokens.tokenWorkIsBusy;
  const { tokenText: tok, amount } = tr;
  const isSend = tr.kind === "send";
  const chats = useMemo(
    () =>
      LW.tokenChatMessages(messages)(tok).filter(
        (m) => m.direction === (isSend ? "out" : "in"),
      ),
    [isSend, messages, tok],
  );
  const mintDisp = LW.getMintDisplay(tr.mint);
  const isIssued = isSend && tr.status === "issued";
  const sending = useV(H.tokenSendsInFlightAtom).includes(id);
  const isOpen = isSend && LW.canReturnTransfer(tr);
  const isFailRx = tr.kind === "receive" && tr.status === "failed";
  const allSpent =
    proofs.length > 0 &&
    proofs.reduce((s, p) => s + p.amount, 0) === amount &&
    proofs.every((p) => p.state === "spent");
  const hasOut = proofs.some((p) => isOut(p.state));
  const reclaim =
    isSend &&
    tr.status !== "returned" &&
    hasOut &&
    (chats.length > 0 || tr.status === "done");
  const canRet = !allSpent && (LW.canReturnTransfer(tr) || reclaim);
  const stKey =
    isSend && tr.status === "done" && hasOut
      ? "cashuAwaitingClaim"
      : ((isSend ? SEND_ST : RECV_ST)[tr.status] ?? null);
  const url = U.buildCashuShareUrl(tok);
  const shareMsg = !url
    ? ""
    : amount > 0
      ? H.sub(t("cashuShareMessageWithAmount"), fmt(amount), url)
      : H.sub(t("cashuShareMessage"), url);
  const checkRef = RM.useLatest(tokens.checkSingleIssuedCashuTokenIsClaimed);
  const focused = useIsFocused();
  const netReady = useNetworkReady().ready;
  const polling = isIssued && focused && netReady;
  useEffect(() => {
    if (!polling) return;
    let dead = false;
    let run = false;
    const tick = async () => {
      if (dead || run) return;
      run = true;
      try {
        if ((await checkRef.current(id)) && !dead) {
          showPaidOverlay(t("cashuTokenClaimed"));
          replace(R_TOKENS);
        }
      } finally {
        run = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 10_000);
    return () => ((dead = true), clearInterval(timer));
  }, [checkRef, id, polling, replace, showPaidOverlay, t]);
  const [sheet, setSheet] = useState<string | null>(null);
  const share = H.useSingleFlight(async () => {
    if (Helpe.canShareText()) await shareText(shareMsg);
    else setSheet(shareMsg);
    if (tr.status === "pending") await tokens.markCashuTokenIssued(id);
  });
  const check = H.useSingleFlight(
    async () => void (await tokens.checkAndRefreshCashuToken(id)),
  );
  const takeBack = H.useSingleFlight(() =>
    reclaim
      ? tokens.reclaimCashuTransfer(id)
      : tokens.returnCashuTokenToWallet(id),
  );
  const closed = tr.status === "done" || tr.status === "returned";
  const err = isFailRx
    ? (U.formatStoredCashuError(tr.error) ?? t("cashuReceiveFailed"))
    : U.formatStoredCashuError(tr.error);
  const rows: ReadonlyArray<
    readonly [
      boolean,
      UI.IconName,
      I18nKey,
      string,
      () => void,
      boolean,
      boolean?,
    ]
  > = [
    [
      isOpen || isFailRx,
      "RefreshCcw",
      "cashuCheckToken",
      "token-check",
      check.run,
      busy || check.busy,
    ],
    [
      canRet,
      "Wallet",
      "cashuReturnToWallet",
      "token-return",
      takeBack.run,
      busy || takeBack.busy,
    ],
    [
      !closed && allSpent,
      "Trash2",
      "delete",
      "token-delete",
      () => del.confirm(() => void tokens.deleteCashuToken(id)),
      false,
      del.armed,
    ],
  ];
  const visRows = rows.filter(([show]) => show);
  const emptyTok = !tok.trim();
  const hasContactSend = isIssued && contacts.length > 0;
  return H.col(
    "$lg",
    <DisplayAmount
      amount={amount}
      accessibilityLabel={t("cashuToken")}
      testID="token-amount"
      caption={
        mintDisp ? `${t("transactionDetailMint")}: ${mintDisp}` : undefined
      }
    />,
    H.col(
      "$sm",
      <TokenHandoff transfer={tr} chats={chats} contacts={contacts} />,
      H.muted(`${t("cashuCreated")} ${U.formatTimeAgo(tr.createdAt, lang)}`),
      !isFailRx &&
        stKey &&
        H.cap(t(stKey), { center: true, testID: "token-status" }),
      err && H.notice(err),
    ),
    isSend && proofs.length > 0 && (
      <TokenProofStatus proofs={proofs} inspect={inspect} busy={busy} />
    ),
    <TokenQr tokenText={tok} copyText={copyText} />,
    H.col(
      "$sm",
      hasContactSend &&
        H.btn(
          t("cashuSendToContact"),
          () => tokens.startSendCashuTokenToContact(id),
          {
            testID: "token-send-to-contact",
            loading: sending,
            disabled: sending || emptyTok,
          },
        ),
      isOpen && shareMsg
        ? H.btn(t("share"), share.run, {
            variant: hasContactSend ? "secondary" : "primary",
            icon: "Share2",
            testID: "token-share",
            loading: share.busy,
          })
        : H.sbtn(t("copy"), () => copyText(tok), {
            icon: "Copy",
            testID: "token-copy",
            disabled: emptyTok,
          }),
      isOpen &&
        canWriteNfc() &&
        H.sbtn(t("uploadToNfc"), () => nfc.writeToken(id, tok), {
          icon: "Radio",
          testID: "token-nfc",
          disabled: emptyTok,
        }),
    ),
    nfc.dialog,
    visRows.length > 0 &&
      H.sec(
        { grouped: true },
        ...visRows.map(
          ([, icon, key, testID, onPress, disabled, destructive]) =>
            H.lr(t(key), {
              key: testID,
              icon,
              chevron: false,
              testID,
              onPress,
              disabled,
              destructive,
            }),
        ),
      ),
    sheet !== null && (
      <ShareOptionsSheet text={sheet} onClose={() => setSheet(null)} />
    ),
  );
}
export function CashuTokenNewScreen() {
  const { t } = RM.useTranslation();
  const cmds = H.useWalletCommands();
  const busy = useV(SW.walletOpRunningAtom);
  const [draft, setDraft] = useAtom(SW.receiveTokenDraftAtom);
  const saveTok = (tok: string) =>
    cmds?.().saveCashuFromText(tok, {
      navigateToTokens: true,
      onResolved: (r) =>
        r === "terminal" && setDraft((c) => (c.includes(tok.trim()) ? "" : c)),
    });
  const save = H.useSingleFlight(async () => {
    const tok = LW.extractCashuTokenFromText(draft) ?? draft;
    if (tok.trim()) await saveTok(tok);
  });
  const onChange = (val: string) => {
    const tok = busy ? null : LW.extractCashuTokenFromText(val);
    if (!tok) return setDraft(val);
    setDraft(tok);
    if (!save.busy) void saveTok(tok);
  };
  return (
    <AppScreen route={R_NEW}>
      {H.col(
        "$lg",
        H.field(t("cashuToken"), draft, onChange, {
          multiline: true,
          testID: "token-paste-input",
          placeholder: t("cashuPasteManualHint"),
          ...H.RAW,
        }),
        H.btn(t("cashuSave"), save.run, {
          testID: "token-paste-save",
          loading: save.busy,
          disabled: !draft.trim() || busy || !cmds,
        }),
      )}
    </AppScreen>
  );
}
export function CashuTokenEmitScreen() {
  const { t } = RM.useTranslation();
  const bal = H.useLoadedBalance();
  return (
    <AppScreen route={R_EMIT}>
      {bal ? <EmitForm balance={bal} /> : H.loading(t("loading"))}
    </AppScreen>
  );
}
function EmitForm({
  balance: b,
}: {
  balance: NonNullable<ReturnType<typeof H.useLoadedBalance>>;
}) {
  const { t } = RM.useTranslation();
  const da = RM.useDisplayAmounts();
  const {
    cashuEmitAmount: amt,
    emitCashuToken,
    setCashuEmitAmount: setAmt,
  } = H.useWalletTokens();
  const offerMove = H.useMintMoveOffer();
  const [dismissed, setDismissed] = useState(false);
  const [note, setNote] = useState("");
  const input = RW.useAmountInputKeypad({
    amount: amt,
    onAmountChange: setAmt,
    displayAmounts: da,
    readClipboardText: Helpe.readClipboardText,
  });
  const emit = H.useSingleFlight(() =>
    emitCashuToken({ note: note.trim() || null }),
  );
  const { cashuBalance: avail, cashuIsBusy: busy } = b;
  const sat = Number.parseInt(amt.trim(), 10);
  const low = sat > avail;
  const invalid = !Number.isFinite(sat) || sat <= 0 || low || busy;
  const moveLbl =
    b.cashuHasMultipleAcceptedMints &&
    low &&
    sat <= b.cashuBalanceAfterMelt &&
    !dismissed
      ? b.cashuMeltToMainMintButtonLabel
      : null;
  return H.col(
    { gap: "$lg", flexGrow: 1 },
    moveLbl &&
      H.notice(t("cashuMultipleMintsWarningTitle"), "accent", {
        icon: "CircleAlert",
        description: t("cashuMultipleMintsWarningBody"),
        action: { label: moveLbl, onPress: () => offerMove() },
        dismiss: { label: t("close"), onPress: () => setDismissed(true) },
      }),
    H.gbtn(
      `${t("availablePrefix")} ${da.formatDisplayedAmountText(avail)}`,
      () => setAmt(String(avail)),
      {
        alignSelf: "flex-start",
        disabled: avail <= 0 || busy,
      },
    ),
    <AmountKeypad
      amount={amt}
      input={input}
      disabled={busy || emit.busy}
      below={
        <PaymentNoteInput
          disabled={busy || emit.busy}
          onChange={setNote}
          value={note}
        />
      }
    />,
    low &&
      !moveLbl &&
      H.notice(t("payInsufficient"), "accent", { icon: "CircleAlert" }),
    H.btn(t("cashuEmit"), emit.run, {
      testID: "token-emit-submit",
      loading: emit.busy,
      disabled: invalid || emit.busy,
      tooltip: low ? t("payInsufficient") : undefined,
    }),
  );
}
export function CashuTokensScreen() {
  const { t } = RM.useTranslation();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const { push } = Nav.useNavigate();
  const contacts = useContacts();
  const messages = useV(localMessagesAtom);
  const { loaded, proofs, transfers: allTr } = RW.useWalletInventory();
  const spent = RW.usePendingSendsSpentProofs();
  const busy = useV(SW.walletOpRunningAtom);
  const cmds = H.useWalletCommands();
  const tokens = H.useWalletTokens();
  const canRestore = H.useCanRestoreTokens();
  const {
    tokensRestoreIsBusy: restoring,
    tokensRestoreProgress: prog,
    checkIssuedCashuTokensAndDeleteClaimed: checkIssued,
  } = tokens;
  const allP = useMemo(() => [...proofs, ...spent], [proofs, spent]);
  const now = Math.floor(H.useTick(true, 60_000) / 1_000);
  const transfers = useMemo(
    () => LW.pendingTokenTransfers(allTr, allP),
    [allTr, allP],
  );
  const chatsFor = useMemo(() => LW.tokenChatMessages(messages), [messages]);
  const hasOut = allP.some((p) => isOut(p.state));
  const { byMint, avail, pend } = useMemo(() => {
    const map = new Map<Lsh.StoredProof["mint"], { a: number; p: number }>();
    let avail = 0;
    let pend = 0;
    for (const pr of allP) {
      if (pr.state !== "available" && !isOut(pr.state)) continue;
      const b = map.get(pr.mint) ?? { a: 0, p: 0 };
      if (pr.state === "available") {
        b.a += pr.amount;
        avail += pr.amount;
      } else {
        b.p += pr.amount;
        pend += pr.amount;
      }
      map.set(pr.mint, b);
    }
    return {
      byMint: [...map].sort(([a], [b]) => a.localeCompare(b)),
      avail,
      pend,
    };
  }, [allP]);
  useAutoCheck(
    hasOut,
    useMemo(() => () => void checkIssued(), [checkIssued]),
  );
  const age = (ts: number) => {
    const m = Math.max(0, Math.floor((now - ts) / 60));
    const h = Math.floor(m / 60);
    const d = Math.max(0, Math.floor((now - ts) / 86_400));
    return m < 1
      ? t("cashuJustCreated")
      : h < 1
        ? H.sub(t("cashuPendingMinutes"), String(m))
        : d < 1
          ? H.sub(t("cashuPendingHours"), String(h))
          : d === 1
            ? t("cashuPendingOneDay")
            : H.sub(t("cashuPendingDays"), String(d));
  };
  const rStat =
    prog?.phase === "refreshing"
      ? t("cashuRestoreRefreshing")
      : prog?.phase === "scanning"
        ? H.sub(
            t("cashuRestoreScanProgress"),
            String(prog.completedKeysets),
            String(prog.totalKeysets),
            String(prog.totalMints),
          )
        : t("cashuRestorePreparing");
  const scan =
    prog?.phase === "scanning" && prog.totalKeysets > 0 ? prog : null;
  const bold = (s: string) => H.txt(s, { variant: "caption", bold: true });
  const header = H.col(
    { gap: "$lg", paddingBottom: "$md" },
    byMint.length <= 1 ? (
      H.row(
        { gap: "$lg", alignItems: "flex-start" },
        ...(
          [
            ["cashuBalance", avail],
            ["cashuPendingBalance", pend],
          ] as const
        ).map(([k, amt]) =>
          H.col(
            { key: k, flex: 1, gap: "$xs", alignItems: "center" },
            H.muted(t(k), { variant: "label", textAlign: "center" }),
            <DisplayAmount amount={amt} testID="cashu-token-balance" />,
          ),
        ),
      )
    ) : (
      <UI.DataTable
        fill
        accessibilityLabel={t("mintBalance")}
        columns={[
          { key: "mint", label: t("cashuProofsColumnMint") },
          { key: "available", label: t("cashuBalance") },
          { key: "pending", label: t("cashuPendingBalance") },
        ]}
        rows={[
          ...byMint.map(([m, b]) => ({
            key: m,
            cells: [LW.getMintDisplay(m), fmt(b.a), fmt(b.p)],
          })),
          {
            key: "total",
            cells: [
              bold(t("cashuTotalBalance")),
              bold(fmt(avail)),
              bold(fmt(pend)),
            ],
          },
        ]}
      />
    ),
    H.row(
      "$sm",
      H.sbtn(t("cashuInspectProofs"), () => push(R_PROOFS), {
        flex: 1,
        testID: "tokens-proofs",
      }),
      H.btn(t("cashuEmit"), () => push(R_EMIT), {
        flex: 1,
        testID: "tokens-emit",
        disabled: busy,
      }),
    ),
    H.row(
      { justifyContent: "space-between" },
      H.txt(`${t("cashuPendingTransfers")} · ${transfers.length}`, {
        flexShrink: 1,
      }),
      H.sbtn(t("cashuCheckIssuedTokens"), checkIssued, {
        size: "sm",
        testID: "tokens-check-issued",
        disabled: !hasOut || busy || tokens.cashuBulkCheckIsBusy,
      }),
    ),
  );
  const footer = H.col(
    { gap: "$lg", paddingTop: "$lg" },
    H.sbtn(t("restoreTokens"), () => cmds?.().restoreMissingTokens(), {
      testID: "tokens-restore",
      loading: restoring,
      disabled: !cmds || !canRestore || busy || tokens.cashuBulkCheckIsBusy,
    }),
    restoring &&
      (scan
        ? H.col(
            "$sm",
            <UI.Progress
              value={scan.completedKeysets}
              max={scan.totalKeysets}
              accessibilityLabel={t("restoring")}
            />,
            H.muted(rStat, { role: "status" }),
          )
        : H.loading(rStat)),
    H.muted(t("cashuMissingRestoreHint")),
  );
  const renderTr = (tr: Lsh.TokenTransfer) => {
    const chats = chatsFor(tr.tokenText).filter((m) => m.direction === "out");
    const partial = allP.some(
      (p) => p.operationId === tr.id && p.state === "spent",
    );
    const st = t(
      partial
        ? "cashuPartiallyClaimed"
        : tr.status === "pending"
          ? "cashuAwaitingDelivery"
          : "cashuAwaitingClaim",
    );
    return H.col(
      { testID: "cashu-transfer-row", gap: "$xs", paddingBottom: "$md" },
      H.lr(H.txt(fmt(tr.amount), { variant: "label", bold: true }), {
        description: [LW.getMintDisplay(tr.mint), age(tr.createdAt)]
          .filter(Boolean)
          .join(" · "),
        trailing: H.pill(st, "warning"),
        accessibilityLabel: `${t("cashuToken")}: ${fmt(tr.amount)}`,
        onPress: () => {
          const id = CashuOperationId.fromUnknown(tr.id);
          if (id.ok) push({ kind: "cashuToken", id: id.value });
        },
      }),
      <TokenHandoff transfer={tr} chats={chats} contacts={contacts} />,
    );
  };
  return (
    <AppScreen route={R_TOKENS} fill>
      {H.col(
        { flex: 1 },
        loaded ? (
          <UI.VirtualList
            testID="cashu-transfers"
            data={transfers}
            keyOf={trKey}
            renderItem={renderTr}
            header={header}
            empty={H.empty(t("cashuTransfersEmpty"))}
            footer={footer}
            bottomInset={UI.floatingActionButtonClearance}
          />
        ) : (
          H.loading(t("loading"))
        ),
        <UI.FloatingActionButton
          icon="Plus"
          label={t("cashuAddToken")}
          testID="tokens-add"
          onPress={() => push(R_NEW)}
        />,
      )}
    </AppScreen>
  );
}
export function CashuProofsScreen() {
  const { t } = RM.useTranslation();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const { loaded, proofs } = RW.useWalletInventory();
  const bal = H.useLoadedBalance();
  const busy = bal?.cashuIsBusy ?? true;
  const inspect = RW.useInspectCashuProofStates();
  const tokens = H.useWalletTokens();
  const cmds = H.useWalletCommands();
  const offerMove = H.useMintMoveOffer();
  const canRestore = H.useCanRestoreTokens();
  const {
    tokensRestoreIsBusy: restoring,
    checkIssuedCashuTokensAndDeleteClaimed: checkIssued,
  } = tokens;
  const {
    reports,
    loading: checking,
    refresh,
  } = RW.useTokenProofStates(proofs, inspect);
  const mintState = useMemo(
    () => new Map(reports.map((r) => [r.proofId, r.state])),
    [reports],
  );
  const { bySec, items } = useMemo(() => {
    const byS = (s: Lsh.ProofState) =>
      proofs.filter((p) => p.state === s).sort((a, b) => b.amount - a.amount);
    const bySec = {
      available: byS("available"),
      held: byS("held"),
      handedOut: [...byS("handedOut"), ...byS("externalized")],
    } satisfies Record<Sec, ReadonlyArray<Lsh.StoredProof>>;
    const items: ProofItem[] = [];
    for (const section of ["available", "held", "handedOut"] as const) {
      const ps = bySec[section];
      if (section !== "available" && !ps.length) continue;
      items.push({ kind: "section", section });
      if (!ps.length) items.push({ kind: "empty", section });
      for (const proof of ps) items.push({ kind: "proof", proof });
    }
    return { bySec, items };
  }, [proofs]);
  const hasOut = bySec.handedOut.length > 0;
  useAutoCheck(
    hasOut,
    useMemo(
      () => () => void checkIssued().then(refresh),
      [checkIssued, refresh],
    ),
  );
  const bulkBusy = busy || tokens.cashuBulkCheckIsBusy;
  const renderItem = (it: ProofItem) => {
    if (it.kind === "empty") return H.empty(t("cashuNoProofs"));
    if (it.kind === "proof") {
      const st = checking ? null : (mintState.get(it.proof.id) ?? "unknown");
      return H.lr(fmt(it.proof.amount), {
        testID: "proof-row",
        description: LW.getMintDisplay(it.proof.mint),
        value: st === null ? "…" : t(MINT_ST[st]),
      });
    }
    const s = it.section;
    const total = bySec[s].reduce((acc, p) => acc + p.amount, 0);
    return H.col(
      { gap: "$md", paddingTop: s === "available" ? "$none" : "$xxl" },
      H.row(
        { justifyContent: "space-between", flexWrap: "wrap" },
        H.txt(`${t(SEC_KEY[s])} · ${fmt(total)}`, {
          testID: "proof-section-title",
        }),
        s === "available" &&
          H.row(
            "$sm",
            H.sbtn(t("cashuRefreshProofs"), refresh, {
              size: "sm",
              disabled: checking || busy || !inspect,
            }),
            H.sbtn(
              t("cashuCheckAllTokens"),
              () => tokens.checkAllCashuTokensAndDeleteInvalid().then(refresh),
              {
                size: "sm",
                testID: "proofs-check-all",
                disabled: bulkBusy || checking || !proofs.length,
              },
            ),
          ),
      ),
      s === "held" &&
        H.muted(
          t(
            bySec.held.some((p) => p.operationId === null)
              ? "cashuHeldUnknownHint"
              : "cashuHeldProofsHint",
          ),
        ),
    );
  };
  const footBtns: ReadonlyArray<
    readonly [
      boolean,
      I18nKey | null,
      string,
      () => unknown,
      string,
      boolean,
      boolean?,
    ]
  > = [
    [
      Boolean(bal?.cashuMeltToMainMintButtonLabel),
      null,
      bal?.cashuMeltToMainMintButtonLabel ?? "",
      offerMove,
      "proofs-move-to-default",
      bulkBusy,
    ],
    [
      true,
      null,
      t("restoreTokens"),
      () => cmds?.().restoreMissingTokens(),
      "proofs-restore",
      !cmds || !canRestore || busy,
      restoring,
    ],
    [
      hasOut,
      "cashuReclaimHint",
      t("cashuReclaimHandedOut"),
      () => cmds?.().reclaimHandedOutTokens().then(refresh),
      "proofs-reclaim",
      !cmds || bulkBusy || restoring,
    ],
    [
      true,
      "cashuRestoreAndReclaimHint",
      t("cashuRestoreAndReclaimAll"),
      () => cmds?.().restoreAndReclaimAllTokens().then(refresh),
      "proofs-restore-all",
      !cmds || !canRestore || bulkBusy || restoring,
    ],
  ];
  return (
    <AppScreen route={R_PROOFS} fill>
      {loaded ? (
        <UI.VirtualList
          testID="cashu-proofs"
          data={items}
          keyOf={pfKey}
          renderItem={renderItem}
          header={
            checking
              ? H.loading(t("cashuCheckingProofs"))
              : H.col(
                  { paddingBottom: "$lg" },
                  H.muted(t("cashuInventoryHint")),
                )
          }
          footer={H.col(
            { gap: "$md", paddingTop: "$xxl" },
            ...footBtns.flatMap(
              ([show, hint, lbl, fn, testID, disabled, loading]) =>
                show
                  ? [
                      ...(hint ? [H.muted(t(hint), { key: hint })] : []),
                      H.sbtn(lbl, fn, {
                        key: testID,
                        testID,
                        disabled,
                        loading,
                      }),
                    ]
                  : [],
            ),
          )}
        />
      ) : (
        H.loading(t("loading"))
      )}
    </AppScreen>
  );
}
