import { ReportWarning } from "../contacts/Moderation";
import { untrustedReceiptsAtom } from "@linky-fit/linky-core/state/wallet/untrustedReceipts";
import { reviewTokenAtom } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { ReceiveReview } from "./mints/ReceiveReview";

import type { MintUrl, LnurlWithdrawPreview } from "@linky-fit/linkshu";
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
import { paidOverlayAtom } from "@linky-fit/linky-core/state/shell/paidOverlay";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useMoveMintFunds } from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import { makeExactAmountText } from "@linky-fit/linky-core/utils/exactAmountText";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { formatMintHost } from "@linky-fit/linky-core/utils/mint";
import { encodeNpub } from "@linky-fit/linkstr";
import { Button, Dialog, Notice, Stack, Text, TextField } from "@linky-fit/ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { LoginOverlay } from "../login/LoginOverlays";
import { useNavigate } from "../navigation/navigate";
import { PaymentMintPicker } from "./PaymentMint";
import { DisplayAmount } from "./DisplayAmount";
import { useLoadedBalance } from "./useBalance";
import {
  mintMoveOfferAtom,
  useReplanMintMoveOffer,
  type MintMoveOffer,
} from "./useMintMoveOffer";
import { useSingleFlight } from "./useSingleFlight";
import { useWalletCommands } from "./useWalletCommands";

/** An invoice with more time left than this expires nobody's attention; the countdown shows under it. */
const EXPIRY_SHOWN_UNDER_SEC = 5 * 60;

const remainingLifetime = (remainingSeconds: number | null): string | null => {
  if (
    remainingSeconds === null ||
    !Number.isFinite(remainingSeconds) ||
    remainingSeconds < 0 ||
    remainingSeconds >= EXPIRY_SHOWN_UNDER_SEC
  )
    return null;
  const total = Math.floor(remainingSeconds);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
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
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
  readonly testID: string;
  readonly unknownAmountLabel: string;
}) {
  const confirm = useSingleFlight(onConfirm);
  const working = busy || confirm.busy;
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
            tooltip={disabledReason}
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
        {disabled && disabledReason ? (
          <Notice tone="accent" icon="CircleAlert" title={disabledReason} />
        ) : null}
      </Stack>
    </Dialog>
  );
}

