import type {
  LightningInvoicePreview,
  LnurlWithdrawPreview,
} from "@linky-fit/linkshu";
import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { parseDefaultLightningAddressNpub } from "@linky-fit/linky-core/lib/derivedProfile";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useMoveMintFunds } from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import { contactNewPrefillAtom } from "@linky-fit/linky-core/state/contacts/contactForm";
import * as Conf from "@linky-fit/linky-core/state/shell/confirmations";
import { paidOverlayAtom } from "@linky-fit/linky-core/state/shell/paidOverlay";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { makeExactAmountText } from "@linky-fit/linky-core/utils/exactAmountText";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { formatMintHost } from "@linky-fit/linky-core/utils/mint";
import { encodeNpub } from "@linky-fit/linkstr";
import * as UI from "@linky-fit/ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { LoginOverlay } from "../login/LoginOverlays";
import { useNavigate } from "../navigation/navigate";
import { DisplayAmount } from "./DisplayAmount";
import { useLoadedBalance } from "./useBalance";
import {
  mintMoveOfferAtom,
  useReplanMintMoveOffer,
  type MintMoveOffer,
} from "./useMintMoveOffer";
import { useSingleFlight } from "./useSingleFlight";
import { useWalletCommands } from "./useWalletCommands";

const remainingLifetime = (sec: number | null) => {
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

const Caption = ({ children }: { readonly children: ReactNode }) => (
  <UI.Text variant="caption" bold color="$colorMuted" textAlign="center">
    {children}
  </UI.Text>
);

const useExactAmount = () => {
  const { lang } = useTranslation();
  const { displayCurrency, fiatRates, formatDisplayedAmountText } =
    useDisplayAmounts();
  return useMemo(
    () =>
      makeExactAmountText({
        displayCurrency,
        fiatRates,
        formatDisplayedAmountText,
        lang,
      }).exact,
    [displayCurrency, fiatRates, formatDisplayedAmountText, lang],
  );
};

function ConfirmDialog(p: {
  readonly amountSat: number | null;
  readonly busy: boolean;
  readonly confirmLabel: string;
  readonly description: string | null;
  readonly disabledReason?: string | undefined;
  readonly disabled?: boolean;
  readonly label: string;
  readonly meta?: ReactNode;
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
  readonly testID: string;
  readonly unknownAmountLabel?: string;
}) {
  const { t } = useTranslation();
  const confirm = useSingleFlight(p.onConfirm);
  const working = p.busy || confirm.busy;
  return (
    <UI.Dialog
      open
      testID={p.testID}
      onOpenChange={(open) => !open && !working && p.onClose()}
      title={p.label}
      hideTitle
      actions={
        <>
          <UI.Button
            loading={working}
            disabled={p.disabled || working}
            tooltip={p.disabledReason}
            testID="payment-confirm"
            onPress={() => void confirm.run()}
          >
            {p.confirmLabel}
          </UI.Button>
          <UI.Button variant="secondary" disabled={working} onPress={p.onClose}>
            {t("payCancel")}
          </UI.Button>
        </>
      }
    >
      <UI.Stack alignItems="center" gap="$sm" paddingBottom="$lg">
        {p.amountSat === null ? (
          <UI.Text variant="heading" color="$color" textAlign="center">
            {p.unknownAmountLabel ?? p.label}
          </UI.Text>
        ) : (
          <DisplayAmount amount={p.amountSat} accessibilityLabel={p.label} />
        )}
        {p.description ? <Caption>{p.description}</Caption> : null}
        {p.meta}
        {p.disabled && p.disabledReason ? (
          <UI.Notice
            tone="accent"
            icon="CircleAlert"
            title={p.disabledReason}
          />
        ) : null}
      </UI.Stack>
    </UI.Dialog>
  );
}

function LightningInvoiceConfirm({
  balanceAfterMelt,
  c,
  quote,
}: {
  readonly balanceAfterMelt: number;
  readonly c: LightningInvoicePreview;
  readonly quote: Conf.LightningInvoiceQuoteState["outcome"] | null;
}) {
  const { t } = useTranslation();
  const exact = useExactAmount();
  const commands = useWalletCommands();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (c.expiresAtSec === null) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [c.expiresAtSec]);
  const expires = remainingLifetime(
    c.expiresAtSec === null ? null : c.expiresAtSec - nowMs / 1000,
  );
  const insufficient =
    (c.amountSat !== null && c.amountSat > balanceAfterMelt) ||
    (quote !== null && quote !== "pending" && quote._tag === "Insufficient");
  const fee =
    quote === "pending"
      ? t("payFeeEstimating")
      : quote && quote._tag === "Quoted"
        ? t("paymentRequestFees").replace("{fee}", exact(quote.fee))
        : quote && (quote._tag === "Failed" || quote._tag === "NetworkError")
          ? t("mintMoveEstimateFailed")
          : null;
  return (
    <ConfirmDialog
      testID="lightning-invoice-confirm"
      amountSat={c.amountSat}
      label={t("pay")}
      confirmLabel={t("paySend")}
      description={c.description}
      unknownAmountLabel={t("lightningInvoiceConfirmUnknownAmount")}
      busy={useAtomValue(walletOpRunningAtom)}
      disabled={insufficient || commands === null}
      disabledReason={insufficient ? t("payInsufficient") : undefined}
      onClose={() => commands?.().closeLightningInvoiceConfirmation()}
      onConfirm={async () => {
        await commands?.().confirmLightningInvoicePayment();
      }}
      meta={
        <UI.Stack alignItems="center" gap="$xxs">
          {expires ? <Caption>{expires}</Caption> : null}
          {fee ? <Caption>{fee}</Caption> : null}
        </UI.Stack>
      }
    />
  );
}

