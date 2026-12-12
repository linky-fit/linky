import type { OnchainTransferId } from "@linky-fit/domain";
import type { MintUrl, OperationId, TokenTransfer } from "@linky-fit/linkshu";
import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import * as OT from "@linky-fit/onchain-transfer";
import * as U from "@linky-fit/ui";
import { Result } from "effect";
import { useEffect, useRef, useState } from "react";
import type {
  ComponentProps as CP,
  ComponentRef,
  ReactNode as RN,
} from "react";
import * as C from "./copy/en";
import * as T from "./domain";
import * as Br from "./platform/browser";
import * as App from "./services";
import { nowSeconds } from "./utils/time";
const { copy, messageText, statusKey, transferTitle } = C;
type Icon = U.IconName;
type Tone = U.Tone;
type Fn = () => void;
type ActFn = () => Promise<App.TransferActionFailure | null>;
type BProps = Partial<CP<typeof U.Button>>;
type IProps = Partial<CP<typeof U.IconButton>>;
type NProps = Partial<CP<typeof U.Notice>>;
type RProps = Partial<CP<typeof U.ListRow>>;
type TFProps = Partial<CP<typeof U.TextField>>;
type Note = readonly [Tone, Icon, string];
const noAuto = {
  autoCapitalize: "none",
  autoCorrect: false,
  spellCheck: false,
} as const;
const box = {
  width: "100%",
  maxWidth: "$sheetWidth",
  alignSelf: "center",
} as const;
const svGrow = { flexGrow: 1 } as const;
const moF = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const fmtMonth = (m: string) => {
  const [y = 0, mo = 1] = m.split("-").map(Number);
  return moF.format(Date.UTC(y, mo - 1, 15));
};
const modes: Record<string, TFProps> = {
  name: { maxLength: 100 },
  code: noAuto,
  pct: { inputMode: "decimal", trailing: "%" },
  sat: { inputMode: "numeric", trailing: "sat" },
  ver: { inputMode: "decimal", ...noAuto },
  multi: { multiline: true },
  pw: {
    name: "password",
    type: "password",
    autoComplete: "current-password",
    autoFocus: true,
    ...noAuto,
  },
  chat: { hideLabel: true, placeholder: "Message", enterKeyHint: "send" },
};
const muted = (c: RN) => (
  <U.Text variant="caption" color="$colorMuted">
    {c}
  </U.Text>
);
const sub = (c: RN) => <U.Text color="$colorMuted">{c}</U.Text>;
const btn = (l: string, onPress: Fn, icon?: Icon, o?: BProps) => (
  <U.Button onPress={onPress} icon={icon} {...o}>
    {l}
  </U.Button>
);
const sec = (l: string, onPress: Fn, icon?: Icon, o?: BProps) =>
  btn(l, onPress, icon, { variant: "secondary", ...o });
const sm = (l: string, onPress: Fn, icon?: Icon, o?: BProps) =>
  sec(l, onPress, icon, { size: "sm", ...o });
const ico = (icon: Icon, l: string, onPress: Fn, o?: IProps) => (
  <U.IconButton icon={icon} accessibilityLabel={l} onPress={onPress} {...o} />
);
const smIco = (icon: Icon, l: string, onPress: Fn, o?: IProps) =>
  ico(icon, l, onPress, { size: "sm", ...o });
const msg = (
  tone: Tone,
  title: string,
  description?: RN,
  icon?: Icon,
  o?: NProps,
  key?: string,
) => <U.Notice key={key} {...{ tone, title, description, icon, ...o }} />;
const row = (
  title: RN,
  description?: RN,
  value?: string | number,
  o?: RProps,
  key?: string,
) => <U.ListRow key={key} {...{ title, description, value, ...o }} />;
const tf = (
  label: string,
  value: string,
  onChangeText: (s: string) => void,
  mode?: string,
  o?: TFProps,
  key?: string,
) => (
  <U.TextField
    key={key}
    {...{ label, value, onChangeText, ...(mode ? modes[mode] : {}), ...o }}
  />
);
const backBar = (to: Br.Section, o: Partial<CP<typeof U.TopBar>>) => {
  const go = () => Br.navigateTo(Br.sectionRoute(to));
  return <U.TopBar leading={ico("ArrowLeft", copy.back, go)} {...o} />;
};
export const Page = (p: {
  title?: string;
  centered?: boolean;
  id?: string;
  children: RN;
}) => (
  <U.ScrollView
    flex={1}
    contentContainerStyle={svGrow}
    keyboardShouldPersistTaps="handled"
  >
    <U.Screen
      testID={p.id}
      {...box}
      justifyContent={p.centered ? "center" : "flex-start"}
      gap="$xl"
    >
      {Boolean(p.title) && (
        <U.Text variant="heading" role="heading">
          {p.title}
        </U.Text>
      )}
      {p.children}
    </U.Screen>
  </U.ScrollView>
);
const PeerSummary = ({ pk }: { pk: Pubkey }) => {
  const { name, picture } = App.usePeerProfile(pk);
  return (
    <U.Row gap="$sm" alignItems="center" flex={1} minWidth={0}>
      <U.Avatar name={name} uri={picture} size="sm" />
      <U.Stack minWidth={0} flexShrink={1}>
        <U.Text bold numberOfLines={1}>
          {name}
        </U.Text>
        <U.Text variant="caption" color="$colorMuted" mono numberOfLines={1}>
          {T.shortNpub(pk)}
        </U.Text>
      </U.Stack>
    </U.Row>
  );
};
const field = (l: string, v: string, h?: string) => (
  <U.Stack key={l} gap="$xxs">
    {muted(l)}
    <U.Row gap="$sm">
      <U.Text variant="label" mono flex={1} minWidth={0} userSelect="text">
        {v}
      </U.Text>
      {smIco("Copy", `Copy ${l}`, () => void Br.copyText(v))}
    </U.Row>
    {Boolean(h) && <U.TextLink href={h ?? ""}>View in the explorer</U.TextLink>}
  </U.Stack>
);
const tones: Record<C.StatusKey, Tone> = {
  requested: "warning",
  accepted: "info",
  fundsSeen: "info",
  fundsReceived: "warning",
  completed: "accent",
  denied: "neutral",
  cancelled: "neutral",
  refunded: "neutral",
  closedCompleted: "accent",
  closedCancelled: "neutral",
};
const statusPill = (t: T.OperatorTransfer) => {
  const k = statusKey(t);
  return (
    <U.Row gap="$xs">
      {t.isTest && <U.Pill size="sm" label="Test" tone="neutral" />}
      <U.Pill size="sm" label={copy.status[k]} tone={tones[k]} />
    </U.Row>
  );
};
const openTx = (id: OnchainTransferId) => () =>
  Br.navigateTo({ section: "transfers", transferId: id });
