import type * as Lsh from "@linky-fit/linkshu";
import {
  useAtom,
  useAtomSet,
  useAtomValue as useV,
} from "@linky-fit/linkstr-react";
import { parseDefaultLightningAddressNpub } from "@linky-fit/linky-core/lib/contacts";
import * as RM from "@linky-fit/linky-core/react/misc";
import { useMoveMintFunds } from "@linky-fit/linky-core/react/wallet";
import { contactNewPrefillAtom } from "@linky-fit/linky-core/state/contacts";
import * as Sh from "@linky-fit/linky-core/state/shell";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet";
import * as U from "@linky-fit/linky-core/utils";
import { encodeNpub } from "@linky-fit/linkstr";
import { useMemo, useState, type ReactNode } from "react";
import { LoginOverlay } from "../login/LoginOverlays";
import { useNavigate } from "../navigation/navigate";
import * as H from "./hooks";
import { DisplayAmount } from "./screens";
const remLife = (sec: number | null) => {
  if (sec === null || !Number.isFinite(sec) || sec < 0 || sec >= 300)
    return null;
  const s = Math.floor(sec);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
};
const hostOf = (raw: string) => {
  try {
    return new URL(raw).host || null;
  } catch {
    return null;
  }
};
const cap = (s: string, key?: number) =>
  H.cap(s, { key, bold: true, center: true });