function CashuPaymentRequestConfirm({
  c,
}: {
  readonly c: Conf.PendingCashuPaymentRequest;
}) {
  const { t } = useTranslation();
  const exact = useExactAmount();
  const commands = useWalletCommands();
  const [amountText, setAmountText] = useState("");
  const { quote, request } = c;
  const postUrl =
    request.preferredTransport === "post" ? request.transportPostUrl : null;
  const recipient =
    postUrl !== null
      ? (hostOf(postUrl) ?? postUrl)
      : c.recipientName ||
        (request.transportPubkeyHex !== null
          ? formatShortNpub(encodeNpub(request.transportPubkeyHex))
          : null);
  const mint =
    quote === null
      ? null
      : formatMintHost(quote._tag === "Direct" ? quote.mint : quote.targetMint);
  const entered = Number.parseInt(amountText, 10);
  const valid = Number.isFinite(entered) && entered > 0;
  const insufficient =
    quote === null && valid && entered === c.insufficientAmount;
  const captions = [
    recipient &&
      t("paymentRequestConfirmRecipient").replace("{recipient}", recipient),
    mint && t("paymentRequestConfirmMint").replace("{mint}", mint),
    quote &&
      quote.fee > 0 &&
      t("paymentRequestFees").replace("{fee}", exact(quote.fee)),
    quote &&
      quote.fee > 0 &&
      t("paymentRequestMaxTotal").replace(
        "{total}",
        exact(quote.amount + quote.fee),
      ),
  ].filter((x): x is string => Boolean(x));
  const warnings: Array<[tone: "accent" | "danger", title: string]> = [];
  if (quote?._tag === "Lightning" && quote.addsMint && mint)
    warnings.push([
      "accent",
      t("paymentRequestAddMint").replace("{mint}", mint),
    ]);
  if ((postUrl !== null ? c.chat !== null : c.recipientDiffers) && recipient)
    warnings.push([
      "danger",
      t("paymentRequestOtherRecipient").replace("{recipient}", recipient),
    ]);
  if ((postUrl ?? "").toLowerCase().startsWith("http://"))
    warnings.push(["danger", t("paymentRequestInsecureTransportWarning")]);
  return (
    <ConfirmDialog
      testID="payment-request-confirm"
      amountSat={quote ? quote.amount : null}
      unknownAmountLabel={t("paymentRequestEnterAmount")}
      label={t("paymentRequestConfirmTitle")}
      confirmLabel={quote ? t("paySend") : t("continue")}
      description={c.summary ?? request.description}
      busy={useAtomValue(walletOpRunningAtom)}
      disabled={
        commands === null || (quote === null && (!valid || insufficient))
      }
      disabledReason={insufficient ? t("payInsufficient") : undefined}
      onClose={() => commands?.().closeCashuPaymentRequestConfirmation()}
      onConfirm={async () => {
        if (quote === null)
          await commands?.().enterCashuPaymentRequestAmount(entered);
        else await commands?.().confirmCashuPaymentRequest();
      }}
      meta={
        <UI.Stack alignItems="center" gap="$xxs">
          {quote === null ? (
            <UI.TextField
              label={t("payAmount")}
              inputMode="numeric"
              trailing="sat"
              testID="payment-request-amount"
              value={amountText}
              onChangeText={(v) => setAmountText(v.replace(/\D/g, ""))}
            />
          ) : null}
          {captions.map((line, i) => (
            <Caption key={i}>{line}</Caption>
          ))}
          {warnings.map(([tone, title], i) => (
            <UI.Notice key={i} tone={tone} title={title} />
          ))}
        </UI.Stack>
      }
    />
  );
}