const TransferRow = ({ t }: { t: T.OperatorTransfer }) => {
  const k = statusKey(t);
  const { name } = App.usePeerProfile(t.user);
  const leading = (
    <U.StatusDot tone={tones[k]} accessibilityLabel={copy.status[k]} />
  );
  const meta = T.formatDateTime(t.createdAtSec);
  const o: RProps = {
    testID: `transfer-row-${t.id}`,
    leading,
    meta,
    onPress: openTx(t.id),
  };
  return row(transferTitle(t), `${copy.status[k]} · ${name}`, undefined, o);
};
const transferCard = (t: T.OperatorTransfer) => {
  const amt = T.isAmountUnknown(t)
    ? "Set by the deposit"
    : T.formatSats(T.transferTerms(t).amount);
  return (
    <U.Card key={t.id} gap="$sm" testID={`transfer-card-${t.id}`}>
      <U.Row justifyContent="space-between">
        <U.Text bold>{transferTitle(t)}</U.Text>
        {statusPill(t)}
      </U.Row>
      {muted(`User gets: ${amt} · ${T.formatDateTime(t.createdAtSec)}`)}
      {sm("Open transfer", openTx(t.id), undefined, {
        alignSelf: "flex-start",
      })}
    </U.Card>
  );
};
const navSpec: readonly [Br.Section, string, Icon][] = [
  ["transfers", "Transfers", "Repeat"],
  ["chats", "Chats", "MessageCircle"],
  ["wallet", "Wallet", "Wallet"],
  ["stats", "Stats", "Gauge"],
  ["settings", "Settings", "Settings"],
];
const navItems = navSpec.map(
  ([value, label, icon]): U.NavItem<Br.Section> => ({
    value,
    label,
    icon,
    testID: `nav-${value}`,
  }),
);
const railMain = navItems.filter((i) => i.value !== "settings");
const railFoot = navItems.filter((i) => i.value === "settings");
export function AppShell() {
  const s = App.useSession();
  const device = App.useDevice();
  if (s._tag === "SignedOut") return <RestoreScreen />;
  if (s._tag === "Opening") return <U.LoadingState label={copy.loading} />;
  if (s._tag === "Failed") {
    const [title, desc] = copy.openFailed[s.reason];
    return (
      <Page centered id="open-failed-screen">
        {msg("warning", title, desc)}
        {btn(copy.reload, device.reload)}
      </Page>
    );
  }
  return <SignedIn />;
}
function RestoreScreen() {
  const device = App.useDevice();
  const [seed, setSeed] = useState("");
  const [error, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const restore = async (text: string) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    if (Result.isFailure(await device.restoreAccount(text))) {
      setErr("This is not a valid recovery seed.");
      setBusy(false);
    }
  };
  const change = (text: string) => {
    const pasted = text.length - seed.length > 1;
    setSeed(text);
    setErr(null);
    if (pasted && App.looksLikeRecoverySeed(text)) void restore(text);
  };
  const paste = () =>
    void Br.pasteText().then((t) =>
      t === null
        ? setErr("The browser did not allow reading the clipboard.")
        : change(t),
    );
  const tr = smIco("ClipboardPaste", "Paste", paste, {
    testID: "restore-paste",
  });
  const intro =
    "Sign in with the recovery seed of the operator's Linky account. Use an account dedicated to transfers.";
  const ok = App.looksLikeRecoverySeed(seed);
  const tfO: TFProps = {
    testID: "restore-seed",
    error: error ?? undefined,
    trailing: tr,
  };
  return (
    <Page id="restore-screen" centered>
      <U.Stack gap="$sm">
        <U.Text variant="heading" role="heading">
          On-chain operator
        </U.Text>
        {sub(intro)}
      </U.Stack>
      <U.Form onSubmit={() => void restore(seed)} gap="$xl">
        {tf("Recovery seed", seed, change, "pw", tfO)}
        <U.SubmitButton
          testID="restore-submit"
          icon="RefreshCcw"
          loading={busy}
          disabled={!ok}
        >
          Sign in
        </U.SubmitButton>
      </U.Form>
    </Page>
  );
}
function SignedIn() {
  const r = Br.useRoute();
  const hydrated = App.useAccountHydrated();
  const { wide } = U.useMedia();
  const go = (s: Br.Section) => Br.navigateTo(Br.sectionRoute(s));
  const screen =
    r.section === "transfers" ? (
      r.transferId ? (
        <TransferDetailScreen key={r.transferId} transferId={r.transferId} />
      ) : (
        <TransfersScreen />
      )
    ) : r.section === "chats" ? (
      r.peer ? (
        <ChatScreen peer={r.peer} />
      ) : (
        <ChatsScreen />
      )
    ) : r.section === "wallet" ? (
      <WalletScreen />
    ) : r.section === "stats" ? (
      <StatsScreen />
    ) : (
      <SettingsScreen />
    );
  const body = (
    <U.Stack flex={1} gap="$none" minWidth={0} minHeight={0}>
      {!hydrated && <U.StatusLine busy label="Syncing the account…" />}
      {screen}
    </U.Stack>
  );
  const nav = {
    accessibilityLabel: "Sections",
    value: r.section,
    onValueChange: go,
  };
  return wide ? (
    <U.Row flex={1} gap="$none" alignItems="stretch">
      <U.NavigationRail {...nav} items={railMain} footerItems={railFoot} />
      {body}
    </U.Row>
  ) : (
    <U.Stack flex={1} gap="$none" minHeight={0}>
      {body}
      <U.Stack data-safe-area="bottom" backgroundColor="$surface">
        <U.TabBar {...nav} items={navItems} />
      </U.Stack>
    </U.Stack>
  );
}
function TransfersScreen() {
  const ts = App.useTransfers();
  const [shown, setShown] = useState({ cancelled: false, test: false });
  if (!ts) return <U.LoadingState label={copy.loading} />;
  const { open, closed, cancelled, tests } = T.sortTransfers(ts);
  const rows = (list: readonly T.OperatorTransfer[]) =>
    list.map((t) => <TransferRow key={t.id} t={t} />);
  const emptyD =
    "Requests from Linky users appear here once the on-chain config is published.";
  const main = [
    ["Open", open],
    ["History", closed],
  ] as const;
  const hid = [
    ["cancelled", "Cancelled", cancelled],
    ["test", "Test", tests],
  ] as const;
  return (
    <Page title="Transfers" id="transfers-screen">
      {!ts.length && (
        <U.EmptyState
          icon="Repeat"
          title="No transfers yet"
          description={emptyD}
        />
      )}
      {main.map(
        ([title, list]) =>
          list.length > 0 && (
            <U.Section key={title} title={title}>
              {rows(list)}
            </U.Section>
          ),
      )}
      {hid.map(([k, cap, list]) => {
        if (!list.length) return null;
        const on = shown[k];
        const l = on
          ? `Hide ${k} transfers`
          : `Show ${k} transfers (${list.length})`;
        const flip = () => setShown((s) => ({ ...s, [k]: !s[k] }));
        return (
          <U.Stack key={k} gap="$xl">
            {sm(l, flip, on ? "EyeOff" : "Eye", { alignSelf: "flex-start" })}
            {on && (
              <U.Section title={`${cap} transfers`}>{rows(list)}</U.Section>
            )}
          </U.Stack>
        );
      })}
    </Page>
  );
}
function TransferDetailScreen({
  transferId,
}: {
  transferId: OnchainTransferId;
}) {
  const { config, transfers } = App.useAppServices();
  const profile = App.useProfile() ?? null;
  const ts = App.useTransfers() ?? [];
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [txid, setTxid] = useState("");
  const run = async (name: string, fn: ActFn) => {
    if (busy !== null) return;
    setBusy(name);
    setError(null);
    try {
      const f = await fn();
      if (f) setError(copy.failure(f));
    } catch (e) {
      console.warn("[onchain-operator] transfer action failed", e);
      setError("That did not work; try again.");
    } finally {
      setBusy(null);
    }
  };
  const t = ts.find((x) => x.id === transferId);
  if (!t)
    return (
      <U.Stack flex={1} gap="$none" minHeight={0}>
        {backBar("transfers", { title: "Transfer" })}
        <Page id="transfer-detail">
          <U.EmptyState
            icon="Repeat"
            title="This transfer is not on this device (yet)."
          />
        </Page>
      </U.Stack>
    );
  const shared = Boolean(
    t.depositAddress && T.sharedDepositAddresses(ts).has(t.depositAddress),
  );
  const go = (k: string, fn: ActFn) => () => void run(k, fn);
  const ab = (k: string, l: string, fn: ActFn, i: Icon, o?: BProps) =>
    btn(l, go(k, fn), i, { loading: busy === k, ...o });
  const smA = (k: string, l: string, fn: ActFn, i: Icon) =>
    ab(k, l, fn, i, { size: "sm", variant: "secondary" });
  const nAct = (k: string, label: string, fn: ActFn) => ({
    action: { label, onPress: go(k, fn) },
  });
  const { amount, fee, sendAmount } = T.transferTerms(t);
  const [u, st, out] = [t.update, T.transferStatus(t), T.transferOutcome(t)];
  const [pend, isSend] = [T.isAmountUnknown(t), t.direction === "send"];
  const txUrl = (id: string) => OT.explorerTxUrl(config.explorerUrl, id);
  const concern = T.transferConcern(t, profile, config.network, config.mintUrl);
  const mis = T.receivedMismatch(t);
  const early = isSend && st === "accepted" ? transfers.earlyEcash(t.id) : null;
  const recS = T.formatSats(u?.receivedAmount ?? 0);
  const sendS = T.formatSats(sendAmount);
  const pct = t.feeBasisPoints / 100;
  const gets =
    pend && profile
      ? `Any amount from ${T.formatSats(profile.minReceiveAmount)} to ${T.formatSats(profile.maxReceiveAmount)}, set by the deposit`
      : T.formatSats(amount);
  const top: [string, string][] = [
    ["User sends", pend ? "Set by the deposit" : sendS],
    ["Service fee", pend ? `${pct} %` : `${T.formatSats(fee)} (${pct} %)`],
    ["User gets", gets],
    ["Requested", T.formatDateTime(t.createdAtSec)],
  ];
  const extra: [string, string, (string | undefined)?][] = [
    ["User npub", encodeNpub(t.user)],
  ];
  const f = (l: string, v: string, h?: string) => extra.push([l, v, h]);
  if (t.payoutAddress) f("Payout address", t.payoutAddress);
  if (t.depositAddress)
    f(
      `Deposit address · Receive index ${t.addressIndex ?? 0}`,
      t.depositAddress,
      OT.explorerAddressUrl(config.explorerUrl, t.depositAddress),
    );
  if (t.refund)
    f(
      "Refund",
      t.refund.to === "sender"
        ? "To the address the deposit came from"
        : `To ${t.refund.address}`,
    );
  if (u?.receivedAmount !== undefined)
    f("Received", T.formatSats(u.receivedAmount));
  if (u?.confirmations !== undefined)
    f(
      `${u.confirmations} of ${OT.REQUIRED_CONFIRMATIONS} confirmations`,
      u.txid ?? "",
      u.txid ? txUrl(u.txid) : undefined,
    );
  if (isSend && u?.txid) f("Payout transaction", u.txid, txUrl(u.txid));
  if (u?.refundTxid) f("Refund transaction", u.refundTxid, txUrl(u.refundTxid));
  if (u?.reason) f("Reason", u.reason);
  const warns: RN[] = [];
  const w = (t0: Tone, s: string, d?: string, i: Icon = "TriangleAlert") =>
    warns.push(msg(t0, s, d, i, undefined, s));
  if (concern) {
    const tail =
      st === "fundsReceived" || st === "refunded"
        ? "Refund the Cashu."
        : "Refund the Cashu once it arrives.";
    w("warning", `This request would have been denied: ${concern} ${tail}`);
  }
  if (early !== null)
    w(
      "info",
      `${T.formatSats(early)} arrived for this transfer, less than ${sendS}. Settle it in the chat.`,
      undefined,
      "Coins",
    );
  if (shared)
    w(
      "danger",
      "Another transfer was given the same deposit address, so its deposit is not watched. Cancel one of them and settle any deposit in the chat.",
    );
  if (t.userCancelledAtSec !== null) {
    const d =
      st === "fundsSeen" || st === "fundsReceived"
        ? "Funds already moved, so the transfer stays open; settle it in the chat."
        : undefined;
    w(
      "warning",
      `The user asked to cancel at ${T.formatDateTime(t.userCancelledAtSec)}.`,
      d,
    );
  }
  if (!isSend && mis === "short")
    w(
      "danger",
      `Only ${recS} arrived instead of ${sendS}. Refund it or settle it in the chat.`,
    );
  if (!isSend && mis === "extra")
    w(
      "warning",
      `${recS} arrived instead of ${sendS}. The user gets only the transfer amount; settle the rest in the chat.`,
    );
  const hand = t.closedByHand === null;
  const inFl = st === "fundsReceived" && t.ecashSendId !== null;
  const uri = t.payoutAddress
    ? OT.bitcoinPaymentUri(t.payoutAddress, amount)
    : undefined;
  const txCard = (
    title: string,
    hint: string,
    lbl: string,
    fn: ActFn,
    qr?: string,
  ) => (
    <U.Card gap="$md">
      <U.Text variant="title">{title}</U.Text>
      {sub(hint)}
      {Boolean(qr) && (
        <U.Stack alignItems="center">
          <U.QRCode value={qr ?? ""} accessibilityLabel="Payout payment URI" />
        </U.Stack>
      )}
      {tf("Transaction id", txid, setTxid, "code")}
      {ab(lbl, lbl, fn, "Check", { disabled: !txid.trim() })}
    </U.Card>
  );
  const decide = (secL: string, secFn: ActFn, accept?: boolean) => (
    <U.Stack gap="$md">
      {accept && ab("acc", "Accept", () => transfers.accept(t.id), "Check")}
      {tf("Reason for the user (optional)", reason, setReason, undefined, {
        maxLength: 500,
      })}
      {ab(secL, secL, secFn, "Ban", { variant: "secondary" })}
    </U.Stack>
  );
  const payHint = `Send ${T.formatSats(amount)} to the payout address from your wallet, then paste the transaction id. You pay the miner fee.`;
  const depHint =
    "Pay the deposit back from your wallet, then paste the transaction id.";
  const flS = copy.failure({ reason: "inFlight" });
  const flD =
    "It leaves from the device that sent it once that device reaches a relay. If that device is gone, take the Cashu back and send it again.";
  const refL = `Refund ${T.formatSats(T.ecashRefundAmount(t))} Cashu`;
  const sndL = `Send ${T.formatSats(amount)} Cashu`;
  const tbA = nAct("tb", "Take back", () => transfers.takeBackEcash(t.id));
  const roA = nAct("ro", "Reopen", () => transfers.closeByHand(t.id, null));
  const payFn = () => transfers.confirmPayout(t.id, txid);
  const refFn = () => transfers.refundEcash(t.id);
  const sndFn = () => transfers.sendEcash(t.id);
  const chkFn = async () => (await transfers.checkDeposits(), null);
  const refTx = () => transfers.confirmRefund(t.id, txid);
  const c1 = () => transfers.closeByHand(t.id, "completed");
  const c2 = () => transfers.closeByHand(t.id, "cancelled");
  const tst = () => transfers.markTest(t.id, !t.isTest);
  const secO: BProps = { variant: "secondary" };
  const acts = hand && (
    <U.Stack gap="$lg">
      {inFl && msg("info", flS, flD, "Send", tbA)}
      {st === null && decide("Deny", () => transfers.deny(t.id, reason), true)}
      {isSend &&
        st === "accepted" &&
        sub(
          "Waiting for the user's Cashu, which Linky sends right after requesting.",
        )}
      {isSend && st === "fundsReceived" && Boolean(uri) && !inFl && (
        <>
          {txCard("Pay the user", payHint, "Confirm payout", payFn, uri)}
          <U.Stack gap="$xs">
            {ab("ref", refL, refFn, "ArrowDownRight", secO)}
            {muted(
              "Sends the received Cashu back to the user in the chat; the transfer ends refunded.",
            )}
          </U.Stack>
        </>
      )}
      {!isSend && (st === "accepted" || st === "fundsSeen") && (
        <U.Row justifyContent="space-between">
          <U.Text color="$colorMuted" flex={1}>
            Watching the deposit address; it is checked every 20 seconds.
          </U.Text>
          {smA("chk", "Check now", chkFn, "RefreshCcw")}
        </U.Row>
      )}
      {!isSend && st === "fundsReceived" && !inFl && (
        <U.Stack gap="$xs">
          {ab("snd", sndL, sndFn, "Send", { disabled: mis === "short" })}
          {muted(
            "Pays the user's payment request at the mint; the transfer completes once the message reaches a relay.",
          )}
        </U.Stack>
      )}
      {!isSend &&
        (st === "fundsSeen" || st === "fundsReceived") &&
        !inFl &&
        txCard("Refund the deposit", depHint, "Confirm refund", refTx)}
      {(st === "accepted" || st === "fundsSeen") &&
        decide("Cancel transfer", () => transfers.cancel(t.id, reason))}
    </U.Stack>
  );
  const closedMsg = `You marked this transfer ${t.closedByHand ?? ""} by hand. It gets no more updates and Linky keeps showing what it was last told.`;
  const bkHint =
    "For a transfer you settled in the chat or by other means, or one that will never finish. Only this console changes: the user is not told, so tell them in the chat.";
  const openChat = () => Br.navigateTo({ section: "chats", peer: t.user });
  const tIco: Icon = t.isTest ? "EyeOff" : "FlaskConical";
  const tLbl = t.isTest ? "Not a test" : "Mark as test";
  const testNote =
    "A test transfer: hidden under Transfers and left out of the stats.";
  return (
    <U.Stack flex={1} gap="$none" minHeight={0}>
      {backBar("transfers", { title: "Transfer" })}
      <Page id="transfer-detail">
        <U.Stack gap="$lg">
          <U.Row justifyContent="space-between">
            <U.Text variant="title">{transferTitle(t)}</U.Text>
            {statusPill(t)}
          </U.Row>
          <U.Card gap="$md">
            {top.map(([l, v]) => field(l, v))}
            <U.Stack gap="$xxs">
              {muted("User")}
              <U.Row justifyContent="space-between" gap="$sm">
                <PeerSummary pk={t.user} />
                {sm("Open chat", openChat, "MessageCircle")}
              </U.Row>
            </U.Stack>
            {extra.map(([l, v, h]) => field(l, v, h))}
          </U.Card>
          {warns}
          {acts}
          {error !== null && msg("danger", error, undefined, "CircleAlert")}
          <U.Card gap="$md" testID="transfer-bookkeeping">
            <U.Text variant="title">Bookkeeping</U.Text>
            {hand
              ? sub(bkHint)
              : msg("info", closedMsg, undefined, "Info", roA)}
            {t.isTest && sub(testNote)}
            <U.Row gap="$sm" flexWrap="wrap">
              {hand &&
                out !== "completed" &&
                smA("c1", "Mark completed", c1, "Check")}
              {hand &&
                out !== "cancelled" &&
                smA("c2", "Mark cancelled", c2, "Ban")}
              {smA("tst", tLbl, tst, tIco)}
            </U.Row>
          </U.Card>
        </U.Stack>
      </Page>
    </U.Stack>
  );
}
const waitsSpec: readonly [T.TransferWait, string][] = [
  ["review", "Review request"],
  ["operatorCashu", "Send Cashu"],
  ["operatorOnchain", "Send on-chain"],
  ["userCashu", "Awaiting Cashu"],
  ["userOnchain", "Awaiting on-chain"],
];
function ChatsScreen() {
  const chats = App.useChats();
  const ts = App.useTransfers();
  if (!chats || !ts) return <U.LoadingState label={copy.loading} />;
  const of = (c: App.Chat) => ts.filter((t) => t.user === c.peer);
  const sorted = [...chats].sort(
    (a, b) => T.lastActivitySec(b, of(b)) - T.lastActivitySec(a, of(a)),
  );
  const d = "Users who request a transfer or write to you appear here.";
  return (
    <Page title="Chats" id="chats-screen">
      {!sorted.length && (
        <U.EmptyState
          icon="MessageCircle"
          title="No chats yet"
          description={d}
        />
      )}
      {sorted.map((c) => {
        const res = T.reservedDepositAddresses(ts, c.peer).length;
        return <ChatRow key={c.peer} chat={c} ts={of(c)} res={res} />;
      })}
    </Page>
  );
}
function ChatRow(p: {
  chat: App.Chat;
  ts: readonly T.OperatorTransfer[];
  res: number;
}) {
  const { config } = App.useAppServices();
  const { name, picture } = App.usePeerProfile(p.chat.peer);
  const last = p.chat.messages.at(-1);
  const lastSec = T.lastActivitySec(p.chat, p.ts);
  const waits = p.ts.flatMap((t) =>
    t.isTest ? [] : (T.transferWait(t) ?? []),
  );
  const tip =
    p.res === 1
      ? "Holds a reserved deposit address"
      : `Holds ${p.res} reserved deposit addresses`;
  const title = (
    <U.Row gap="$xs" alignItems="center">
      <U.Text numberOfLines={1} flexShrink={1}>
        {name}
      </U.Text>
      {p.res > 0 && (
        <U.Icon name="Bitcoin" size="sm" color="$onchainText" tooltip={tip} />
      )}
    </U.Row>
  );
  const pills = waitsSpec.map(([w, label]) => {
    const n = waits.filter((x) => x === w).length;
    if (!n) return null;
    const hint = n > 1 ? `×${n}` : undefined;
    if (w === "review")
      return (
        <U.Pill key={w} size="sm" tone="warning" label={label} hint={hint} />
      );
    const rail: U.PaymentRail = w.endsWith("Cashu") ? "cashu" : "onchain";
    const emphasis: "solid" | "soft" = w.startsWith("operator")
      ? "solid"
      : "soft";
    return (
      <U.RailPill
        key={w}
        testID={`chat-wait-${w}`}
        size="sm"
        rail={rail}
        emphasis={emphasis}
        label={label}
        hint={hint}
      />
    );
  });
  const desc = (
    <U.Row gap="$sm" alignItems="center">
      <U.Text variant="caption" color="$colorMuted" numberOfLines={1} flex={1}>
        {last ? messageText(last.text, config.mintUrl) : "No messages yet"}
      </U.Text>
      {p.chat.unread && (
        <U.StatusDot tone="accent" accessibilityLabel="Unread messages" />
      )}
      {pills}
    </U.Row>
  );
  const o: RProps = {
    testID: `chat-row-${p.chat.peer}`,
    leading: <U.Avatar name={name} uri={picture} />,
    meta: lastSec ? T.formatDateTime(lastSec) : undefined,
    onPress: () => Br.navigateTo({ section: "chats", peer: p.chat.peer }),
  };
  return row(title, desc, undefined, o);
}
const resNote =
  "Given to this user for an on-chain receive that closed before any deposit. They may still pay it, and nothing watches it now; their next on-chain receive gets it again while it stays unused.";
