import { CashuOperationId, type ContactId } from "@linky-fit/linksync";
import {
  OperationId,
  type ProofState,
  type ProofStateSnapshot,
  type StoredProof,
  type TokenTransfer,
} from "@linky-fit/linkshu";
import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { formatStoredCashuError } from "@linky-fit/linky-core/lib/cashuStoredError";
import { canReturnTransfer } from "@linky-fit/linky-core/lib/cashuTransfers";
import {
  pendingTokenTransfers,
  tokenChatMessages,
} from "@linky-fit/linky-core/lib/pendingTokenTransfers";
import { getMintDisplay } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { extractCashuTokenFromText } from "@linky-fit/linky-core/lib/tokenText";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import {
  usePaidOverlayCommands,
  useSetStatus,
} from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { useTokenProofStates } from "@linky-fit/linky-core/react/wallet/useTokenProofStates";
import * as inv from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { useInspectCashuProofStates } from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import type { InspectCashuProofStates } from "@linky-fit/linky-core/state/linkshu/commands";
import { localMessagesAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { receiveTokenDraftAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { buildCashuShareUrl } from "@linky-fit/linky-core/utils/deepLinks";
import { formatTimeAgo } from "@linky-fit/linky-core/utils/formatting";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import * as UI from "@linky-fit/ui";
import { Redirect, useIsFocused } from "expo-router";
import {
  Component,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  canShareText,
  readClipboardText,
  useCopyText,
  useShareText,
} from "../../contacts/clipboard";
import { ShareOptionsSheet } from "../../contacts/ShareOptionsSheet";
import { AppScreen } from "../../navigation/AppScreen";
import { useNavigate, useRoute, useRouteItem } from "../../navigation/navigate";
import { routePath, upOf } from "../../navigation/routes";
import { canWriteNfc } from "../../nfc/nfc";
import { useWriteTokenToNfc } from "../../nfc/useNfcWrite";
import { useNetworkReady } from "../../shell/useNetworkReady";
import { AmountKeypad } from "../AmountKeypad";
import { DisplayAmount } from "../DisplayAmount";
import { PaymentNoteInput } from "../PaymentNoteInput";
import { useLoadedBalance } from "../useBalance";
import { useMintMoveOffer } from "../useMintMoveOffer";
import { useSingleFlight } from "../useSingleFlight";
import { useWalletCommands } from "../useWalletCommands";
import { tokenSendsInFlightAtom } from "./tokenSendsInFlight";
import { useCanRestoreTokens, useWalletTokens } from "./useWalletTokens";

const R_TOKENS = { kind: "cashuTokens" } as const;
const R_NEW = { kind: "cashuTokenNew" } as const;
const R_EMIT = { kind: "cashuTokenEmit" } as const;
const R_PROOFS = { kind: "cashuProofs" } as const;
const RAW = {
  autoCapitalize: "none",
  autoCorrect: false,
  spellCheck: false,
} as const;

const SEND_STATUS: Partial<Record<TokenTransfer["status"], I18nKey>> = {
  issued: "cashuTransferIssued",
  pending: "cashuPendingHint",
  externalized: "cashuOnNfc",
  returned: "cashuTransferReturned",
  done: "cashuTransferClaimed",
};
const RECV_STATUS: Partial<Record<TokenTransfer["status"], I18nKey>> = {
  pending: "cashuReceivePending",
  done: "cashuTransferReceived",
};
const MINT_STATE: Record<ProofStateSnapshot["state"], I18nKey> = {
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
  | { readonly kind: "section" | "empty"; readonly section: Sec }
  | { readonly kind: "proof"; readonly proof: StoredProof };

const transferKey = (tr: TokenTransfer) => tr.id;
const proofKey = (it: ProofItem) =>
  it.kind === "proof" ? it.proof.id : `${it.kind}-${it.section}`;
const routeIdOf = (it: { readonly id: CashuOperationId }) => it.id;
const cap = (
  s: string,
  p?: { readonly center?: boolean; readonly testID?: string },
) => (
  <UI.Text
    variant="caption"
    color="$colorMuted"
    textAlign={p?.center ? "center" : undefined}
    testID={p?.testID}
  >
    {s}
  </UI.Text>
);
type BtnP = Omit<ComponentProps<typeof UI.Button>, "children" | "onPress">;
const muted = (s: string) => <UI.Text color="$colorMuted">{s}</UI.Text>;
const btn = (label: string, onPress: () => void, p?: BtnP) => (
  <UI.Button onPress={onPress} {...p}>
    {label}
  </UI.Button>
);
const sbtn = (label: string, onPress: () => void, p?: BtnP) =>
  btn(label, onPress, { variant: "secondary", ...p });

const useAutoCheckIssued = (hasOut: boolean, run: () => void) => {
  const ran = useRef(false);
  useEffect(() => {
    if (!hasOut || ran.current) return;
    ran.current = true;
    run();
  }, [hasOut, run]);
};

class QrFits extends Component<
  { readonly children: ReactNode; readonly fallback: ReactNode },
  { readonly failed: boolean }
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
  readonly transfer: TokenTransfer;
  readonly chats: ReadonlyArray<LocalNostrMessage>;
  readonly contacts: ReadonlyArray<{
    readonly id: ContactId;
    readonly name?: string | null;
  }>;
}) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const tr = p.transfer;
  const loc: I18nKey =
    tr.status === "externalized"
      ? "cashuHandoffNfc"
      : tr.kind === "receive"
        ? "cashuHandoffReceived"
        : tr.status === "issued"
          ? "cashuHandoffIssued"
          : tr.status === "returned"
            ? "cashuHandoffReclaimed"
            : "cashuHandoffUnknown";
  return (
    <UI.Stack alignItems="flex-start" gap="$xs">
      {p.chats.length === 0 ? (
        <UI.Text>{t(loc)}</UI.Text>
      ) : (
        p.chats.map((m) => (
          <UI.Button
            key={m.id}
            variant="ghost"
            size="sm"
            icon="MessageCircle"
            onPress={() => push({ kind: "chat", id: m.contactId })}
          >
            {`${t(m.direction === "in" ? "cashuReceivedInChat" : m.status === "pending" ? "cashuQueuedInChat" : "cashuSentInChat")} · ${p.contacts.find((c) => c.id === m.contactId)?.name || t("cashuChatContact")}`}
          </UI.Button>
        ))
      )}
      {p.chats.length > 0 && tr.status === "externalized" && (
        <UI.Text>{t("cashuHandoffNfc")}</UI.Text>
      )}
    </UI.Stack>
  );
}

