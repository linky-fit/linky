import type { LightningInvoicePreview } from "@linky-fit/linkshu";
import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { parseDefaultLightningAddressNpub } from "@linky-fit/linky-core/lib/derivedProfile";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactNewPrefillAtom } from "@linky-fit/linky-core/state/contacts/contactForm";
import {
  lightningInvoiceQuoteAtom,
  pendingLightningInvoiceAtom,
  postPaySaveContactAtom,
  type LightningInvoiceQuoteState,
} from "@linky-fit/linky-core/state/shell/confirmations";
import { paidOverlayAtom } from "@linky-fit/linky-core/state/shell/paidOverlay";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useMoveMintFunds } from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import { makeExactAmountText } from "@linky-fit/linky-core/utils/exactAmountText";
import { formatMintHost } from "@linky-fit/linky-core/utils/mint";
import { Button, Dialog, Notice, Stack, Text } from "@linky-fit/ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";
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
  readonly confirmation: LightningInvoicePreview;
  /** The fee estimate for `confirmation`; null before it was asked for. */
  readonly quote: LightningInvoiceQuoteState["outcome"] | null;
}) {
  const { lang, t } = useTranslation();
  const { displayCurrency, fiatRates, formatDisplayedAmountText } =
    useDisplayAmounts();
  const exact = useMemo(
    () =>
      makeExactAmountText({
        displayCurrency,
        fiatRates,
        formatDisplayedAmountText,
        lang,
      }).exact,
    [displayCurrency, fiatRates, formatDisplayedAmountText, lang],
  );
  const commands = useWalletCommands();
  const busy = useAtomValue(walletOpRunningAtom);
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
  const unpriced =
    confirmation.amountSat !== null &&
    (quote === null || quote === "pending" || quote._tag !== "Quoted");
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
        </Stack>
      }
      unknownAmountLabel={t("lightningInvoiceConfirmUnknownAmount")}
      busy={busy}
      disabled={insufficient || unpriced || commands === null}
      disabledReason={insufficient ? t("payInsufficient") : undefined}
      onClose={() => commands?.().closeLightningInvoiceConfirmation()}
      onConfirm={async () => {
        await commands?.().confirmLightningInvoicePayment();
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
      amountSat={move.sourceBalance}
      busy={busy}
      label={t("cashuPaymentMeltTitle")}
      unknownAmountLabel={t("cashuPaymentMeltTitle")}
      confirmLabel={t("cashuPaymentMeltConfirm")}
      cancelLabel={t("payCancel")}
      description={t("cashuPaymentMeltBody")
        .replace("{fromMint}", formatMintHost(move.sourceMint))
        .replace("{toMint}", formatMintHost(move.targetMint))}
      onClose={() => setOffer(null)}
      onConfirm={async () => {
        const result = await moveConfirmedMintFunds(move);
        if (result._tag === "Changed")
          await replanRef.current(result.balances, paymentSat);
        else setOffer(null);
      }}
    />
  );
}

export function WalletOverlays() {
  const paidShowing = useAtomValue(paidOverlayAtom) !== null;
  const mintMoveOffer = useAtomValue(mintMoveOfferAtom);
  const pendingInvoice = useAtomValue(pendingLightningInvoiceAtom);
  const invoiceQuote = useAtomValue(lightningInvoiceQuoteAtom);
  const [saveContact, setSaveContact] = useAtom(postPaySaveContactAtom);
  const balance = useLoadedBalance();
  if (paidShowing) return null;
  if (pendingInvoice && balance !== null)
    return (
      <LightningInvoiceConfirm
        balanceAfterMelt={balance.cashuBalanceAfterMelt}
        confirmation={pendingInvoice}
        quote={
          invoiceQuote?.invoice === pendingInvoice.invoice
            ? invoiceQuote.outcome
            : null
        }
      />
    );
  if (mintMoveOffer) return <MintMoveConfirm offer={mintMoveOffer} />;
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