function ChatScreen({ peer }: { peer: Pubkey }) {
  const { chats, config } = App.useAppServices();
  const chat = App.useChats()?.find((c) => c.peer === peer);
  const all = App.useTransfers() ?? [];
  const ts = all.filter((t) => t.user === peer);
  const reserved = T.reservedDepositAddresses(all, peer);
  const tLog = App.useTransferLog() ?? [];
  const [raw, setRaw] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const list = useRef<ComponentRef<typeof U.ScrollView>>(null);
  const msgs = chat?.messages ?? [];
  const lastIn = msgs.filter((m) => m.direction === "in").at(-1)?.createdAtSec;
  const unread = chat?.unread ?? false;
  useEffect(() => {
    if (unread && lastIn !== undefined) void chats.markSeen(peer, lastIn);
  }, [chats, peer, unread, lastIn]);
  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setFailed(false);
    try {
      await chats.send(peer, text);
      setDraft("");
    } catch (e) {
      console.warn("[onchain-operator] chat message not sent", e);
      setFailed(true);
    } finally {
      setSending(false);
    }
  };
  const go = () => void send();
  const rawL = raw ? "Show the chat" : "Show everything the user sent, raw";
  const flip = () => setRaw((s) => !s);
  const rawBtn = ico(raw ? "MessageCircle" : "FileText", rawL, flip, {
    testID: "chat-raw-log",
  });
  const sO: IProps = {
    variant: "primary",
    testID: "chat-send",
    loading: sending,
    disabled: !draft.trim(),
  };
  const sBtn = smIco("Send", "Send", go, sO);
  const items: RN = raw
    ? (() => {
        const es = [
          ...msgs
            .filter((m) => m.direction === "in")
            .map(
              (m) => [m.id, m.createdAtSec, "Chat message", m.text] as const,
            ),
          ...tLog
            .filter((m) => m.from === peer)
            .map(
              (m) =>
                [
                  m.rumorId,
                  m.sentAtSec,
                  m.transferId
                    ? `Transfer message · ${m.transferId}`
                    : "Transfer message that does not decode",
                  m.content,
                ] as const,
            ),
        ].sort((a, b) => a[1] - b[1]);
        return es.length
          ? es.map(([id, at, kind, body]) => (
              <U.Stack key={id} gap="$xs" testID="raw-log-entry">
                {muted(`${T.formatDateTime(at)} · ${kind}`)}
                <U.CodeBlock>{body}</U.CodeBlock>
              </U.Stack>
            ))
          : sub("The user has sent nothing yet.");
      })()
    : [
        ...msgs.map((m) => ({ at: m.createdAtSec, m })),
        ...ts.map((t) => ({ at: t.createdAtSec, t })),
      ]
        .sort((a, b) => a.at - b.at)
        .map((i) => {
          if ("t" in i) return transferCard(i.t);
          const { m } = i;
          const at = T.formatDateTime(m.createdAtSec);
          const tail = m.status === "pending" ? "Sending" : "Not sent";
          const tm =
            m.direction === "in" || m.status === "sent"
              ? at
              : `${at} · ${tail}`;
          const dir = m.direction === "in" ? "incoming" : "outgoing";
          return (
            <U.MessageBubble key={m.id} direction={dir} time={tm}>
              {messageText(m.text, config.mintUrl)}
            </U.MessageBubble>
          );
        });
  const resEls = reserved.map(({ address, addressIndex }) => {
    const h = OT.explorerAddressUrl(config.explorerUrl, address);
    const d = (
      <U.Stack gap="$sm">
        <U.Text variant="caption">{resNote}</U.Text>
        {field(`Deposit address · Receive index ${addressIndex}`, address, h)}
      </U.Stack>
    );
    const ttl = "Reserved deposit address";
    return msg("info", ttl, d, "Bitcoin", undefined, address);
  });
  const cO: TFProps = {
    testID: "chat-input",
    error: failed ? "The message was not sent; try again." : undefined,
    trailing: sBtn,
    onSubmitEditing: go,
  };
  const pad = { ...box, paddingHorizontal: "$xl" } as const;
  return (
    <U.Stack flex={1} gap="$none" minHeight={0}>
      {backBar("chats", {
        content: <PeerSummary pk={peer} />,
        trailing: rawBtn,
      })}
      {reserved.length > 0 && (
        <U.Stack
          testID="chat-reserved-addresses"
          {...pad}
          gap="$sm"
          paddingTop="$md"
        >
          {resEls}
        </U.Stack>
      )}
      <U.ScrollView
        ref={list}
        flex={1}
        contentContainerStyle={svGrow}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => list.current?.scrollToEnd()}
      >
        <U.Stack
          testID="chat-screen"
          flexGrow={1}
          {...pad}
          justifyContent="flex-end"
          gap="$md"
          paddingVertical="$md"
        >
          {items}
        </U.Stack>
      </U.ScrollView>
      <U.Stack data-safe-area="bottom" {...box}>
        <U.MessageComposerFrame>
          {tf("Message", draft, setDraft, "chat", cO)}
        </U.MessageComposerFrame>
      </U.Stack>
    </U.Stack>
  );
}
const tbNotes: Record<Exclude<App.TakeBackOutcome, "returned">, Note> = {
  claimed: ["info", "CircleAlert", "The recipient already claimed this token."],
  mintUnreachable: [
    "danger",
    "CircleAlert",
    "The mint is not responding; try again.",
  ],
  failed: [
    "danger",
    "CircleAlert",
    "The token could not be taken back; try again.",
  ],
};
function WalletScreen() {
  const { wallet, config, onchainWallet } = App.useAppServices();
  const [onchain, setOnchain] = useState<
    number | "loading" | "noKey" | "failed"
  >("loading");
  useEffect(() => {
    let ok = true;
    onchainWallet.balance().then(
      (s) => ok && setOnchain(s ?? "noKey"),
      (e: unknown) => (
        console.warn("[onchain-operator] on-chain balance not read", e),
        ok && setOnchain("failed")
      ),
    );
    return () => void (ok = false);
  }, [onchainWallet]);
  const balances = App.useWalletBalance();
  const issued = App.useIssuedTokens() ?? [];
  const funds = T.fundedMints(balances, config.mintUrl);
  const [sheet, setSheet] = useState<
    { kind: "token"; token: string } | { kind: "send" } | null
  >(null);
  const [cp, setCp] = useState<boolean | null>(null);
  const czk = Br.useCzkPerBtc();
  const [inCzk, setInCzk] = useState(false);
  const showCzk = inCzk && czk !== null;
  const shown = (s: number) =>
    showCzk
      ? { value: T.formatNumber(Math.round((s * czk) / 1e8)), unit: "CZK" }
      : { value: T.formatNumber(s), unit: "sat" };
  const fmt = (s: number) => `${shown(s).value} ${shown(s).unit}`;
  const cashu = balances?.total ?? 0;
  const [taking, setTaking] = useState<OperationId | null>(null);
  const [tb, setTb] = useState<Note | null>(null);
  const hasIssued = issued.length > 0;
  useEffect(() => {
    if (!hasIssued) return;
    const check = () => void wallet.checkClaims();
    check();
    const id = setInterval(check, 15_000);
    return () => clearInterval(id);
  }, [hasIssued, wallet]);
  const takeBack = async (tok: TokenTransfer) => {
    setTaking(tok.id);
    setTb(null);
    try {
      const o = await wallet.takeBack(tok.id);
      const backM = `${T.formatSats(tok.amount)} is back in the wallet.`;
      setTb(o === "returned" ? ["accent", "Check", backM] : tbNotes[o]);
    } finally {
      setTaking(null);
    }
  };
  const lbl = showCzk ? "Show in sats" : "Show in CZK";
  const close = () => (setCp(null), setSheet(null));
  const openSend = () => setSheet({ kind: "send" });
  const cTitle = (
    <U.Row gap="$sm" alignItems="center">
      <U.Text>Cashu</U.Text>
      {sm("Send", openSend, "Send", { testID: "wallet-send" })}
    </U.Row>
  );
  const cDesc =
    funds.length > 1
      ? funds.map((f) => `${f.mint} ${fmt(f.sats)}`).join(" · ")
      : undefined;
  const oVal =
    typeof onchain === "number"
      ? fmt(onchain)
      : onchain === "loading"
        ? "…"
        : "—";
  const tot = cashu + (typeof onchain === "number" ? onchain : 0);
  const sentRows = issued.map((tok) => {
    const show = () => setSheet({ kind: "token", token: tok.tokenText });
    const tbO: BProps = {
      testID: "wallet-take-back",
      loading: taking === tok.id,
      disabled: taking !== null,
    };
    const trailing = (
      <U.Row gap="$xs" alignItems="center">
        {smIco("QrCode", "Show token", show)}
        {sm("Take back", () => void takeBack(tok), undefined, tbO)}
      </U.Row>
    );
    const d = `${tok.mint} · ${T.formatDateTime(tok.createdAt)}`;
    const o: RProps = { testID: "wallet-sent-token", icon: "Coins", trailing };
    return row(T.formatSats(tok.amount), d, undefined, o, tok.id);
  });
  const tok = sheet?.kind === "token" ? sheet.token : null;
  const tokS = "Whoever holds this token can spend it";
  const tokD =
    "Hand it only to its recipient. Until they claim it, Take back returns it to the wallet.";
  const copyIt = () => tok && void Br.copyText(tok).then(setCp);
  return (
    <Page title="Wallet" id="wallet-screen">
      <U.Stack alignItems="center" paddingVertical="$xl">
        <U.Pressable
          testID="wallet-total"
          tooltip={lbl}
          aria-label={lbl}
          onPress={() => setInCzk((c) => !c)}
        >
          <U.Amount {...shown(tot)} />
        </U.Pressable>
      </U.Stack>
      <U.Section>
        {row(cTitle, cDesc, fmt(cashu), {
          testID: "wallet-cashu",
          icon: "Bean",
        })}
        {onchain !== "noKey" &&
          row("Onchain", undefined, oVal, {
            testID: "wallet-onchain",
            icon: "Bitcoin",
          })}
      </U.Section>
      {(hasIssued || tb !== null) && (
        <U.Section title="Sent tokens">
          {muted(
            "Tokens nobody has claimed yet. Taking one back makes the copy you handed out worthless.",
          )}
          {tb !== null && msg(tb[0], tb[2], undefined, tb[1])}
          {sentRows}
        </U.Section>
      )}
      <U.Sheet
        open={tok !== null}
        onOpenChange={(n) => !n && close()}
        title="Cashu token"
      >
        <U.Stack gap="$lg" paddingTop="$sm" testID="token-sheet">
          {tok !== null && (
            <U.Stack gap="$lg" testID="token-view">
              {msg("warning", tokS, tokD, "TriangleAlert")}
              <U.Stack alignItems="center">
                <U.QRCode
                  value={tok}
                  accessibilityLabel="Cashu token QR code"
                />
              </U.Stack>
              {sec(
                cp ? "Copied" : "Copy token",
                copyIt,
                cp ? "Check" : "Copy",
                { testID: "token-copy" },
              )}
              {cp === false &&
                msg("danger", "The browser did not allow copying.")}
            </U.Stack>
          )}
          {btn("Done", close, undefined, { variant: "ghost" })}
        </U.Stack>
      </U.Sheet>
      <U.Sheet
        open={sheet?.kind === "send"}
        onOpenChange={(n) => !n && close()}
        title="Send"
      >
        {sheet?.kind === "send" && <SendBody onClose={close} funds={funds} />}
      </U.Sheet>
    </Page>
  );
}
type DoneMsg = readonly [Tone, Icon, string, string];
type SendStep =
  | { kind: "form" }
  | {
      kind: "review";
      ln: boolean;
      rows: [string, string][];
      confirm: () => Promise<void>;
    }
  | { kind: "done"; info: DoneMsg };