function TokenQr(p: {
  readonly tokenText: string;
  readonly copyText: (s: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const payload = p.tokenText.trim();
  if (!visible)
    return sbtn(t("cashuShowTokenQr"), () => setVisible(true), {
      testID: "token-qr-show",
      disabled: !payload,
    });
  return (
    <QrFits fallback={muted(t("cashuTokenStaticQrUnavailable"))}>
      <UI.QRCode
        value={payload}
        testID="token-qr"
        accessibilityLabel={t("copy")}
        tooltip={t("copy")}
        onPress={() => void p.copyText(payload)}
      />
    </QrFits>
  );
}

function TokenProofStatus(p: {
  readonly proofs: ReadonlyArray<StoredProof>;
  readonly inspect: InspectCashuProofStates | null;
  readonly busy: boolean;
}) {
  const { t, lang } = useTranslation();
  const { formatDisplayedAmountText: fmt } = useDisplayAmounts();
  const { reports, loading, refresh, checkedAt } = useTokenProofStates(
    p.proofs,
    p.inspect,
  );
  const byId = new Map(reports.map((r) => [r.proofId, r.state]));
  const sums = { unspent: 0, pending: 0, spent: 0, unknown: 0 };
  for (const pr of p.proofs)
    sums[pr.state === "spent" ? "spent" : (byId.get(pr.id) ?? "unknown")] +=
      pr.amount;
  const rows: ReadonlyArray<readonly [boolean, I18nKey, number]> = [
    [true, "cashuUnspentProofs", sums.unspent],
    [true, "cashuPendingAtMint", sums.pending],
    [sums.spent > 0, "cashuSpentProofs", sums.spent],
    [sums.unknown > 0, "cashuUnknownProofs", sums.unknown],
  ];
  return (
    <UI.Card aria-label={t("cashuProofStatus")} testID="token-proof-status">
      <UI.Section title={t("cashuProofStatus")}>
        {loading ? (
          <UI.LoadingState label={t("cashuCheckingProofs")} />
        ) : (
          <>
            {rows.map(([show, k, v]) =>
              show ? <UI.ListRow key={k} title={t(k)} value={fmt(v)} /> : null,
            )}
            {sums.pending > 0 && cap(t("cashuPendingQuoteExpiryHint"))}
            {sums.unknown > 0 && cap(t("cashuUnknownProofsHint"))}
            {checkedAt !== null &&
              cap(
                `${t("cashuProofLastChecked")}: ${formatTimeAgo(checkedAt, lang)}`,
              )}
          </>
        )}
      </UI.Section>
      {sbtn(t("cashuRefreshProofs"), refresh, {
        size: "sm",
        alignSelf: "flex-start",
        disabled: loading || p.busy || p.inspect === null,
      })}
    </UI.Card>
  );
}

export function CashuTokenScreen() {
  const { t } = useTranslation();
  const route = useRoute("cashuToken");
  const { loaded, transfers } = inv.useWalletInventory();
  const items = useMemo(
    () =>
      transfers.flatMap((transfer) => {
        const id = CashuOperationId.fromUnknown(transfer.id);
        return id.ok ? [{ id: id.value, transfer }] : [];
      }),
    [transfers],
  );
  const item = useRouteItem(
    "cashuToken",
    "id",
    loaded ? items : null,
    routeIdOf,
  );
  if (route === null || item._tag === "NotFound")
    return <Redirect href={routePath((route && upOf(route)) ?? R_TOKENS)} />;
  return (
    <AppScreen route={route}>
      {item._tag === "Loading" ? (
        <UI.LoadingState label={t("loading")} />
      ) : (
        <TokenDetail
          key={item.value.id}
          id={item.value.id}
          transfer={item.value.transfer}
        />
      )}
    </AppScreen>
  );
}

function TokenDetail({
  id,
  transfer,
}: {
  readonly id: CashuOperationId;
  readonly transfer: TokenTransfer;
}) {
  const { lang, t } = useTranslation();
  const { formatDisplayedAmountText: fmt } = useDisplayAmounts();
  const setStatus = useSetStatus();
  const { showPaidOverlay } = usePaidOverlayCommands();
  const copyText = useCopyText();
  const shareText = useShareText();
  const { replace } = useNavigate();
  const contacts = useContacts();
  const messages = useAtomValue(localMessagesAtom);
  const proofs = inv.useOperationProofs(OperationId.make(id));
  const inspect = useInspectCashuProofStates();
  const tokens = useWalletTokens();
  const nfc = useWriteTokenToNfc(tokens.markCashuTokenExternalized);
  const delAction = useArmedAction(() => setStatus(t("deleteArmedHint")));
  const busy = tokens.tokenWorkIsBusy;

  const { tokenText, amount } = transfer;
  const isSend = transfer.kind === "send";
  const chats = useMemo(
    () =>
      tokenChatMessages(messages)(tokenText).filter(
        (m) => m.direction === (isSend ? "out" : "in"),
      ),
    [isSend, messages, tokenText],
  );
  const mintDisplay = getMintDisplay(transfer.mint);
  const isIssued = isSend && transfer.status === "issued";
  const sending = useAtomValue(tokenSendsInFlightAtom).includes(id);
  const isOpenSend = isSend && canReturnTransfer(transfer);
  const isFailedRecv =
    transfer.kind === "receive" && transfer.status === "failed";
  const allSpent =
    proofs.length > 0 &&
    proofs.reduce((s, p) => s + p.amount, 0) === amount &&
    proofs.every((p) => p.state === "spent");
  const hasOut = proofs.some(
    (p) => p.state === "handedOut" || p.state === "externalized",
  );
  const reclaim =
    isSend &&
    transfer.status !== "returned" &&
    hasOut &&
    (chats.length > 0 || transfer.status === "done");
  const canReturn = !allSpent && (canReturnTransfer(transfer) || reclaim);
  const statusKey =
    isSend && transfer.status === "done" && hasOut
      ? "cashuAwaitingClaim"
      : ((isSend ? SEND_STATUS : RECV_STATUS)[transfer.status] ?? null);
  const shareUrl = buildCashuShareUrl(tokenText);
  const shareMsg =
    shareUrl === null
      ? ""
      : amount > 0
        ? t("cashuShareMessageWithAmount")
            .replace("{amount}", fmt(amount))
            .replace("{url}", shareUrl)
        : t("cashuShareMessage").replace("{url}", shareUrl);

  const checkClaimedRef = useLatest(
    tokens.checkSingleIssuedCashuTokenIsClaimed,
  );
  const focused = useIsFocused();
  const network = useNetworkReady();
  const polling = isIssued && focused && network.ready;
  useEffect(() => {
    if (!polling) return;
    let cancelled = false;
    let inFlight = false;
    const tick = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        if ((await checkClaimedRef.current(id)) && !cancelled) {
          showPaidOverlay(t("cashuTokenClaimed"));
          replace(R_TOKENS);
        }
      } finally {
        inFlight = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [checkClaimedRef, id, polling, replace, showPaidOverlay, t]);

  const [shareSheet, setShareSheet] = useState<string | null>(null);
  const share = useSingleFlight(async () => {
    if (canShareText()) await shareText(shareMsg);
    else setShareSheet(shareMsg);
    if (transfer.status === "pending") await tokens.markCashuTokenIssued(id);
  });
  const check = useSingleFlight(async () => {
    await tokens.checkAndRefreshCashuToken(id);
  });
  const takeBack = useSingleFlight(() =>
    reclaim
      ? tokens.reclaimCashuTransfer(id)
      : tokens.returnCashuTokenToWallet(id),
  );
  const isClosed = transfer.status === "done" || transfer.status === "returned";
  const err = isFailedRecv
    ? (formatStoredCashuError(transfer.error) ?? t("cashuReceiveFailed"))
    : formatStoredCashuError(transfer.error);
  const sectionRows: ReadonlyArray<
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
      isOpenSend || isFailedRecv,
      "RefreshCcw",
      "cashuCheckToken",
      "token-check",
      () => void check.run(),
      busy || check.busy,
    ],
    [
      canReturn,
      "Wallet",
      "cashuReturnToWallet",
      "token-return",
      () => void takeBack.run(),
      busy || takeBack.busy,
    ],
    [
      !isClosed && allSpent,
      "Trash2",
      "delete",
      "token-delete",
      () => delAction.confirm(() => void tokens.deleteCashuToken(id)),
      false,
      delAction.armed,
    ],
  ];
  const visibleRows = sectionRows.filter(([show]) => show);

  return (
    <UI.Stack gap="$lg">
      <DisplayAmount
        amount={amount}
        accessibilityLabel={t("cashuToken")}
        testID="token-amount"
        {...(mintDisplay
          ? { caption: `${t("transactionDetailMint")}: ${mintDisplay}` }
          : {})}
      />
      <UI.Stack gap="$sm">
        <TokenHandoff transfer={transfer} chats={chats} contacts={contacts} />
        {muted(
          `${t("cashuCreated")} ${formatTimeAgo(transfer.createdAt, lang)}`,
        )}
        {!isFailedRecv &&
          statusKey !== null &&
          cap(t(statusKey), { center: true, testID: "token-status" })}
        {err ? <UI.Notice tone="danger" title={err} /> : null}
      </UI.Stack>
      {isSend && proofs.length > 0 && (
        <TokenProofStatus proofs={proofs} inspect={inspect} busy={busy} />
      )}
      <TokenQr tokenText={tokenText} copyText={copyText} />
      <UI.Stack gap="$sm">
        {isIssued &&
          contacts.length > 0 &&
          btn(
            t("cashuSendToContact"),
            () => void tokens.startSendCashuTokenToContact(id),
            {
              testID: "token-send-to-contact",
              loading: sending,
              disabled: sending || !tokenText.trim(),
            },
          )}
        {isOpenSend && shareMsg
          ? btn(t("share"), () => void share.run(), {
              variant:
                isIssued && contacts.length > 0 ? "secondary" : "primary",
              icon: "Share2",
              testID: "token-share",
              loading: share.busy,
            })
          : sbtn(t("copy"), () => void copyText(tokenText), {
              icon: "Copy",
              testID: "token-copy",
              disabled: !tokenText.trim(),
            })}
        {isOpenSend &&
          canWriteNfc() &&
          sbtn(t("uploadToNfc"), () => void nfc.writeToken(id, tokenText), {
            icon: "Radio",
            testID: "token-nfc",
            disabled: !tokenText.trim(),
          })}
      </UI.Stack>
      {nfc.dialog}
      {visibleRows.length > 0 && (
        <UI.Section grouped>
          {visibleRows.map(
            ([, icon, key, testID, onPress, disabled, destructive]) => (
              <UI.ListRow
                key={testID}
                icon={icon}
                title={t(key)}
                chevron={false}
                testID={testID}
                onPress={onPress}
                disabled={disabled}
                destructive={destructive}
              />
            ),
          )}
        </UI.Section>
      )}
      {shareSheet !== null && (
        <ShareOptionsSheet
          text={shareSheet}
          onClose={() => setShareSheet(null)}
        />
      )}
    </UI.Stack>
  );
}

export function CashuTokenNewScreen() {
  const { t } = useTranslation();
  const commands = useWalletCommands();
  const busy = useAtomValue(walletOpRunningAtom);
  const [draft, setDraft] = useAtom(receiveTokenDraftAtom);
  const saveToken = (token: string) =>
    commands?.().saveCashuFromText(token, {
      navigateToTokens: true,
      onResolved: (res) => {
        if (res === "terminal")
          setDraft((cur) => (cur.includes(token.trim()) ? "" : cur));
      },
    });
  const save = useSingleFlight(async () => {
    const token = extractCashuTokenFromText(draft) ?? draft;
    if (token.trim()) await saveToken(token);
  });
  const onChange = (value: string) => {
    const token = busy ? null : extractCashuTokenFromText(value);
    if (!token) return setDraft(value);
    setDraft(token);
    if (!save.busy) void saveToken(token);
  };
  return (
    <AppScreen route={R_NEW}>
      <UI.Stack gap="$lg">
        <UI.TextField
          multiline
          testID="token-paste-input"
          label={t("cashuToken")}
          value={draft}
          onChangeText={onChange}
          placeholder={t("cashuPasteManualHint")}
          {...RAW}
        />
        {btn(t("cashuSave"), () => void save.run(), {
          testID: "token-paste-save",
          loading: save.busy,
          disabled: !draft.trim() || busy || commands === null,
        })}
      </UI.Stack>
    </AppScreen>
  );
}

export function CashuTokenEmitScreen() {
  const { t } = useTranslation();
  const balance = useLoadedBalance();
  return (
    <AppScreen route={R_EMIT}>
      {balance === null ? (
        <UI.LoadingState label={t("loading")} />
      ) : (
        <EmitForm balance={balance} />
      )}
    </AppScreen>
  );
}

function EmitForm({
  balance,
}: {
  readonly balance: NonNullable<ReturnType<typeof useLoadedBalance>>;
}) {
  const { t } = useTranslation();
  const displayAmounts = useDisplayAmounts();
  const { cashuEmitAmount, emitCashuToken, setCashuEmitAmount } =
    useWalletTokens();
  const offerMove = useMintMoveOffer();
  const [dismissed, setDismissed] = useState(false);
  const [note, setNote] = useState("");
  const input = useAmountInputKeypad({
    amount: cashuEmitAmount,
    onAmountChange: setCashuEmitAmount,
    displayAmounts,
    readClipboardText,
  });
  const emit = useSingleFlight(() =>
    emitCashuToken({ note: note.trim() || null }),
  );
  const { cashuBalance: avail, cashuIsBusy: busy } = balance;
  const amountSat = Number.parseInt(cashuEmitAmount.trim(), 10);
  const insufficient = amountSat > avail;
  const invalid =
    !Number.isFinite(amountSat) || amountSat <= 0 || insufficient || busy;
  const moveLabel =
    balance.cashuHasMultipleAcceptedMints &&
    insufficient &&
    amountSat <= balance.cashuBalanceAfterMelt &&
    !dismissed
      ? balance.cashuMeltToMainMintButtonLabel
      : null;

  return (
    <UI.Stack gap="$lg" flexGrow={1}>
      {moveLabel && (
        <UI.Notice
          tone="accent"
          icon="CircleAlert"
          title={t("cashuMultipleMintsWarningTitle")}
          description={t("cashuMultipleMintsWarningBody")}
          action={{ label: moveLabel, onPress: () => offerMove() }}
          dismiss={{ label: t("close"), onPress: () => setDismissed(true) }}
        />
      )}
      <UI.Button
        variant="ghost"
        size="sm"
        alignSelf="flex-start"
        disabled={avail <= 0 || busy}
        onPress={() => setCashuEmitAmount(String(avail))}
      >
        {`${t("availablePrefix")} ${displayAmounts.formatDisplayedAmountText(avail)}`}
      </UI.Button>
      <AmountKeypad
        amount={cashuEmitAmount}
        input={input}
        disabled={busy || emit.busy}
        below={
          <PaymentNoteInput
            disabled={busy || emit.busy}
            onChange={setNote}
            value={note}
          />
        }
      />
      {insufficient && !moveLabel && (
        <UI.Notice
          tone="accent"
          icon="CircleAlert"
          title={t("payInsufficient")}
        />
      )}
      {btn(t("cashuEmit"), () => void emit.run(), {
        testID: "token-emit-submit",
        loading: emit.busy,
        disabled: invalid || emit.busy,
        tooltip: insufficient ? t("payInsufficient") : undefined,
      })}
    </UI.Stack>
  );
}

export function CashuTokensScreen() {
  const { t } = useTranslation();
  const { formatDisplayedAmountText: fmt } = useDisplayAmounts();
  const { push } = useNavigate();
  const contacts = useContacts();
  const messages = useAtomValue(localMessagesAtom);
  const { loaded, proofs, transfers: allTransfers } = inv.useWalletInventory();
  const spentSends = inv.usePendingSendsSpentProofs();
  const busy = useAtomValue(walletOpRunningAtom);
  const commands = useWalletCommands();
  const tokens = useWalletTokens();
  const canRestore = useCanRestoreTokens();
  const { tokensRestoreIsBusy: restoring, tokensRestoreProgress: progress } =
    tokens;
  const cashuProofs = useMemo(
    () => [...proofs, ...spentSends],
    [proofs, spentSends],
  );

  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    const timer = setInterval(() => setNow(nowSeconds()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const transfers = useMemo(
    () => pendingTokenTransfers(allTransfers, cashuProofs),
    [allTransfers, cashuProofs],
  );
  const chatsForToken = useMemo(() => tokenChatMessages(messages), [messages]);
  const hasOut = cashuProofs.some(
    (p) => p.state === "handedOut" || p.state === "externalized",
  );
  const { byMint, avail, pend } = useMemo(() => {
    const map = new Map<
      StoredProof["mint"],
      { available: number; pending: number }
    >();
    let avail = 0;
    let pend = 0;
    for (const p of cashuProofs) {
      if (
        p.state !== "available" &&
        p.state !== "handedOut" &&
        p.state !== "externalized"
      )
        continue;
      const b = map.get(p.mint) ?? { available: 0, pending: 0 };
      if (p.state === "available") {
        b.available += p.amount;
        avail += p.amount;
      } else {
        b.pending += p.amount;
        pend += p.amount;
      }
      map.set(p.mint, b);
    }
    return {
      byMint: [...map].sort(([a], [b]) => a.localeCompare(b)),
      avail,
      pend,
    };
  }, [cashuProofs]);

  const { checkIssuedCashuTokensAndDeleteClaimed } = tokens;
  const autoCheck = useMemo(
    () => () => void checkIssuedCashuTokensAndDeleteClaimed(),
    [checkIssuedCashuTokensAndDeleteClaimed],
  );
  useAutoCheckIssued(hasOut, autoCheck);

  const age = (createdAt: number) => {
    const m = Math.max(0, Math.floor((now - createdAt) / 60));
    const h = Math.floor(m / 60);
    const d = Math.max(0, Math.floor((now - createdAt) / 86_400));
    return m < 1
      ? t("cashuJustCreated")
      : h < 1
        ? t("cashuPendingMinutes").replace("{minutes}", String(m))
        : d < 1
          ? t("cashuPendingHours").replace("{hours}", String(h))
          : d === 1
            ? t("cashuPendingOneDay")
            : t("cashuPendingDays").replace("{days}", String(d));
  };
  const restoreStatus =
    progress?.phase === "refreshing"
      ? t("cashuRestoreRefreshing")
      : progress?.phase === "scanning"
        ? t("cashuRestoreScanProgress")
            .replace("{completed}", String(progress.completedKeysets))
            .replace("{total}", String(progress.totalKeysets))
            .replace("{mints}", String(progress.totalMints))
        : t("cashuRestorePreparing");
  const scan =
    progress?.phase === "scanning" && progress.totalKeysets > 0
      ? progress
      : null;
  const strong = (s: string) => (
    <UI.Text variant="caption" bold>
      {s}
    </UI.Text>
  );

  const header = (
    <UI.Stack gap="$lg" paddingBottom="$md">
      {byMint.length <= 1 ? (
        <UI.Row gap="$lg" alignItems="flex-start">
          {(
            [
              ["cashuBalance", avail],
              ["cashuPendingBalance", pend],
            ] as const
          ).map(([k, amt]) => (
            <UI.Stack key={k} flex={1} gap="$xs" alignItems="center">
              <UI.Text variant="label" color="$colorMuted" textAlign="center">
                {t(k)}
              </UI.Text>
              <DisplayAmount amount={amt} testID="cashu-token-balance" />
            </UI.Stack>
          ))}
        </UI.Row>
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
              cells: [getMintDisplay(m), fmt(b.available), fmt(b.pending)],
            })),
            {
              key: "total",
              cells: [
                strong(t("cashuTotalBalance")),
                strong(fmt(avail)),
                strong(fmt(pend)),
              ],
            },
          ]}
        />
      )}
      <UI.Row gap="$sm">
        {sbtn(t("cashuInspectProofs"), () => push(R_PROOFS), {
          flex: 1,
          testID: "tokens-proofs",
        })}
        {btn(t("cashuEmit"), () => push(R_EMIT), {
          flex: 1,
          testID: "tokens-emit",
          disabled: busy,
        })}
      </UI.Row>
      <UI.Row justifyContent="space-between">
        <UI.Text flexShrink={1}>
          {t("cashuPendingTransfers")} · {transfers.length}
        </UI.Text>
        {sbtn(
          t("cashuCheckIssuedTokens"),
          () => void tokens.checkIssuedCashuTokensAndDeleteClaimed(),
          {
            size: "sm",
            testID: "tokens-check-issued",
            disabled: !hasOut || busy || tokens.cashuBulkCheckIsBusy,
          },
        )}
      </UI.Row>
    </UI.Stack>
  );

  const footer = (
    <UI.Stack gap="$lg" paddingTop="$lg">
      {sbtn(
        t("restoreTokens"),
        () => void commands?.().restoreMissingTokens(),
        {
          testID: "tokens-restore",
          loading: restoring,
          disabled:
            commands === null ||
            !canRestore ||
            busy ||
            tokens.cashuBulkCheckIsBusy,
        },
      )}
      {restoring &&
        (scan ? (
          <UI.Stack gap="$sm">
            <UI.Progress
              value={scan.completedKeysets}
              max={scan.totalKeysets}
              accessibilityLabel={t("restoring")}
            />
            <UI.Text color="$colorMuted" role="status">
              {restoreStatus}
            </UI.Text>
          </UI.Stack>
        ) : (
          <UI.LoadingState label={restoreStatus} />
        ))}
      {muted(t("cashuMissingRestoreHint"))}
    </UI.Stack>
  );

  const renderTransfer = (tr: TokenTransfer) => {
    const chats = chatsForToken(tr.tokenText).filter(
      (m) => m.direction === "out",
    );
    const partial = cashuProofs.some(
      (p) => p.operationId === tr.id && p.state === "spent",
    );
    const state = t(
      partial
        ? "cashuPartiallyClaimed"
        : tr.status === "pending"
          ? "cashuAwaitingDelivery"
          : "cashuAwaitingClaim",
    );
    return (
      <UI.Stack testID="cashu-transfer-row" gap="$xs" paddingBottom="$md">
        <UI.ListRow
          title={
            <UI.Text variant="label" bold>
              {fmt(tr.amount)}
            </UI.Text>
          }
          description={[getMintDisplay(tr.mint), age(tr.createdAt)]
            .filter(Boolean)
            .join(" · ")}
          trailing={<UI.Pill size="sm" label={state} tone="warning" />}
          accessibilityLabel={`${t("cashuToken")}: ${fmt(tr.amount)}`}
          onPress={() => {
            const id = CashuOperationId.fromUnknown(tr.id);
            if (id.ok) push({ kind: "cashuToken", id: id.value });
          }}
        />
        <TokenHandoff transfer={tr} chats={chats} contacts={contacts} />
      </UI.Stack>
    );
  };

  return (
    <AppScreen route={R_TOKENS} fill>
      <UI.Stack flex={1}>
        {loaded ? (
          <UI.VirtualList
            testID="cashu-transfers"
            data={transfers}
            keyOf={transferKey}
            renderItem={renderTransfer}
            header={header}
            empty={<UI.EmptyState title={t("cashuTransfersEmpty")} />}
            footer={footer}
            bottomInset={UI.floatingActionButtonClearance}
          />
        ) : (
          <UI.LoadingState label={t("loading")} />
        )}
        <UI.FloatingActionButton
          icon="Plus"
          label={t("cashuAddToken")}
          testID="tokens-add"
          onPress={() => push(R_NEW)}
        />
      </UI.Stack>
    </AppScreen>
  );
}

