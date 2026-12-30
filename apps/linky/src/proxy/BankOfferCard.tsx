import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { RepayButton } from "./RepayButton";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import {
  bankPaymentOfferStatusTones,
  formatRemainingTime,
  getBankPaymentOfferStatusLabel,
  getUnmatchedBankPaymentOfferStatus,
} from "@linky-fit/linky-core/lib/bankPaymentOfferLabels";
import type { BankPaymentOfferPeerNotice } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import {
  bankPaymentOfferExpiresAtSec,
  hasBankPaymentOfferTimedPhase,
  isTerminalBankPaymentOfferStatus,
  type BankOfferStatus,
  type BankPaymentOfferInfo,
} from "@linky-fit/proxy-payment";
import { Amount, Button, Pill, Row, Stack, Text } from "@linky-fit/ui";
import { useEffect, useState } from "react";

const descriptionKey = (
  status: BankOfferStatus,
  isOut: boolean,
): I18nKey | null => {
  switch (status) {
    case "accepted":
      return isOut
        ? "bankPaymentOfferDescriptionAccepted"
        : "bankPaymentOfferDescriptionAcceptedIncoming";
    case "accepted_by_other":
      return "bankPaymentOfferAcceptedByOther";
    case "bank_paid":
      return isOut
        ? "bankPaymentOfferDescriptionBankPaid"
        : "bankPaymentOfferDescriptionBankPaidIncoming";
    case "declined":
      return "bankPaymentOfferDescriptionDeclined";
    case "offered":
      return "bankPaymentOfferDescriptionOffered";
    case "bank_details_sent":
    case "canceled":
    case "settled":
      return null;
  }
};

/** Seconds since the epoch, ticking every second while `ticking`. */
const useNowSec = (ticking: boolean) => {
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(
      () => setNowSec(Math.floor(Date.now() / 1000)),
      1_000,
    );
    return () => clearInterval(id);
  }, [ticking]);
  return nowSec;
};

export interface BankOfferCardProps {
  readonly info: BankPaymentOfferInfo;
  readonly isOut: boolean;
  readonly createdAtSec: number;
  readonly peerNotice: BankPaymentOfferPeerNotice | null;
  /** Saved contacts' offers open their screen; an unknown sender's do not. */
  readonly canOpenDetails: boolean;
  readonly canSettle: boolean;
  readonly settleDisabled: boolean;
  readonly formatDisplayedAmountText: (amountSat: number) => string;
  readonly t: Translate;
  readonly onOpenDetails: () => void;
  readonly onSettle: () => Promise<void>;
}

/** A proxy payment offer in its conversation: amount, status, the phase's countdown, and its actions. */
export function BankOfferCard({
  info,
  isOut,
  createdAtSec,
  peerNotice,
  canOpenDetails,
  canSettle,
  settleDisabled,
  formatDisplayedAmountText,
  t,
  onOpenDetails,
  onSettle,
}: BankOfferCardProps) {
  const { displayCurrency } = useDisplayAmounts();
  const timed = hasBankPaymentOfferTimedPhase(info.status);
  const nowSec = useNowSec(timed);
  const unmatched = getUnmatchedBankPaymentOfferStatus(info);
  const status = unmatched ?? info.status;
  const amountText = info.amountSat
    ? formatDisplayedAmountText(info.amountSat)
    : info.amountText;
  const description = descriptionKey(status, isOut);
  const expires = bankPaymentOfferExpiresAtSec(info, createdAtSec);
  const remainingSec = expires === null ? null : expires - nowSec;
  const notice =
    peerNotice === "accepted_by_other"
      ? t("bankPaymentOfferAcceptedByOther")
      : peerNotice === "backup_recipient"
        ? t("bankPaymentOfferBackupRecipient")
        : "";
  return (
    <Stack
      testID="chat-bank-payment-offer-card"
      data-status={status}
      gap="$sm"
      minWidth="$qr"
    >
      <Row justifyContent="space-between" gap="$sm">
        <Text eyebrow>{t("bankPaymentOfferTitle")}</Text>
        <Pill
          size="sm"
          label={getBankPaymentOfferStatusLabel(status, !isOut, t)}
          tone={bankPaymentOfferStatusTones[status]}
        />
      </Row>
      {unmatched ? null : <Amount size="md" value={amountText} />}
      {displayCurrency !== "hidden" && !unmatched && info.currency !== null ? (
        <Row>
          <Pill
            size="sm"
            label={info.amountText}
            testID="chat-bank-payment-offer-currency"
          />
        </Row>
      ) : null}
      {description ? (
        <Text variant="caption" color="$colorMuted">
          {t(description).replace("{amount}", amountText)}
        </Text>
      ) : null}
      {notice ? (
        <Text variant="caption" color="$colorMuted">
          {notice}
        </Text>
      ) : null}
      {remainingSec === null ? null : (
        <Text variant="caption" bold color="$colorSubtle">
          {formatRemainingTime(remainingSec, t)}
        </Text>
      )}
      {canOpenDetails &&
      (!isTerminalBankPaymentOfferStatus(info.status) ||
        (info.status === "canceled" && info.spdPayload)) ? (
        // Stacked, as a bubble is too narrow on phones for two labelled buttons side by side.
        <Stack gap="$sm">
          <Button
            icon="Info"
            variant={canSettle ? "secondary" : "primary"}
            testID="chat-bank-payment-offer-details"
            onPress={onOpenDetails}
          >
            {t("details")}
          </Button>
          {canSettle ? (
            <RepayButton
              key={info.offerId}
              amountSat={info.amountSat ?? null}
              disabled={settleDisabled}
              testID="chat-bank-payment-offer-settle"
              onPay={onSettle}
            />
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
}
