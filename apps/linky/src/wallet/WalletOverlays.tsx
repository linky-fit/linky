import { ReportWarning } from "../contacts/Moderation";
import {
  currentPayments,
  untrustedReceiptsAtom,
} from "@linky-fit/linky-core/state/wallet/untrustedReceipts";
import { reviewTokenAtom } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { ReceiveReview } from "./mints/ReceiveReview";

import type { LnurlWithdrawPreview } from "@linky-fit/linkshu";
import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { parseDefaultLightningAddressNpub } from "@linky-fit/linky-core/lib/derivedProfile";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactNewPrefillAtom } from "@linky-fit/linky-core/state/contacts/contactForm";
import {
  lightningInvoiceQuoteAtom,
  lnurlWithdrawBusyAtom,
  pendingCashuPaymentRequestAtom,
  pendingLightningInvoiceAtom,
  pendingLnurlAuthAtom,
  pendingLnurlWithdrawAtom,
  pendingSiteLoginAtom,
  postPaySaveContactAtom,
  type LightningInvoiceQuoteState,
  type PendingLightningInvoice,
  type PendingCashuPaymentRequest,
} from "@linky-fit/linky-core/state/shell/confirmations";
import { signerPromptsAtom } from "@linky-fit/linky-core/state/connectedApps/prompts";
import { appConnectionRequestAtom } from "@linky-fit/linky-core/state/connectedApps/server";
import { paidOverlayAtom } from "@linky-fit/linky-core/state/shell/paidOverlay";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useMoveMintFunds } from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import { useWalletWhole } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { makeExactAmountText } from "@linky-fit/linky-core/utils/exactAmountText";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { formatMintHost } from "@linky-fit/linky-core/utils/mint";
import { encodeNpub } from "@linky-fit/linkstr";
import { Button, Dialog, Notice, Stack, Text, TextField } from "@linky-fit/ui";
import { useMemo, useState, type ReactNode } from "react";
import { ConnectAppDialog } from "../login/ConnectAppDialog";
import { LoginOverlay } from "../login/LoginOverlays";
import { SignerPromptDialog } from "../login/SignerPromptDialog";
import { useNavigate } from "../navigation/navigate";
import { PaymentMintPicker } from "./PaymentMint";
import { DisplayAmount } from "./DisplayAmount";
import { useLoadedBalance } from "./useBalance";
import {
  mintMoveOfferAtom,
  useReplanMintMoveOffer,
  type MintMoveOffer,
} from "./useMintMoveOffer";
import { useInvoiceExpiry } from "./useInvoiceExpiry";
import { useSingleFlight } from "./useSingleFlight";
import { useWalletCommands } from "./useWalletCommands";

/** An invoice with more time left than this expires nobody's attention; the countdown shows under it. */
const EXPIRY_SHOWN_UNDER_SEC = 5 * 60;

const remainingLifetime = (remainingSec: number | null): string | null => {
  if (remainingSec === null || remainingSec >= EXPIRY_SHOWN_UNDER_SEC)
    return null;
  const minutes = Math.floor(remainingSec / 60);
  const seconds = remainingSec % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
};

const Caption = ({ children }: { readonly children: ReactNode }) => (
  <Text variant="caption" bold color="$colorMuted" textAlign="center">
    {children}
  </Text>
);

/**
 * The dialog every payment confirms in. Confirm runs once at a time, so a
 * double tap or a press while the wallet works moves money once.
 */