const useExact = () => {
  const { lang } = RM.useTranslation();
  const da = RM.useDisplayAmounts();
  return useMemo(
    () => U.makeExactAmountText({ ...da, lang }).exact,
    [da, lang],
  );
};
type ConfirmP = {
  amountSat: number | null;
  busy: boolean;
  confirmLabel: string;
  description: string | null;
  disabledReason?: string | undefined;
  disabled?: boolean;
  label: string;
  meta?: ReactNode;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  testID: string;
  unknownAmountLabel?: string;
};
function Confirm(p: ConfirmP) {
  const { t } = RM.useTranslation();
  const c = H.useSingleFlight(p.onConfirm);
  const busy = p.busy || c.busy;
  return H.dlg({
    testID: p.testID,
    off: () => !busy && p.onClose(),
    title: p.label,
    hideTitle: true,
    actions: (
      <>
        {H.btn(p.confirmLabel, c.run, {
          loading: busy,
          disabled: p.disabled || busy,
          tooltip: p.disabledReason,
          testID: "payment-confirm",
        })}
        {H.sbtn(t("payCancel"), p.onClose, { disabled: busy })}
      </>
    ),
    children: H.col(
      { alignItems: "center", gap: "$sm", paddingBottom: "$lg" },
      p.amountSat === null ? (
        H.txt(p.unknownAmountLabel ?? p.label, {
          variant: "heading",
          color: "$color",
          textAlign: "center",
        })
      ) : (
        <DisplayAmount amount={p.amountSat} accessibilityLabel={p.label} />
      ),
      p.description && cap(p.description),
      p.meta,
      p.disabled &&
        p.disabledReason &&
        H.notice(p.disabledReason, "accent", { icon: "CircleAlert" }),
    ),
  });
}
function LightningConfirm(p: {
  max: number;
  c: Lsh.LightningInvoicePreview;
  q: Sh.LightningInvoiceQuoteState["outcome"] | null;
}) {
  const { t } = RM.useTranslation();
  const exact = useExact();
  const cmds = H.useWalletCommands();
  const nowMs = H.useTick(p.c.expiresAtSec !== null);
  const exp = remLife(
    p.c.expiresAtSec === null ? null : p.c.expiresAtSec - nowMs / 1000,
  );
  const low =
    (p.c.amountSat !== null && p.c.amountSat > p.max) ||
    (p.q !== null && p.q !== "pending" && p.q._tag === "Insufficient");
  const fee =
    p.q === "pending"
      ? t("payFeeEstimating")
      : p.q && p.q._tag === "Quoted"
        ? H.sub(t("paymentRequestFees"), exact(p.q.fee))
        : p.q && (p.q._tag === "Failed" || p.q._tag === "NetworkError")
          ? t("mintMoveEstimateFailed")
          : null;
  return (
    <Confirm
      testID="lightning-invoice-confirm"
      amountSat={p.c.amountSat}
      label={t("pay")}
      confirmLabel={t("paySend")}
      description={p.c.description}
      unknownAmountLabel={t("lightningInvoiceConfirmUnknownAmount")}
      busy={useV(walletOpRunningAtom)}
      disabled={low || !cmds}
      disabledReason={low ? t("payInsufficient") : undefined}
      onClose={() => cmds?.().closeLightningInvoiceConfirmation()}
      onConfirm={async () =>
        void (await cmds?.().confirmLightningInvoicePayment())
      }
      meta={H.ctr("$xxs", exp && cap(exp), fee && cap(fee))}
    />
  );
}
function RequestConfirm({ c }: { c: Sh.PendingCashuPaymentRequest }) {
  const { t } = RM.useTranslation();
  const exact = useExact();
  const cmds = H.useWalletCommands();
  const [amt, setAmt] = useState("");
  const { quote: q, request: r } = c;
  const post = r.preferredTransport === "post" ? r.transportPostUrl : null;
  const rec =
    post !== null
      ? (hostOf(post) ?? post)
      : c.recipientName ||
        (r.transportPubkeyHex !== null
          ? U.formatShortNpub(encodeNpub(r.transportPubkeyHex))
          : null);
  const mint =
    q && U.formatMintHost(q._tag === "Direct" ? q.mint : q.targetMint);
  const n = Number.parseInt(amt, 10);
  const valid = Number.isFinite(n) && n > 0;
  const low = !q && valid && n === c.insufficientAmount;
  const caps = [
    rec && H.sub(t("paymentRequestConfirmRecipient"), rec),
    mint && H.sub(t("paymentRequestConfirmMint"), mint),
    q && q.fee > 0 && H.sub(t("paymentRequestFees"), exact(q.fee)),
    q &&
      q.fee > 0 &&
      H.sub(t("paymentRequestMaxTotal"), exact(q.amount + q.fee)),
  ].filter((x): x is string => Boolean(x));
  const warns: Array<["accent" | "danger", string]> = [];
  if (q?._tag === "Lightning" && q.addsMint && mint)
    warns.push(["accent", H.sub(t("paymentRequestAddMint"), mint)]);
  if ((post !== null ? c.chat !== null : c.recipientDiffers) && rec)
    warns.push(["danger", H.sub(t("paymentRequestOtherRecipient"), rec)]);
  if ((post ?? "").toLowerCase().startsWith("http://"))
    warns.push(["danger", t("paymentRequestInsecureTransportWarning")]);
  return (
    <Confirm
      testID="payment-request-confirm"
      amountSat={q ? q.amount : null}
      unknownAmountLabel={t("paymentRequestEnterAmount")}
      label={t("paymentRequestConfirmTitle")}
      confirmLabel={t(q ? "paySend" : "continue")}
      description={c.summary ?? r.description}
      busy={useV(walletOpRunningAtom)}
      disabled={!cmds || (!q && (!valid || low))}
      disabledReason={low ? t("payInsufficient") : undefined}
      onClose={() => cmds?.().closeCashuPaymentRequestConfirmation()}
      onConfirm={async () => {
        if (!q) await cmds?.().enterCashuPaymentRequestAmount(n);
        else await cmds?.().confirmCashuPaymentRequest();
      }}
      meta={H.ctr(
        "$xxs",
        !q &&
          H.field(t("payAmount"), amt, (v) => setAmt(v.replace(/\D/g, "")), {
            inputMode: "numeric",
            trailing: "sat",
            testID: "payment-request-amount",
          }),
        ...caps.map(cap),
        ...warns.map(([tone, title], key) => H.notice(title, tone, { key })),
      )}
    />
  );
}
function SimpleOverlay({
  wd,
  move,
}: {
  wd: Lsh.LnurlWithdrawPreview | null;
  move: H.MintMoveOffer | null;
}) {
  const { t } = RM.useTranslation();
  const cmds = H.useWalletCommands();
  const setOffer = useAtomSet(H.mintMoveOfferAtom);
  const { moveConfirmedMintFunds } = useMoveMintFunds();
  const replan = RM.useLatest(H.useReplanMintMoveOffer());
  const wdBusy = useV(Sh.lnurlWithdrawBusyAtom);
  const opBusy = useV(walletOpRunningAtom);
  if (wd)
    return (
      <Confirm
        testID="lnurl-withdraw-confirm"
        amountSat={wd.amountSat}
        label={t("walletReceive")}
        confirmLabel={t("walletReceive")}
        description={wd.description ?? wd.target}
        meta={
          wd.minAmountSat !== wd.maxAmountSat
            ? cap(t("lnurlWithdrawVariableAmount"))
            : null
        }
        busy={wdBusy}
        disabled={!cmds}
        onClose={() => cmds?.().closeLnurlWithdrawConfirmation()}
        onConfirm={async () => void (await cmds?.().confirmLnurlWithdraw())}
      />
    );
  if (!move) return null;
  const { move: m, paymentSat } = move;
  return (
    <Confirm
      testID="mint-move-offer"
      amountSat={m.sourceBalance}
      busy={opBusy}
      label={t("cashuPaymentMeltTitle")}
      confirmLabel={t("cashuPaymentMeltConfirm")}
      description={H.sub(
        t("cashuPaymentMeltBody"),
        U.formatMintHost(m.sourceMint),
        U.formatMintHost(m.targetMint),
      )}
      onClose={() => setOffer(null)}
      onConfirm={async () => {
        const res = await moveConfirmedMintFunds(m);
        if (res._tag === "Changed")
          await replan.current(res.balances, paymentSat);
        else setOffer(null);
      }}
    />
  );
}
function SaveContactPrompt(p: {
  amountSat: number;
  lnAddress: string;
  onClose: () => void;
}) {
  const { t } = RM.useTranslation();
  const { push } = useNavigate();
  const setPrefill = useAtomSet(contactNewPrefillAtom);
  const a = RM.useDisplayAmounts().formatDisplayedAmountParts(p.amountSat);
  return H.dlg({
    testID: "save-contact-prompt",
    off: p.onClose,
    title: t("saveContactPromptTitle"),
    description: H.sub(
      t("saveContactPromptBody"),
      `${a.approxPrefix}${a.amountText}`,
      a.unitLabel,
      p.lnAddress,
    ),
    actions: (
      <>
        {H.btn(t("saveContactPromptSave"), () => {
          const lnAddress = p.lnAddress.trim();
          setPrefill({
            lnAddress,
            npub: parseDefaultLightningAddressNpub(lnAddress),
            suggestedName: null,
          });
          push({ kind: "contactNew" });
          p.onClose();
        })}
        {H.sbtn(t("saveContactPromptSkip"), p.onClose)}
      </>
    ),
  });
}
export function WalletOverlays() {
  const paid = useV(Sh.paidOverlayAtom) !== null;
  const move = useV(H.mintMoveOfferAtom);
  const inv = useV(Sh.pendingLightningInvoiceAtom);
  const req = useV(Sh.pendingCashuPaymentRequestAtom);
  const quote = useV(Sh.lightningInvoiceQuoteAtom);
  const wd = useV(Sh.pendingLnurlWithdrawAtom);
  const site = useV(Sh.pendingSiteLoginAtom);
  const auth = useV(Sh.pendingLnurlAuthAtom);
  const [save, setSave] = useAtom(Sh.postPaySaveContactAtom);
  const bal = H.useLoadedBalance();
  if (paid) return null;
  if (inv && bal)
    return (
      <LightningConfirm
        max={bal.cashuBalanceAfterMelt}
        c={inv}
        q={quote?.invoice === inv.invoice ? quote.outcome : null}
      />
    );
  if (req) return <RequestConfirm c={req} />;
  if (wd || move) return <SimpleOverlay wd={wd} move={move} />;
  if (site || auth) return <LoginOverlay />;
  return save ? (
    <SaveContactPrompt {...save} onClose={() => setSave(null)} />
  ) : null;
}