function LightningInvoiceConfirm({
  balanceAfterMelt,
  confirmation,
  quote,
}: {
  readonly balanceAfterMelt: number;
  readonly confirmation: PendingLightningInvoice;
  /** The fee estimate for `confirmation`; null before it was asked for. */
  readonly quote: LightningInvoiceQuoteState["outcome"] | null;
}) {
  const { t } = useTranslation();
  const exact = useExactAmount();
  const commands = useWalletCommands();
  const busy = useAtomValue(walletOpRunningAtom);
  const setPending = useAtomSet(pendingLightningInvoiceAtom);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (confirmation.expiresAtSec === null) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [confirmation.expiresAtSec]);

  const expires = remainingLifetime(
    confirmation.expiresAtSec === null
      ? null
      : confirmation.expiresAtSec - nowMs / 1000,
  );
  const insufficient =
    (confirmation.amountSat !== null &&
      confirmation.amountSat > balanceAfterMelt) ||
    (quote !== null && quote !== "pending" && quote._tag === "Insufficient");
  const fee =
    quote === null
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
      disabled={insufficient || commands === null}
      disabledReason={insufficient ? t("payInsufficient") : undefined}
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
 * where the proofs go, paying mint and fees, and warnings for a mint it adds,
 * a destination other than the conversation's contact and a plain-HTTP one.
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
  const setPending = useAtomSet(pendingCashuPaymentRequestAtom);
  const reprice = useSingleFlight(async (sourceMint: MintUrl | undefined) => {
    const amount = confirmation.quote?.amount ?? confirmation.request.amount;
    if (amount === null) {
      setPending((current) =>
        current === confirmation
          ? { ...current, sourceMint, insufficientAmount: null }
          : current,
      );
      return;
    }
    await commands?.().enterCashuPaymentRequestAmount(amount, sourceMint);
  });
  const {
    insufficientAmount,
    quote,
    recipientDiffers,
    recipientName,
    request,
    summary,
  } = confirmation;
  const description = summary ?? request.description;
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
  const notTheChatContact =
    postUrl !== null ? confirmation.chat !== null : recipientDiffers;
  const paymentMint =
    quote === null
      ? null
      : formatMintHost(quote._tag === "Direct" ? quote.mint : quote.targetMint);
  const insecureTransport = (postUrl ?? "").toLowerCase().startsWith("http://");
  const close = () => commands?.().closeCashuPaymentRequestConfirmation();

  const meta = (
    <Stack alignItems="center" gap="$xxs">
      {postUrl === null && request.transportPubkeyHex ? (
        <ReportWarning peer={request.transportPubkeyHex} onBlock={close} />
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
      {recipient ? (
        <Caption>
          {t("paymentRequestConfirmRecipient").replace(
            "{recipient}",
            recipient,
          )}
        </Caption>
      ) : null}
      {confirmation.insufficientAmount !== null &&
        confirmation.insufficientAmount ===
          (request.amount ?? Number.parseInt(amountText, 10)) && (
          <Text variant="caption" color="$danger">
            {t("payInsufficient")}
          </Text>
        )}
      {confirmation.onPaid === undefined && (
        <PaymentMintPicker
          sourceMint={confirmation.sourceMint}
          disabled={reprice.busy || commands === null}
          onSelect={(sourceMint) => void reprice.run(sourceMint)}
        />
      )}
      {paymentMint ? (
        <Caption>
          {t("paymentRequestConfirmMint").replace("{mint}", paymentMint)}
        </Caption>
      ) : null}
      {quote !== null && quote.fee > 0 ? (
        <>
          <Caption>
            {t("paymentRequestFees").replace("{fee}", exact(quote.fee))}
          </Caption>
          <Caption>
            {t("paymentRequestMaxTotal").replace(
              "{total}",
              exact(quote.amount + quote.fee),
            )}
          </Caption>
        </>
      ) : null}
      {quote?._tag === "Lightning" && quote.addsMint && paymentMint ? (
        <Notice
          tone="accent"
          title={t("paymentRequestAddMint").replace("{mint}", paymentMint)}
        />
      ) : null}
      {notTheChatContact && recipient ? (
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
        confirmLabel={t("continue")}
        cancelLabel={t("payCancel")}
        description={description}
        meta={meta}
        busy={busy || reprice.busy}
        disabled={!validAmount || insufficient || commands === null}
        disabledReason={insufficient ? t("payInsufficient") : undefined}
        onClose={close}
        onConfirm={async () => {
          await commands?.().enterCashuPaymentRequestAmount(
            enteredAmount,
            confirmation.sourceMint,
          );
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
      description={description}
      meta={meta}
      busy={busy || reprice.busy}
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
  const hidden =
    review &&
    dismissed.some((item) =>
      review.id
        ? item.id === review.id
        : review.proofIds.length > 0 &&
          review.proofIds.every((id) => item.proofIds.includes(id)),
    );
  useEffect(() => {
    if (hidden) setReview(null);
  }, [hidden, setReview]);
  if (review && !hidden) {
    const current = (review.id ? receipts : otherFunds).find((item) =>
      review.id
        ? item.id === review.id
        : item.mint === review.mint &&
          item.proofIds.length === review.proofIds.length &&
          item.proofIds.every((id) => review.proofIds.includes(id)),
    );
    return (
      <ReceiveReview
        key={review.id ?? review.mint}
        item={
          current
            ? { ...current, contactId: current.contactId ?? review.contactId }
            : review
        }
        close={() => setReview(null)}
      />
    );
  }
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
  const [saveContact, setSaveContact] = useAtom(postPaySaveContactAtom);
  const balance = useLoadedBalance(pendingInvoice?.sourceMint);
  if (paidShowing) return null;
  if (pendingInvoice && balance !== null)
    return (
      <LightningInvoiceConfirm
        balanceAfterMelt={balance.cashuBalanceAfterMelt}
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
  return null;
}