function PaymentConfirmDialog({
  amountSat,
  busy,
  cancelLabel,
  confirmLabel,
  description,
  disabledReason,
  disabled = false,
  label,
  meta,
  note,
  onClose,
  onConfirm,
  testID,
  unknownAmountLabel,
}: {
  readonly amountSat: number | null;
  readonly busy: boolean;
  readonly cancelLabel: string;
  readonly confirmLabel: string;
  readonly description: string | null;
  readonly disabledReason?: string | undefined;
  readonly disabled?: boolean;
  readonly label: string;
  readonly meta?: ReactNode;
  /** Text of the payee's, last so a long one hides nothing Linky says. */
  readonly note?: string | null;
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
  readonly testID: string;
  readonly unknownAmountLabel: string;
}) {
  const { t } = useTranslation();
  const confirm = useSingleFlight(onConfirm);
  const working = busy || confirm.busy;
  const walletOpRunning = useAtomValue(walletOpRunningAtom);
  const notice = disabled
    ? disabledReason
    : walletOpRunning && busy && !confirm.busy
      ? t("walletBusy")
      : undefined;
  return (
    <Dialog
      open
      testID={testID}
      onOpenChange={(open) => {
        if (!open && !working) onClose();
      }}
      title={label}
      hideTitle
      actions={
        <>
          <Button
            loading={working}
            disabled={disabled || working}
            tooltip={notice}
            testID="payment-confirm"
            onPress={() => void confirm.run()}
          >
            {confirmLabel}
          </Button>
          <Button variant="secondary" disabled={working} onPress={onClose}>
            {cancelLabel}
          </Button>
        </>
      }
    >
      <Stack alignItems="center" gap="$sm" paddingBottom="$lg">
        {amountSat === null ? (
          <Text variant="heading" color="$color" textAlign="center">
            {unknownAmountLabel}
          </Text>
        ) : (
          <DisplayAmount amount={amountSat} accessibilityLabel={label} />
        )}
        {description ? <Caption>{description}</Caption> : null}
        {meta}
        {notice ? (
          <Notice tone="accent" icon="CircleAlert" title={notice} />
        ) : null}
        {note ? <Text textAlign="center">{note}</Text> : null}
      </Stack>
    </Dialog>
  );
}

function LightningInvoiceConfirm({
  balanceAfterMelt,
  confirmation,
  quote,
}: {
  /** Null until the wallet was read, which a restore delays; nothing is confirmed before. */
  readonly balanceAfterMelt: number | null;
  readonly confirmation: PendingLightningInvoice;
  /** The fee estimate for `confirmation`; null before it was asked for. */
  readonly quote: LightningInvoiceQuoteState["outcome"] | null;
}) {
  const { t } = useTranslation();
  const exact = useExactAmount();
  const commands = useWalletCommands();
  const busy = useAtomValue(walletOpRunningAtom);
  const setPending = useAtomSet(pendingLightningInvoiceAtom);
  const whole = useWalletWhole();
  const { expired, remainingSec } = useInvoiceExpiry(confirmation.expiresAtSec);
  const expires = expired ? null : remainingLifetime(remainingSec);
  const insufficient =
    (confirmation.amountSat !== null &&
      balanceAfterMelt !== null &&
      confirmation.amountSat > balanceAfterMelt) ||
    (quote !== null && quote !== "pending" && quote._tag === "Insufficient");
  const blockedReason = expired
    ? t("lightningInvoiceExpired")
    : insufficient
      ? t(whole ? "payInsufficient" : "walletStillRestoring")
      : undefined;
  const fee =
    quote === null || expired
      ? null
      : quote === "pending"
        ? t("payFeeEstimating")
        : quote._tag === "Quoted"
          ? t("paymentRequestFees").replace("{fee}", exact(quote.fee))
          : quote._tag === "Failed" || quote._tag === "NetworkError"
            ? t("mintMoveEstimateFailed")
            : null;
  return (
    <PaymentConfirmDialog
      testID="lightning-invoice-confirm"
      amountSat={confirmation.amountSat}
      label={t("pay")}
      confirmLabel={t("paySend")}
      cancelLabel={t("payCancel")}
      description={confirmation.description}
      meta={
        <Stack alignItems="center" gap="$xxs">
          {expires ? <Caption>{expires}</Caption> : null}
          {fee ? <Caption>{fee}</Caption> : null}
          <PaymentMintPicker
            sourceMint={confirmation.sourceMint}
            onSelect={(sourceMint) =>
              setPending((current) =>
                current === confirmation ? { ...current, sourceMint } : current,
              )
            }
          />
        </Stack>
      }
      unknownAmountLabel={t("lightningInvoiceConfirmUnknownAmount")}
      busy={busy}
      disabled={
        blockedReason !== undefined ||
        commands === null ||
        balanceAfterMelt === null
      }
      disabledReason={blockedReason}
      onClose={() => commands?.().closeLightningInvoiceConfirmation()}
      onConfirm={async () => {
        await commands?.().confirmLightningInvoicePayment();
      }}
    />
  );
}