export function CashuProofsScreen() {
  const { t } = useTranslation();
  const { formatDisplayedAmountText: fmt } = useDisplayAmounts();
  const { loaded, proofs } = inv.useWalletInventory();
  const balance = useLoadedBalance();
  const busy = balance?.cashuIsBusy ?? true;
  const inspect = useInspectCashuProofStates();
  const tokens = useWalletTokens();
  const commands = useWalletCommands();
  const offerMove = useMintMoveOffer();
  const canRestore = useCanRestoreTokens();
  const restoring = tokens.tokensRestoreIsBusy;
  const {
    reports,
    loading: checking,
    refresh,
  } = useTokenProofStates(proofs, inspect);
  const mintState = useMemo(
    () => new Map(reports.map((r) => [r.proofId, r.state])),
    [reports],
  );

  const { bySec, items } = useMemo(() => {
    const byState = (s: ProofState) =>
      proofs.filter((p) => p.state === s).sort((a, b) => b.amount - a.amount);
    const bySec = {
      available: byState("available"),
      held: byState("held"),
      handedOut: [...byState("handedOut"), ...byState("externalized")],
    } satisfies Record<Sec, ReadonlyArray<StoredProof>>;
    const items: ProofItem[] = [];
    for (const section of ["available", "held", "handedOut"] as const) {
      const ps = bySec[section];
      if (section !== "available" && ps.length === 0) continue;
      items.push({ kind: "section", section });
      if (ps.length === 0) items.push({ kind: "empty", section });
      for (const proof of ps) items.push({ kind: "proof", proof });
    }
    return { bySec, items };
  }, [proofs]);

  const hasOut = bySec.handedOut.length > 0;
  const { checkIssuedCashuTokensAndDeleteClaimed } = tokens;
  const autoCheck = useMemo(
    () => () => void checkIssuedCashuTokensAndDeleteClaimed().then(refresh),
    [checkIssuedCashuTokensAndDeleteClaimed, refresh],
  );
  useAutoCheckIssued(hasOut, autoCheck);

  const bulkBusy = busy || tokens.cashuBulkCheckIsBusy;
  const renderItem = (it: ProofItem) => {
    if (it.kind === "empty")
      return <UI.EmptyState title={t("cashuNoProofs")} />;
    if (it.kind === "proof") {
      const st = checking ? null : (mintState.get(it.proof.id) ?? "unknown");
      return (
        <UI.ListRow
          testID="proof-row"
          title={fmt(it.proof.amount)}
          description={getMintDisplay(it.proof.mint)}
          value={st === null ? "…" : t(MINT_STATE[st])}
        />
      );
    }
    const sec = it.section;
    const total = bySec[sec].reduce((s, p) => s + p.amount, 0);
    return (
      <UI.Stack gap="$md" paddingTop={sec === "available" ? "$none" : "$xxl"}>
        <UI.Row justifyContent="space-between" flexWrap="wrap">
          <UI.Text testID="proof-section-title">
            {t(SEC_KEY[sec])} · {fmt(total)}
          </UI.Text>
          {sec === "available" && (
            <UI.Row gap="$sm">
              {sbtn(t("cashuRefreshProofs"), refresh, {
                size: "sm",
                disabled: checking || busy || inspect === null,
              })}
              {sbtn(
                t("cashuCheckAllTokens"),
                () =>
                  void tokens
                    .checkAllCashuTokensAndDeleteInvalid()
                    .then(refresh),
                {
                  size: "sm",
                  testID: "proofs-check-all",
                  disabled: bulkBusy || checking || proofs.length === 0,
                },
              )}
            </UI.Row>
          )}
        </UI.Row>
        {sec === "held" &&
          muted(
            t(
              bySec.held.some((p) => p.operationId === null)
                ? "cashuHeldUnknownHint"
                : "cashuHeldProofsHint",
            ),
          )}
      </UI.Stack>
    );
  };

  return (
    <AppScreen route={R_PROOFS} fill>
      {loaded ? (
        <UI.VirtualList
          testID="cashu-proofs"
          data={items}
          keyOf={proofKey}
          renderItem={renderItem}
          header={
            checking ? (
              <UI.LoadingState label={t("cashuCheckingProofs")} />
            ) : (
              <UI.Stack paddingBottom="$lg">
                {muted(t("cashuInventoryHint"))}
              </UI.Stack>
            )
          }
          footer={
            <UI.Stack gap="$md" paddingTop="$xxl">
              {balance?.cashuMeltToMainMintButtonLabel &&
                sbtn(balance.cashuMeltToMainMintButtonLabel, offerMove, {
                  testID: "proofs-move-to-default",
                  disabled: bulkBusy,
                })}
              {sbtn(
                t("restoreTokens"),
                () => void commands?.().restoreMissingTokens(),
                {
                  testID: "proofs-restore",
                  loading: restoring,
                  disabled: commands === null || !canRestore || busy,
                },
              )}
              {hasOut && (
                <>
                  {muted(t("cashuReclaimHint"))}
                  {sbtn(
                    t("cashuReclaimHandedOut"),
                    () =>
                      void commands?.().reclaimHandedOutTokens().then(refresh),
                    {
                      testID: "proofs-reclaim",
                      disabled: commands === null || bulkBusy || restoring,
                    },
                  )}
                </>
              )}
              {muted(t("cashuRestoreAndReclaimHint"))}
              {sbtn(
                t("cashuRestoreAndReclaimAll"),
                () =>
                  void commands?.().restoreAndReclaimAllTokens().then(refresh),
                {
                  testID: "proofs-restore-all",
                  disabled:
                    commands === null || !canRestore || bulkBusy || restoring,
                },
              )}
            </UI.Stack>
          }
        />
      ) : (
        <UI.LoadingState label={t("loading")} />
      )}
    </AppScreen>
  );
}