function LnurlWithdrawConfirm({ c }: { readonly c: LnurlWithdrawPreview }) {
  const { t } = useTranslation();
  const commands = useWalletCommands();
  return (
    <ConfirmDialog
      testID="lnurl-withdraw-confirm"
      amountSat={c.amountSat}
      label={t("walletReceive")}
      confirmLabel={t("walletReceive")}
      description={c.description ?? c.target}
      meta={
        c.minAmountSat !== c.maxAmountSat ? (
          <Caption>{t("lnurlWithdrawVariableAmount")}</Caption>
        ) : null
      }
      busy={useAtomValue(Conf.lnurlWithdrawBusyAtom)}
      disabled={commands === null}
      onClose={() => commands?.().closeLnurlWithdrawConfirmation()}
      onConfirm={async () => {
        await commands?.().confirmLnurlWithdraw();
      }}
    />
  );
}

function MintMoveConfirm({ offer }: { readonly offer: MintMoveOffer }) {
  const { t } = useTranslation();
  const setOffer = useAtomSet(mintMoveOfferAtom);
  const { moveConfirmedMintFunds } = useMoveMintFunds();
  const replanRef = useLatest(useReplanMintMoveOffer());
  const { move, paymentSat } = offer;
  return (
    <ConfirmDialog
      testID="mint-move-offer"
      amountSat={move.sourceBalance}
      busy={useAtomValue(walletOpRunningAtom)}
      label={t("cashuPaymentMeltTitle")}
      confirmLabel={t("cashuPaymentMeltConfirm")}
      description={t("cashuPaymentMeltBody")
        .replace("{fromMint}", formatMintHost(move.sourceMint))
        .replace("{toMint}", formatMintHost(move.targetMint))}
      onClose={() => setOffer(null)}
      onConfirm={async () => {
        const res = await moveConfirmedMintFunds(move);
        if (res._tag === "Changed")
          await replanRef.current(res.balances, paymentSat);
        else setOffer(null);
      }}
    />
  );
}

function SaveContactPrompt({
  amountSat,
  lnAddress,
  onClose,
}: {
  readonly amountSat: number;
  readonly lnAddress: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const setPrefill = useAtomSet(contactNewPrefillAtom);
  const a = useDisplayAmounts().formatDisplayedAmountParts(amountSat);
  return (
    <UI.Dialog
      open
      testID="save-contact-prompt"
      onOpenChange={(open) => !open && onClose()}
      title={t("saveContactPromptTitle")}
      description={t("saveContactPromptBody")
        .replace("{amount}", `${a.approxPrefix}${a.amountText}`)
        .replace("{unit}", a.unitLabel)
        .replace("{lnAddress}", lnAddress)}
      actions={
        <>
          <UI.Button
            onPress={() => {
              const address = lnAddress.trim();
              setPrefill({
                lnAddress: address,
                npub: parseDefaultLightningAddressNpub(address),
                suggestedName: null,
              });
              push({ kind: "contactNew" });
              onClose();
            }}
          >
            {t("saveContactPromptSave")}
          </UI.Button>
          <UI.Button variant="secondary" onPress={onClose}>
            {t("saveContactPromptSkip")}
          </UI.Button>
        </>
      }
    />
  );
}

export function WalletOverlays() {
  const paidShowing = useAtomValue(paidOverlayAtom) !== null;
  const mintMoveOffer = useAtomValue(mintMoveOfferAtom);
  const pendingInvoice = useAtomValue(Conf.pendingLightningInvoiceAtom);
  const pendingRequest = useAtomValue(Conf.pendingCashuPaymentRequestAtom);
  const invoiceQuote = useAtomValue(Conf.lightningInvoiceQuoteAtom);
  const pendingWithdraw = useAtomValue(Conf.pendingLnurlWithdrawAtom);
  const pendingSiteLogin = useAtomValue(Conf.pendingSiteLoginAtom);
  const pendingLnurlAuth = useAtomValue(Conf.pendingLnurlAuthAtom);
  const [saveContact, setSaveContact] = useAtom(Conf.postPaySaveContactAtom);
  const balance = useLoadedBalance();
  if (paidShowing) return null;
  if (pendingInvoice && balance !== null)
    return (
      <LightningInvoiceConfirm
        balanceAfterMelt={balance.cashuBalanceAfterMelt}
        c={pendingInvoice}
        quote={
          invoiceQuote?.invoice === pendingInvoice.invoice
            ? invoiceQuote.outcome
            : null
        }
      />
    );
  if (pendingRequest) return <CashuPaymentRequestConfirm c={pendingRequest} />;
  if (pendingWithdraw) return <LnurlWithdrawConfirm c={pendingWithdraw} />;
  if (mintMoveOffer) return <MintMoveConfirm offer={mintMoveOffer} />;
  if (pendingSiteLogin || pendingLnurlAuth) return <LoginOverlay />;
  if (saveContact)
    return (
      <SaveContactPrompt
        amountSat={saveContact.amountSat}
        lnAddress={saveContact.lnAddress}
        onClose={() => setSaveContact(null)}
      />
    );
  return null;
}