/** An LNURL-withdraw to receive into the default mint; a service offering a range gets its maximum. */
function LnurlWithdrawConfirm({
  confirmation,
}: {
  readonly confirmation: LnurlWithdrawPreview;
}) {
  const { t } = useTranslation();
  const commands = useWalletCommands();
  const busy = useAtomValue(lnurlWithdrawBusyAtom);
  return (
    <PaymentConfirmDialog
      testID="lnurl-withdraw-confirm"
      amountSat={confirmation.amountSat}
      label={t("walletReceive")}
      confirmLabel={t("walletReceive")}
      cancelLabel={t("payCancel")}
      description={confirmation.description ?? confirmation.target}
      meta={
        confirmation.minAmountSat !== confirmation.maxAmountSat ? (
          <Caption>{t("lnurlWithdrawVariableAmount")}</Caption>
        ) : null
      }
      unknownAmountLabel={t("walletReceive")}
      busy={busy}
      disabled={commands === null}
      onClose={() => commands?.().closeLnurlWithdrawConfirmation()}
      onConfirm={async () => {
        await commands?.().confirmLnurlWithdraw();
      }}
    />
  );
}

const hostOf = (rawUrl: string): string | null => {
  try {
    return new URL(rawUrl).host || null;
  } catch {
    return null;
  }
};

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

/**
 * A NUT-18 payment request held for review: its amount (or a field for it),
 * where the proofs go, the most it can cost, a move to a mint the recipient
 * accepts, and warnings for a destination other than the conversation's
 * contact and a plain-HTTP one.
 */