function SendBody(p: { onClose: Fn; funds: readonly T.MintFunds[] }) {
  const { lightning, cashuSends } = App.useAppServices();
  const [picked, setPicked] = useState<MintUrl | null>(null);
  const [targetText, setTargetText] = useState("");
  const [amtText, setAmtText] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [step, setStep] = useState<SendStep>({ kind: "form" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const src = p.funds.find((f) => f.mint === picked) ?? p.funds[0] ?? null;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const done = (t: Tone, i: Icon, s: string, d: string) =>
    setStep({ kind: "done", info: [t, i, s, d] });
  const rev = (
    ln: boolean,
    rows: [string, string][],
    confirm: () => Promise<void>,
  ) => setStep({ kind: "review", ln, rows, confirm });
  const back = () => (setErr(null), setStep({ kind: "form" }));
  const target = T.parseSendTarget(targetText);
  const inv =
    target?.kind === "lightning" && target.target.kind === "invoice"
      ? target.target
      : null;
  const needsAmt = target !== null && !inv;
  const typed = T.parseSats(amtText);
  const amount = inv ? inv.amountSats : typed;
  const amtErr =
    !needsAmt || (!submitted && !amtText.trim())
      ? undefined
      : typed === null
        ? "A whole number of sats above zero."
        : src && typed > src.sats
          ? `The mint holds only ${T.formatSats(src.sats)} in this wallet.`
          : undefined;
  const review = () =>
    void run(async () => {
      setSubmitted(true);
      if (!src || !target || amount === null || amtErr) return;
      if (target.kind === "lightning") {
        const q = await lightning.quote(target.target, src, amount);
        if (Result.isFailure(q)) return setErr(copy.paymentFailed(q.failure));
        const { target: tg, cost } = q.success;
        const to =
          tg.kind === "invoice"
            ? tg.invoice.length > 24
              ? `${tg.invoice.slice(0, 14)}…${tg.invoice.slice(-8)}`
              : tg.invoice
            : tg.target;
        const rows: [string, string][] = [
          ["To", to],
          ["Mint", cost.quote.mint],
          ["Recipient gets", T.formatSats(cost.quote.amount)],
          ["Fees at most", T.formatSats(cost.maxTotal - cost.quote.amount)],
          ["At most from the wallet", T.formatSats(cost.maxTotal)],
        ];
        return rev(true, rows, async () => {
          const r = await lightning.pay(q.success);
          if (Result.isFailure(r)) return setErr(copy.paymentFailed(r.failure));
          if (r.success.status !== "paid") {
            const d =
              "The mint has not settled it yet. The Cashu stays reserved; the app checks again on the next start.";
            return done("warning", "Clock", "Payment in flight", d);
          }
          const rc = r.success.receipt;
          const d = `Lightning and mint fees took ${T.formatSats(rc.feePaid + rc.swapFee)}; the rest of the reserve came back.`;
          done("accent", "Check", `Paid ${T.formatSats(rc.paidAmount)}`, d);
        });
      }
      const res =
        target.kind === "npub"
          ? Result.succeed({
              recipient: { pubkey: target.pubkey, relays: [] },
              label: T.shortNpub(target.pubkey),
            })
          : Result.map(
              await cashuSends.resolveName(target.name),
              (recipient) => ({
                recipient,
                label: `${target.name}@${T.LINKY_NAME_DOMAIN}`,
              }),
            );
      if (Result.isFailure(res)) return setErr(copy.cashuFailed(res.failure));
      const { recipient, label } = res.success;
      const rows: [string, string][] = [
        ["To", label],
        ["Mint", src.mint],
        ["Cashu", T.formatSats(amount)],
      ];
      rev(false, rows, async () => {
        const r = await cashuSends.send(recipient, src, amount);
        if (Result.isFailure(r)) return setErr(copy.cashuFailed(r.failure));
        const d =
          "The token leaves once a relay takes the message; if none does, it comes back to the wallet.";
        done("accent", "Check", `Sent ${T.formatSats(amount)} to ${label}`, d);
      });
    });
  let view: RN;
  if (step.kind === "done") {
    const [t, i, s, d] = step.info;
    view = (
      <U.Stack gap="$lg" testID="send-done">
        {msg(t, s, d, i)}
        {btn("Done", p.onClose)}
      </U.Stack>
    );
  } else if (step.kind === "review") {
    const [id, testID, ic, l] = step.ln
      ? (["send-review-step", "send-pay", "Zap", "Pay"] as const)
      : (["send-review-cashu", "send-cashu", "Send", "Send Cashu"] as const);
    view = (
      <U.Stack gap="$lg" testID={id}>
        <U.Card backgroundColor="$surfaceRaised" gap="$none">
          {step.rows.map(([k, v]) => row(k, undefined, v, undefined, k))}
        </U.Card>
        <U.Stack gap="$sm">
          {btn(l, () => void run(step.confirm), ic, { testID, loading: busy })}
          {btn("Back", back, undefined, { variant: "ghost", disabled: busy })}
        </U.Stack>
      </U.Stack>
    );
  } else if (!src) {
    view = sub("The wallet holds no Cashu yet.");
  } else {
    const paste = () =>
      void Br.pasteText().then((t) => t !== null && setTargetText(t.trim()));
    const error =
      !target && (submitted || targetText.trim() !== "")
        ? "Enter an npub, a Linky name, a Lightning invoice or a Lightning address."
        : undefined;
    const hint = inv
      ? `The invoice asks for ${T.formatSats(inv.amountSats)}.`
      : target?.kind === "npub" || target?.kind === "linkyName"
        ? `Sent as Cashu in a Nostr message · ${T.formatSats(src.sats)} available`
        : `${T.formatSats(src.sats)} available`;
    const opts = p.funds.map(({ mint }) => ({ value: mint, label: mint }));
    const tO: TFProps = {
      testID: "send-target",
      placeholder: "npub…, Linky name, lnbc… or name@domain",
      error,
      hint,
      trailing: smIco("ClipboardPaste", "Paste", paste),
    };
    view = (
      <U.Stack gap="$lg" testID="send-form">
        {p.funds.length >= 2 && (
          <U.SelectField
            label="Mint"
            value={src.mint}
            options={opts}
            onValueChange={setPicked}
          />
        )}
        {tf("Recipient", targetText, setTargetText, "code", tO)}
        {needsAmt &&
          tf("Amount", amtText, setAmtText, "sat", {
            testID: "send-amount",
            error: amtErr,
          })}
        {btn("Review", review, undefined, {
          testID: "send-review",
          loading: busy,
        })}
      </U.Stack>
    );
  }
  return (
    <U.Stack gap="$lg" paddingTop="$sm" testID="send-sheet">
      {err !== null && msg("danger", err, undefined, "CircleAlert")}
      {view}
    </U.Stack>
  );
}
const dirs: readonly [OT.OnchainTransferDirection, string][] = [
  ["receive", "On-chain → Cashu"],
  ["send", "Cashu → on-chain"],
];
const outcomes: readonly [T.TransferOutcome, string, Tone][] = [
  ["completed", "Completed", "accent"],
  ["open", "Open", "info"],
  ["refunded", "Refunded", "neutral"],
  ["cancelled", "Cancelled", "neutral"],
  ["denied", "Denied", "neutral"],
];
const periodOpts: { value: T.Period; label: string }[] = [
  { value: "allTime", label: "All time" },
  { value: "thisMonth", label: "This month" },
  { value: "last30Days", label: "Last 30 days" },
];
const monthCols = [
  { key: "month", label: "Month", span: 0.8 },
  ...dirs.map(([d]) => ({ key: d, label: copy.direction[d] })),
];
const statsFoot =
  "Only completed transfers count toward the amounts and fees, those you marked completed by hand included; test transfers do not count at all. Transfers count in the period and month they were requested in, since completion time is not stored. Miner fees you paid for payouts and refunds are not tracked or subtracted.";
function StatsScreen() {
  const ts = App.useTransfers();
  const [period, setPeriod] = useState<T.Period>("allTime");
  if (!ts) return <U.LoadingState label={copy.loading} />;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const st = T.transferAnalytics(ts, T.inPeriod(period, nowSeconds(), tz));
  const o = st.outcomes;
  const fin = o.completed + o.refunded + o.cancelled + o.denied;
  const rate = fin ? Math.round((o.completed / fin) * 100) : null;
  const months = period === "allTime" ? T.monthlyAnalytics(ts, tz) : [];
  const cards = [
    ["stats-volume", st.completed.amount, "Users got"],
    ["stats-fees", st.completed.fees, "Service fees earned"],
  ] as const;
  const rows = months.map((m) => ({
    key: m.month,
    cells: [
      fmtMonth(m.month),
      ...dirs.map(([d]) => (
        <U.Stack key={d} gap="$xxs">
          <U.Text variant="caption">
            {T.formatSats(m.byDirection[d].amount)}
          </U.Text>
          {muted(`${T.formatSats(m.byDirection[d].fees)} fees`)}
        </U.Stack>
      )),
    ],
  }));
  const sentD = "What users got plus the fees";
  const sentV = T.formatSats(st.completed.sent);
  return (
    <Page title="Stats" id="stats-screen">
      <U.SegmentedControl
        accessibilityLabel="Period"
        value={period}
        options={periodOpts}
        onValueChange={setPeriod}
      />
      <U.Section title="Completed transfers">
        <U.Stack gap="$md">
          <U.Row gap="$md" alignItems="stretch" flexWrap="wrap">
            {cards.map(([id, sats, cap]) => (
              <U.Card
                key={id}
                flexGrow={1}
                flexBasis={200}
                justifyContent="center"
                testID={id}
              >
                <U.Amount
                  size="md"
                  value={T.formatNumber(sats)}
                  unit="sat"
                  caption={cap}
                />
              </U.Card>
            ))}
          </U.Row>
          <U.Stack gap="$none">
            {row("Users sent", sentD, sentV, { testID: "stats-sent" })}
            {row("Transfers", undefined, st.completed.count, {
              testID: "stats-count",
            })}
          </U.Stack>
        </U.Stack>
      </U.Section>
      <U.Section title="By direction">
        {dirs.map(([d, h]) => {
          const t = st.byDirection[d];
          const desc = `${h} · ${t.count} ${t.count === 1 ? "transfer" : "transfers"} · ${T.formatSats(t.fees)} fees`;
          const o: RProps = { testID: `stats-direction-${d}` };
          return row(copy.direction[d], desc, T.formatSats(t.amount), o, d);
        })}
      </U.Section>
      <U.Section title="Outcomes">
        {outcomes.map(([k, lbl, tone]) => {
          const leading = <U.StatusDot tone={tone} accessibilityLabel={lbl} />;
          const ro: RProps = { testID: `stats-outcome-${k}`, leading };
          return row(lbl, undefined, o[k], ro, k);
        })}
        {rate !== null && muted(`${rate} % of finished transfers completed.`)}
      </U.Section>
      {months.length > 0 && (
        <U.Section title="By month">
          <U.DataTable
            fill
            accessibilityLabel="By month"
            columns={monthCols}
            rows={rows}
          />
        </U.Section>
      )}
      {muted(statsFoot)}
    </Page>
  );
}
type TextKey = Exclude<keyof T.ProfileForm, "paused">;
function SettingsScreen() {
  const { account, config } = App.useAppServices();
  const profile = App.useProfile();
  const [signOut, setSignOut] = useState(false);
  const [saveState, setSaveState] = useState<Note | "saving" | null>(null);
  const [editPic, setEditPic] = useState(false);
  const device = App.useDevice();
  const accRows = [
    ["Network", config.network],
    ["Mint", config.mintUrl],
    ["Explorer", config.explorerUrl],
  ] as const;
  const acts = (
    <>
      {btn("Sign out", device.resetDevice, undefined, { variant: "danger" })}
      {sec(copy.back, () => setSignOut(false))}
    </>
  );
  const soDesc =
    "Everything stored on this device is deleted. The account and its transfers stay synced; restore it from its recovery seed.";
  const av = profile && (
    <U.Avatar
      name={profile.name}
      uri={profile.picture ?? undefined}
      size="sm"
    />
  );
  const edKey = JSON.stringify({ ...profile, picture: null });
  const picO: RProps = {
    testID: "settings-picture",
    leading: av,
    onPress: () => setEditPic(true),
  };
  const closePic = () => setEditPic(false);
  return (
    <Page title="Settings" id="settings-screen">
      <U.Section title="Account">
        <U.Stack gap="$xs">
          {muted("Operator npub")}
          <U.DataValue value={account.npub} previewLength={70} />
        </U.Stack>
        {accRows.map(([t, v]) => row(t, undefined, v, undefined, t))}
      </U.Section>
      <U.Section title="Profile">
        {profile === undefined ? (
          <U.LoadingState label={copy.loading} />
        ) : (
          <>
            {profile !== null &&
              row("Profile picture", undefined, undefined, picO)}
            <ProfileEditor
              key={edKey}
              profile={profile}
              state={saveState}
              setState={setSaveState}
            />
          </>
        )}
      </U.Section>
      {editPic && profile && (
        <ProfilePictureDialog profile={profile} onClose={closePic} />
      )}
      {sec("Sign out", () => setSignOut(true), "LogOut")}
      <U.Dialog
        open={signOut}
        onOpenChange={setSignOut}
        title="Sign out of this device?"
        description={soDesc}
        actions={acts}
      />
    </Page>
  );
}
const feeErr = "A percentage from 0 to 100 with up to two decimals.";
const fieldSpec: readonly [TextKey, string, string?][] = [
  ["name", "Name", "name"],
  ["xpub", "Bitcoin wallet (Taproot account)", "code"],
  ["sendFeePercent", "Service fee of an on-chain send", "pct"],
  ["receiveFeePercent", "Service fee of an on-chain receive", "pct"],
  ["amounts", "On-chain send amounts in sats"],
  ["maxReceiveAmount", "Largest on-chain receive in sats", "sat"],
  ["minReceiveAmount", "Smallest on-chain receive in sats", "sat"],
  ["minClientVersion", "Minimum Linky version", "ver"],
  ["watchers", "Watchers", "multi"],
  ["description", "Description for users", "multi"],
];
const fieldErr = (xp: string): Record<TextKey, string> => ({
  name: "1 to 100 characters.",
  xpub: `Paste the ${xp} or tr(…) descriptor of a Taproot account.`,
  sendFeePercent: feeErr,
  receiveFeePercent: feeErr,
  amounts: "Positive whole numbers separated by commas.",
  maxReceiveAmount: "A positive whole number.",
  minReceiveAmount:
    "A positive whole number, at most the largest on-chain receive.",
  minClientVersion: "A Linky version like 26.10.7, or nothing.",
  watchers: `Up to ${T.MAX_WATCHERS} npubs, one per line.`,
  description: "At most 1000 characters.",
});
const fieldHint = (xp: string): Partial<Record<TextKey, string>> => ({
  name: "Linky users see this name on their support chat.",
  xpub: `The ${xp} or descriptor of a Taproot (BIP86) account, e.g. from Trezor Suite or Sparrow. Each on-chain receive gets a fresh deposit address from it; it cannot spend.`,
  receiveFeePercent:
    "Linky versions from before separate fees charge the higher fee in both directions.",
  amounts:
    "What the user gets, separated by commas; they pay it plus the service fee.",
  maxReceiveAmount:
    "Users receive any amount up to this; they send it plus the service fee.",
  minReceiveAmount:
    "A receive of any amount takes a deposit between this and the largest, the service fee on top; what arrives sets what the user gets.",
  minClientVersion:
    "Linky versions older than this ask their users to update before transferring. Leave it empty for no minimum.",
  watchers:
    "npubs, one per line. Each gets a Linky message whenever a request, a payment or a message waits for you.",
});
const profWarn: Note = [
  "warning",
  "TriangleAlert",
  "Saved, but the on-chain config or profile name did not reach a relay; save again to retry.",
];
function ProfileEditor(p: {
  profile: T.OperatorProfile | null;
  state: Note | "saving" | null;
  setState: (s: Note | "saving" | null) => void;
}) {
  const { config, profile: profiles } = App.useAppServices();
  const [form, setForm] = useState(() => T.profileForm(p.profile));
  const [errors, setErrors] = useState<T.ProfileFormErrors>({});
  const xp = config.network === "mainnet" ? "xpub" : "tpub";
  const [errs, hints] = [fieldErr(xp), fieldHint(xp)];
  const savedXpub = p.profile
    ? OT.parseDepositXpub(p.profile.xpub, config.network)
    : null;
  const edit = (ch: Partial<T.ProfileForm>) => (
    setForm((c) => ({ ...c, ...ch })),
    p.setState(null)
  );
  const save = async () => {
    const r = T.parseProfileForm(form, config.network);
    if (Result.isFailure(r)) return setErrors(r.failure);
    setErrors({});
    p.setState("saving");
    try {
      p.setState(
        (await profiles.save(r.success))
          ? ["accent", "Check", "Saved and published."]
          : profWarn,
      );
    } catch (e) {
      console.warn("[onchain-operator] profile not saved", e);
      p.setState(["danger", "CircleAlert", "The profile was not saved."]);
    }
  };
  const note = p.state && p.state !== "saving" ? p.state : null;
  const sw = (
    <U.Switch
      accessibilityLabel="Paused"
      value={form.paused}
      onValueChange={(paused) => edit({ paused })}
    />
  );
  const addr0 = savedXpub
    ? OT.deriveDepositAddress({
        xpub: savedXpub,
        index: 0,
        network: config.network,
      })
    : null;
  const pDesc = "New requests are denied while paused.";
  return (
    <U.Stack gap="$lg">
      {sub(
        "Saving publishes the on-chain config Linky reads and your Nostr profile name. Fee changes apply to new requests only.",
      )}
      {fieldSpec.map(([k, l, m]) => {
        const o: TFProps = {
          error: errors[k] ? errs[k] : undefined,
          hint: hints[k],
        };
        return tf(l, form[k], (v) => edit({ [k]: v }), m, o, k);
      })}
      {row("Paused", pDesc, undefined, { chevron: false, trailing: sw })}
      {btn("Save and publish", () => void save(), "Save", {
        loading: p.state === "saving",
      })}
      {note !== null && msg(note[0], note[2], undefined, note[1])}
      {addr0 !== null && (
        <U.Stack gap="$xs">
          {muted("Deposit address #0")}
          <U.Text mono userSelect="text">
            {addr0}
          </U.Text>
          {muted("Compare it with the first receive address of your wallet.")}
        </U.Stack>
      )}
    </U.Stack>
  );
}
function ProfilePictureDialog(p: { profile: T.OperatorProfile; onClose: Fn }) {
  const { name, picture } = p.profile;
  const { profile: profiles } = App.useAppServices();
  const [picked, setPicked] = useState<Br.PickedImage | null>(null);
  const [crop, setCrop] = useState({ center: { x: 0, y: 0 }, zoom: 1 });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<readonly [Tone, string] | null>(null);
  useEffect(
    () => (picked ? () => Br.releaseImage(picked) : undefined),
    [picked],
  );
  const fail = (t: Tone, m: string) => setErr([t, m]);
  const choose = async () => {
    setErr(null);
    try {
      const img = await Br.pickImage();
      if (!img) return;
      setCrop({ center: { x: img.width / 2, y: img.height / 2 }, zoom: 1 });
      setPicked(img);
    } catch {
      fail("danger", "This file cannot be opened as a picture.");
    }
  };
  const apply = async (make: () => Promise<App.ImageFile | null>) => {
    setSaving(true);
    setErr(null);
    try {
      if (await profiles.setPicture(await make())) return p.onClose();
      setPicked(null);
      fail(
        "warning",
        "Saved, but the profile did not reach a relay; it is published again on the next start or save.",
      );
    } catch (e) {
      console.warn("[onchain-operator] profile picture not saved", e);
      fail(
        "danger",
        "The picture could not be saved. Check your connection and try again.",
      );
    }
    setSaving(false);
  };
  const o = (testID: string, loading?: boolean): BProps => ({
    testID,
    loading,
  });
  const onSave = () =>
    picked && void apply(() => Br.renderSquare(picked, crop));
  const onRm = () => void apply(() => Promise.resolve(null));
  const onCh = () => void choose();
  const cLbl = picture ? "Change picture" : "Choose picture";
  const [sO, cO, rO] = [
    o("profile-picture-save", saving),
    o("profile-picture-choose"),
    o("profile-picture-remove", saving),
  ];
  const acts = picked ? (
    <>
      {btn("Save and publish", onSave, undefined, sO)}
      {sec(copy.back, () => setPicked(null), undefined, { disabled: saving })}
    </>
  ) : (
    <>
      {btn(cLbl, onCh, undefined, cO)}
      {Boolean(picture) && sec("Remove picture", onRm, undefined, rO)}
    </>
  );
  const onZoom = (zoom: number) => {
    if (!picked) return;
    const sq = Br.cropSquare(picked.width, picked.height, {
      center: crop.center,
      zoom,
    });
    setCrop({ zoom, center: { x: sq.x + sq.side / 2, y: sq.y + sq.side / 2 } });
  };
  const setCenter = (center: U.ImageCropCenter) =>
    setCrop((c) => ({ ...c, center }));
  const desc = picked
    ? "Drag the picture to choose the crop."
    : "Linky users see it on the operator contact. It is uploaded to a public server.";
  return (
    <U.Dialog
      open
      onOpenChange={(n) => (n || saving ? undefined : p.onClose())}
      title="Profile picture"
      description={desc}
      closeLabel="Close"
      testID="profile-picture-dialog"
      actions={acts}
    >
      {picked ? (
        <>
          <U.ImageCropPreview
            uri={picked.url}
            accessibilityLabel="Profile picture"
            imageWidth={picked.width}
            imageHeight={picked.height}
            {...crop}
            onCenterChange={setCenter}
            disabled={saving}
          />
          <U.SliderField
            label="Zoom"
            value={crop.zoom}
            min={1}
            max={3}
            step={0.01}
            disabled={saving}
            onValueChange={onZoom}
          />
        </>
      ) : (
        <U.Stack alignItems="center">
          <U.Avatar name={name} uri={picture ?? undefined} size="lg" />
        </U.Stack>
      )}
      {err !== null && msg(err[0], err[1])}
    </U.Dialog>
  );
}