function CashuPaymentRequestConfirm({
  confirmation,
}: {
  readonly confirmation: PendingCashuPaymentRequest;
}) {
  const { t } = useTranslation();
  const exact = useExactAmount();
  const commands = useWalletCommands();
  const busy = useAtomValue(walletOpRunningAtom);
  const [amountText, setAmountText] = useState("");
  const {
    insufficientAmount,
    pricingFailed,
    quote,
    recipientDiffers,
    recipientName,
    request,
    summary,
  } = confirmation;
  const note = summary ?? request.description;
  // The wallet sends the proofs over the request's first usable transport.
  const postUrl =
    request.preferredTransport === "post" ? request.transportPostUrl : null;
  const recipient =
    postUrl !== null
      ? (hostOf(postUrl) ?? postUrl)
      : recipientName ||
        (request.transportPubkeyHex !== null
          ? formatShortNpub(encodeNpub(request.transportPubkeyHex))
          : null);
  const insecureTransport = (postUrl ?? "").toLowerCase().startsWith("http://");
  const close = () => commands?.().closeCashuPaymentRequestConfirmation();

  const details = (
    <Stack alignSelf="stretch" gap="$sm">
      {recipient ? (
        <Text bold textAlign="center">
          {t("paymentRequestConfirmRecipient").replace(
            "{recipient}",
            recipient,
          )}
        </Text>
      ) : null}
      {quote === null && request.amount === null ? (
        <TextField
          label={t("payAmount")}
          inputMode="numeric"
          trailing="sat"
          testID="payment-request-amount"
          value={amountText}
          onChangeText={(text) => setAmountText(text.replace(/\D/g, ""))}
        />
      ) : null}
      {pricingFailed ? (
        <Notice tone="danger" title={t("paymentRequestPricingFailed")} />
      ) : null}
      {quote !== null && quote.fee > 0 ? (
        <Text variant="label" textAlign="center">
          {t("paymentRequestMaxTotal")
            .replace("{total}", exact(quote.amount + quote.fee))
            .replace("{fee}", exact(quote.fee))}
        </Text>
      ) : null}
      {postUrl === null && request.transportPubkeyHex ? (
        <ReportWarning peer={request.transportPubkeyHex} onBlock={close} />
      ) : null}
      {quote?._tag === "Lightning" ? (
        <Notice
          tone="accent"
          icon="CircleAlert"
          title={t("paymentRequestMintMoveTitle").replace(
            "{mint}",
            formatMintHost(quote.targetMint),
          )}
          description={t(
            quote.addsMint
              ? "paymentRequestMintMoveAddsMint"
              : "paymentRequestMintMove",
          ).replace("{source}", formatMintHost(quote.sourceMint))}
        />
      ) : null}
      {recipientDiffers && recipient ? (
        <Notice
          tone="danger"
          title={t("paymentRequestOtherRecipient").replace(
            "{recipient}",
            recipient,
          )}
        />
      ) : null}
      {insecureTransport ? (
        <Notice
          tone="danger"
          title={t("paymentRequestInsecureTransportWarning")}
        />
      ) : null}
    </Stack>
  );

  if (quote === null) {
    const enteredAmount = request.amount ?? Number.parseInt(amountText, 10);
    const validAmount = Number.isFinite(enteredAmount) && enteredAmount > 0;
    const insufficient = validAmount && enteredAmount === insufficientAmount;
    return (
      <PaymentConfirmDialog
        testID="payment-request-confirm"
        amountSat={request.amount}
        unknownAmountLabel={t("paymentRequestEnterAmount")}
        label={t("paymentRequestConfirmTitle")}
        confirmLabel={
          // A request with its own amount is unpriced only after a network error.
          pricingFailed || request.amount !== null
            ? t("paymentRequestPriceAgain")
            : t("continue")
        }
        cancelLabel={t("payCancel")}
        description={null}
        meta={details}
        note={note}
        busy={busy}
        disabled={!validAmount || insufficient || commands === null}
        disabledReason={insufficient ? t("payInsufficient") : undefined}
        onClose={close}
        onConfirm={async () => {
          await commands?.().enterCashuPaymentRequestAmount(enteredAmount);
        }}
      />
    );
  }
  return (
    <PaymentConfirmDialog
      testID="payment-request-confirm"
      amountSat={quote.amount}
      unknownAmountLabel={t("paymentRequestEnterAmount")}
      label={t("paymentRequestConfirmTitle")}
      confirmLabel={t("paySend")}
      cancelLabel={t("payCancel")}
      description={null}
      meta={details}
      note={note}
      busy={busy}
      disabled={commands === null}
      onClose={close}
      onConfirm={async () => {
        await commands?.().confirmCashuPaymentRequest();
      }}
    />
  );
}

/** After paying a lightning address that is no contact: offers to save it as one. */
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
  const { formatDisplayedAmountParts } = useDisplayAmounts();
  const { push } = useNavigate();
  const setPrefill = useAtomSet(contactNewPrefillAtom);
  const amount = formatDisplayedAmountParts(amountSat);
  return (
    <Dialog
      open
      testID="save-contact-prompt"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("saveContactPromptTitle")}
      description={t("saveContactPromptBody")
        .replace("{amount}", `${amount.approxPrefix}${amount.amountText}`)
        .replace("{unit}", amount.unitLabel)
        .replace("{lnAddress}", lnAddress)}
      actions={
        <>
          <Button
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
          </Button>
          <Button variant="secondary" onPress={onClose}>
            {t("saveContactPromptSkip")}
          </Button>
        </>
      }
    />
  );
}

/**
 * The confirmations the wallet's flows raise, one at a time and never over
 * the paid banner: a scanned or typed invoice above the auto-pay limit and
 * saving a paid address.
 */
/**
 * Asks to move all of the largest other mint into the default mint, naming
 * both; confirm moves exactly that pair and balance, or nothing and plans
 * again from the balances and the payment when they changed since.
 */
function MintMoveConfirm({ offer }: { readonly offer: MintMoveOffer }) {
  const { t } = useTranslation();
  const setOffer = useAtomSet(mintMoveOfferAtom);
  const busy = useAtomValue(walletOpRunningAtom);
  const { moveConfirmedMintFunds } = useMoveMintFunds();
  const replanRef = useLatest(useReplanMintMoveOffer());
  const { move, paymentSat } = offer;
  return (
    <PaymentConfirmDialog
      testID="mint-move-offer"
      amountSat={move.amountSat ?? move.sourceBalance}
      busy={busy}
      label={t("cashuPaymentMeltTitle")}
      unknownAmountLabel={t("cashuPaymentMeltTitle")}
      confirmLabel={t("cashuPaymentMeltConfirm")}
      cancelLabel={t("payCancel")}
      description={
        move.amountSat !== undefined
          ? t("peerMoveBody")
              .replace("{fromMint}", move.sourceMint)
              .replace("{toMint}", move.targetMint)
              .replace("{fee}", String(move.maxFromSource - move.amountSat))
          : t("cashuPaymentMeltBody")
              .replace("{fromMint}", formatMintHost(move.sourceMint))
              .replace("{toMint}", formatMintHost(move.targetMint))
      }
      onClose={() => setOffer(null)}
      onConfirm={async () => {
        const result = await moveConfirmedMintFunds(move);
        if (result._tag === "Changed" && move.amountSat === undefined)
          await replanRef.current(result.balances, paymentSat);
        else setOffer(null);
      }}
    />
  );
}

export function WalletOverlays() {
  const [review, setReview] = useAtom(reviewTokenAtom);
  const { receipts, otherFunds, dismissed } = useAtomValue(
    untrustedReceiptsAtom,
  );
  const payments = useMemo(
    () =>
      review &&
      currentPayments(review, {
        waiting: [...receipts, ...otherFunds],
        dismissed,
      }),
    [review, receipts, otherFunds, dismissed],
  );
  if (review && payments)
    return (
      <ReceiveReview
        key={"payments" in review ? review.mint : (review.id ?? review.mint)}
        mint={review.mint}
        payments={payments}
        close={() => setReview(null)}
      />
    );
  return <PaymentOverlays />;
}

function PaymentOverlays() {
  const paidShowing = useAtomValue(paidOverlayAtom) !== null;
  const mintMoveOffer = useAtomValue(mintMoveOfferAtom);
  const pendingInvoice = useAtomValue(pendingLightningInvoiceAtom);
  const pendingRequest = useAtomValue(pendingCashuPaymentRequestAtom);
  const invoiceQuote = useAtomValue(lightningInvoiceQuoteAtom);
  const pendingWithdraw = useAtomValue(pendingLnurlWithdrawAtom);
  const pendingSiteLogin = useAtomValue(pendingSiteLoginAtom);
  const pendingLnurlAuth = useAtomValue(pendingLnurlAuthAtom);
  const appConnection = useAtomValue(appConnectionRequestAtom);
  const [signerPrompt] = useAtomValue(signerPromptsAtom);
  const [saveContact, setSaveContact] = useAtom(postPaySaveContactAtom);
  const balance = useLoadedBalance(pendingInvoice?.sourceMint);
  if (paidShowing) return null;
  if (pendingInvoice)
    return (
      <LightningInvoiceConfirm
        balanceAfterMelt={balance?.cashuBalanceAfterMelt ?? null}
        confirmation={pendingInvoice}
        quote={
          invoiceQuote?.invoice === pendingInvoice.invoice &&
          invoiceQuote.sourceMint === pendingInvoice.sourceMint
            ? invoiceQuote.outcome
            : null
        }
      />
    );
  if (pendingRequest)
    return <CashuPaymentRequestConfirm confirmation={pendingRequest} />;
  if (pendingWithdraw)
    return <LnurlWithdrawConfirm confirmation={pendingWithdraw} />;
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
  // Once approved, the app asks and gives up while its connection dialog is still open.
  if (appConnection && (appConnection.phase === "confirm" || !signerPrompt))
    return <ConnectAppDialog request={appConnection} />;
  if (signerPrompt)
    return <SignerPromptDialog key={signerPrompt.key} prompt={signerPrompt} />;
  return null;
}
