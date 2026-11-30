import {
  Avatar,
  Button,
  Notice,
  OptionTile,
  Row,
  SelectField,
  Stack,
  StatusDot,
  Stepper,
  Text,
  TextField,
  ListRow,
} from "@linky-fit/ui";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import React from "react";
import { useDisplayAmounts, useTranslation } from "../app/hooks/shell";
import { useWalletBalance } from "../app/hooks/wallet/useWalletInventory";
import { canLockAcrossTabs } from "../utils/storage";
import { useFiatRates } from "../app/hooks/useFiatRates";
import {
  BANK_PAYMENT_OFFER_MAX_STAGGER_DELAY_SEC,
  BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC,
  BANK_PAYMENT_OFFER_CURRENCIES,
  BANK_PAYMENT_OFFER_STAGGER_DELAY_STEP_SEC,
  createBlankBankPayment,
  isBankPaymentOfferCurrency,
  type BankPaymentOfferCurrency,
  type BankPaymentOfferOutcome,
  getBankPaymentEditableFieldKeys,
  tryParseBankPayment,
} from "@linky-fit/proxy-payment";
import {
  applyBankPaymentEdits,
  buildSpdRows,
  clampOfferDelaySec,
  createDraftFields,
  fromDateInputValue,
  getFieldLabelKey,
  getInitialOfferContactKeys,
  getOfferContactKey,
  getSpdAmountSat,
  getSpdField,
  OUTCOME_DOTS,
  parseSpdAmount,
  toDateInputValue,
  type BankPaymentEdits,
} from "@linky-fit/linky-core/lib/bankPaymentForm";
import { DisplayAmount } from "../components/DisplayAmount";
import { BankPaymentScreen, InvalidOfferView } from "./BankPaymentOfferViews";
import { navigateTo } from "../hooks/useRouting";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import { formatInteger } from "@linky-fit/linky-core/utils/formatting";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useBankPaymentOfferContacts } from "../app/hooks/contacts/useContactsList";
import { useBankOfferCommands } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";
import { bankOfferDefaultsAtom } from "@linky-fit/linky-core/state/messages/bankOffers";

interface SpdPaymentPageProps {
  cashuBalanceAfterMelt: number;
  initialOfferContactCount: number;
  initialOfferDelaySec: number;
  isEditing: boolean;
  isManualEntry: boolean;
  offerContacts: readonly (ContactRowLike & {
    pictureUrl?: string | null;
    /** How my last offers to this contact went, oldest first. */
    recentBankPaymentOfferOutcomes?: readonly BankPaymentOfferOutcome[];
  })[];
  onRequestReimbursement: (args: {
    amountSat: number | null;
    amountText: string;
    contacts: ContactRowLike[];
    /** The bank transfer's currency code; `amountText` is in the display unit. */
    currency: string;
    singleTabRiskAccepted: boolean;
    spdPayload: string;
    staggerDelaySec: number;
  }) => Promise<{ chatId: string; offerId: string } | null>;
  spdPayload: string;
}

export const SpdPaymentPage: React.FC<SpdPaymentPageProps> = ({
  cashuBalanceAfterMelt,
  initialOfferContactCount,
  initialOfferDelaySec,
  isEditing,
  isManualEntry,
  offerContacts,
  onRequestReimbursement,
  spdPayload,
}) => {
  const { lang, t } = useTranslation();
  const { displayCurrency, displayUnit, formatDisplayedAmountText } =
    useDisplayAmounts();
  const fiatRates = useFiatRates();
  const [isRequestingOffer, setIsRequestingOffer] = React.useState(false);
  const [offerStatus, setOfferStatus] = React.useState<string | null>(null);
  const [singleTabRiskAccepted, setSingleTabRiskAccepted] =
    React.useState(false);
  const [hasEditedOfferContacts, setHasEditedOfferContacts] =
    React.useState(false);
  const previousSpdPayloadRef = React.useRef(spdPayload);
  const [selectedOfferContactKeys, setSelectedOfferContactKeys] =
    React.useState<string[]>(() =>
      getInitialOfferContactKeys(offerContacts, initialOfferContactCount),
    );
  const [offerDelaySec, setOfferDelaySec] = React.useState<number>(() =>
    clampOfferDelaySec(initialOfferDelaySec),
  );
  // A manual entry's currency picks its format (Pix for BRL), so it lives
  // outside the draft fields that are keyed by the blank payment it produces.
  const [manualCurrency, setManualCurrency] =
    React.useState<BankPaymentOfferCurrency>("CZK");
  const payment = React.useMemo(
    () =>
      isManualEntry
        ? createBlankBankPayment(manualCurrency)
        : tryParseBankPayment(spdPayload),
    [isManualEntry, manualCurrency, spdPayload],
  );
  const [edits, setEdits] = React.useState<BankPaymentEdits | null>(null);
  // Edits belong to the payload they were started from; a new scan drops them.
  const activeEdits =
    payment && edits?.payload === payment.payload ? edits : null;
  const confirmedFields = activeEdits?.confirmed ?? null;
  // The edit form opens on the confirmed values (or the scanned ones) until
  // the first keystroke creates a draft.
  const draftFields = React.useMemo(
    () =>
      isEditing && payment
        ? (activeEdits?.draft ?? confirmedFields ?? createDraftFields(payment))
        : null,
    [activeEdits, confirmedFields, isEditing, payment],
  );
  const editedPayment = React.useMemo(
    () =>
      payment
        ? applyBankPaymentEdits(payment, draftFields ?? confirmedFields)
        : { error: null, payment: null },
    [confirmedFields, draftFields, payment],
  );

  // Leaving the form by navigation (topbar back, hardware back) cancels the
  // draft; only Confirm keeps it.
  React.useEffect(() => {
    if (isEditing) return;
    setEdits((current) =>
      current?.draft ? { ...current, draft: null } : current,
    );
  }, [isEditing]);
  const selectedOfferContacts = React.useMemo(
    () =>
      selectedOfferContactKeys.flatMap((key) => {
        const contact = offerContacts.find(
          (candidate) => getOfferContactKey(candidate) === key,
        );
        return contact ? [contact] : [];
      }),
    [offerContacts, selectedOfferContactKeys],
  );

  React.useEffect(() => {
    const paymentChanged = previousSpdPayloadRef.current !== spdPayload;
    if (!paymentChanged && hasEditedOfferContacts) return;
    previousSpdPayloadRef.current = spdPayload;
    if (paymentChanged) setHasEditedOfferContacts(false);
    setSelectedOfferContactKeys(
      getInitialOfferContactKeys(offerContacts, initialOfferContactCount),
    );
  }, [
    hasEditedOfferContacts,
    initialOfferContactCount,
    offerContacts,
    spdPayload,
  ]);

  if (!payment) return <InvalidOfferView t={t} />;

  const activePayment = editedPayment.payment;
  const amount = activePayment
    ? parseSpdAmount(getSpdField(activePayment, "AM"))
    : null;
  const currencyCode = (
    draftFields?.["CC"] ?? getSpdField(activePayment ?? payment, "CC")
  ).toUpperCase();
  const currency = currencyCode.toLowerCase();
  const amountSat = activePayment
    ? getSpdAmountSat(activePayment, fiatRates)
    : null;
  const amountText =
    displayCurrency === "hidden" && amount !== null
      ? "*****"
      : amount !== null && currency === displayCurrency
        ? `~${formatInteger(Math.round(amount), lang)} ${displayUnit}`
        : amountSat === null
          ? ""
          : formatDisplayedAmountText(amountSat);
  const rows = buildSpdRows(activePayment ?? payment, t);
  const editableKeys = getBankPaymentEditableFieldKeys(payment.format);
  // Untouched scanned values are always valid; an untouched manual form is
  // not, and nagging about an empty account before typing would be noise.
  const editError = activeEdits?.draft ? editedPayment.error : null;
  const updateDraftField = (key: string, value: string) =>
    setEdits((current) => {
      const own = current?.payload === payment.payload ? current : null;
      const base = own?.draft ?? own?.confirmed ?? createDraftFields(payment);
      return {
        confirmed: own?.confirmed ?? null,
        draft: { ...base, [key]: value },
        payload: payment.payload,
      };
    });
  // Switching the currency swaps the blank payment; the typed values the new
  // format also has move over instead of starting the form again.
  const changeManualCurrency = (code: string) => {
    if (!isBankPaymentOfferCurrency(code) || code === manualCurrency) return;
    const next = createBlankBankPayment(code);
    const nextDraft = createDraftFields(next);
    setEdits((current) => {
      const carried = Object.entries(current?.draft ?? {}).filter(
        ([key, value]) => key !== "CC" && key in nextDraft && value,
      );
      // Nothing typed yet means no draft, so the empty form is not an error.
      return {
        confirmed: null,
        draft:
          carried.length === 0
            ? null
            : { ...nextDraft, ...Object.fromEntries(carried) },
        payload: next.payload,
      };
    });
    setManualCurrency(code);
  };
  const confirmEdits = () => {
    if (!activePayment) return;
    // A manual entry becomes a regular bank payment route, so the confirmed
    // payload is what the offer and the payer's bank app receive.
    if (isManualEntry) {
      navigateTo({ route: "bankPayment", spdPayload: activePayment.payload });
      return;
    }
    setEdits({ confirmed: draftFields, draft: null, payload: payment.payload });
    navigateTo({ route: "bankPayment", spdPayload });
  };
  const offerContactsCount = selectedOfferContacts.length;
  const hasEnoughCashuForProxy =
    amountSat !== null && amountSat <= cashuBalanceAfterMelt;
  const requestReimbursementLabel = !hasEnoughCashuForProxy
    ? t("payInsufficient")
    : offerContactsCount === 0
      ? t("spdPaymentNoOfferContact")
      : offerContactsCount === 1
        ? t("spdPaymentRequestReimbursementCountOne")
        : t("spdPaymentRequestReimbursementCountOther").replace(
            "{count}",
            String(offerContactsCount),
          );

  const needsSingleTabConsent = !singleTabRiskAccepted && !canLockAcrossTabs();

  const requestReimbursement = async () => {
    if (
      !activePayment ||
      selectedOfferContacts.length === 0 ||
      !amountText ||
      !hasEnoughCashuForProxy ||
      isRequestingOffer ||
      needsSingleTabConsent
    ) {
      return;
    }

    setIsRequestingOffer(true);
    setOfferStatus(null);
    try {
      const offer = await onRequestReimbursement({
        amountSat,
        amountText,
        contacts: selectedOfferContacts,
        currency: currencyCode,
        singleTabRiskAccepted,
        spdPayload: activePayment.payload,
        staggerDelaySec: offerDelaySec,
      });
      if (offer) {
        navigateTo({
          route: "bankPaymentOffer",
          chatId: offer.chatId,
          offerId: offer.offerId,
        });
        return;
      }
      setOfferStatus(t("spdPaymentOfferFailed"));
    } finally {
      setIsRequestingOffer(false);
    }
  };

  const summary = (
    <DisplayAmount
      amount={amountText || t("spdPaymentAmountUnknown")}
      cycles={Boolean(amountText)}
      testID="bank-payment-amount"
    />
  );

  if (draftFields) {
    return (
      <BankPaymentScreen>
        {amountText ? summary : null}

        <Stack gap="$md">
          {isManualEntry ? (
            <SelectField
              label={t("spdPaymentCurrency")}
              value={currencyCode}
              options={BANK_PAYMENT_OFFER_CURRENCIES.map((code) => ({
                label: code,
                value: code,
              }))}
              onValueChange={changeManualCurrency}
            />
          ) : null}
          {["AM" as const, ...editableKeys].map((key) => {
            const isDate = key === "DT";
            const fieldError = editError?.field === key ? editError : null;
            return (
              <TextField
                key={key}
                id={`bank-payment-field-${key}`}
                label={t(getFieldLabelKey(payment.format, key))}
                {...(fieldError ? { error: t(fieldError.key) } : {})}
                inputMode={key === "AM" ? "decimal" : undefined}
                type={isDate ? "date" : undefined}
                value={
                  isDate
                    ? toDateInputValue(draftFields[key] ?? "")
                    : (draftFields[key] ?? "")
                }
                onChangeText={(value) =>
                  updateDraftField(
                    key,
                    isDate ? fromDateInputValue(value) : value,
                  )
                }
                trailing={key === "AM" ? currencyCode : undefined}
                // A scanned code without an amount opens here to get one.
                autoFocus={key === "AM" && !draftFields[key]}
              />
            );
          })}
          {editError && editError.field === null ? (
            <Notice tone="danger" title={t(editError.key)} />
          ) : null}
        </Stack>

        <Button disabled={!activePayment} onPress={confirmEdits}>
          {t("spdPaymentEditConfirm")}
        </Button>
      </BankPaymentScreen>
    );
  }

  return (
    <BankPaymentScreen>
      {summary}

      <Stack gap="$xs">
        {rows.map((row) => (
          <ListRow
            key={row.key}
            testID="bank-payment-row"
            title={row.label}
            value={row.value}
          />
        ))}
      </Stack>

      {amount === null ? (
        // Bank QR codes may leave the amount to the payer; without it there is nothing to offer.
        <Notice
          tone="accent"
          icon="CircleAlert"
          title={t("spdPaymentMissingAmountTitle")}
          action={{
            label: t("spdPaymentFillAmount"),
            onPress: () =>
              navigateTo({ route: "bankPayment", spdPayload, editing: true }),
          }}
        />
      ) : needsSingleTabConsent ? (
        <Notice
          tone="accent"
          icon="CircleAlert"
          title={t("spdPaymentSingleTabWarningTitle")}
          description={t("spdPaymentSingleTabWarningBody")}
          action={{
            label: t("spdPaymentSingleTabContinue"),
            onPress: () => setSingleTabRiskAccepted(true),
          }}
        />
      ) : (
        <Button
          testID="bank-payment-request"
          disabled={
            !activePayment ||
            selectedOfferContacts.length === 0 ||
            !amountText ||
            !hasEnoughCashuForProxy ||
            isRequestingOffer
          }
          loading={isRequestingOffer}
          tooltip={!hasEnoughCashuForProxy ? t("payInsufficient") : undefined}
          onPress={() => {
            void requestReimbursement();
          }}
        >
          {requestReimbursementLabel}
        </Button>
      )}

      <Row gap="$sm">
        <Text variant="caption" flex={1}>
          {t("bankPaymentOfferStaggerDelay")}
        </Text>
        <Stepper
          accessibilityLabel={t("bankPaymentOfferStaggerDelay")}
          decreaseLabel={t("bankPaymentOfferStaggerDelayDecrease")}
          increaseLabel={t("bankPaymentOfferStaggerDelayIncrease")}
          max={BANK_PAYMENT_OFFER_MAX_STAGGER_DELAY_SEC}
          min={BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC}
          onValueChange={(value) => setOfferDelaySec(clampOfferDelaySec(value))}
          step={BANK_PAYMENT_OFFER_STAGGER_DELAY_STEP_SEC}
          value={offerDelaySec}
          valueText={`${offerDelaySec} s`}
        />
      </Row>

      {offerContacts.length > 0 ? (
        <Row gap="$xs" flexWrap="wrap" alignItems="stretch">
          {offerContacts.map((contact) => {
            const key = getOfferContactKey(contact);
            const orderIndex = selectedOfferContactKeys.indexOf(key);
            return (
              <OfferContactTile
                contact={contact}
                key={key}
                order={orderIndex === -1 ? null : orderIndex + 1}
                t={t}
                onToggle={() => {
                  setHasEditedOfferContacts(true);
                  setSelectedOfferContactKeys((current) =>
                    // A re-added contact joins the end of the queue.
                    current.includes(key)
                      ? current.filter((candidate) => candidate !== key)
                      : [...current, key],
                  );
                }}
              />
            );
          })}
        </Row>
      ) : null}

      {offerStatus ? <Notice tone="danger" title={offerStatus} /> : null}
    </BankPaymentScreen>
  );
};

interface OfferContactTileProps {
  contact: SpdPaymentPageProps["offerContacts"][number];
  /** Position in the send queue, or null when the contact is not selected. */
  order: number | null;
  onToggle: () => void;
  t: Translate;
}

const OfferContactTile = ({
  contact,
  order,
  onToggle,
  t,
}: OfferContactTileProps) => {
  const name = (contact.name ?? "").trim();
  const npub = (contact.npub ?? "").trim();
  const pictureUrl = (contact.pictureUrl ?? "").trim();
  const outcomes = contact.recentBankPaymentOfferOutcomes ?? [];
  const isSelected = order !== null;
  return (
    <OptionTile
      testID="bank-payment-offer-contact"
      aria-label={name || npub || t("contact")}
      label={name || t("contact")}
      selected={isSelected}
      onPress={onToggle}
      flex={1}
      minWidth="$hero"
      leading={
        // Side padding leaves room for the order badge to overhang the avatar.
        <Stack position="relative" paddingHorizontal="$sm" paddingBottom="$xs">
          <Avatar name={name} size="sm" uri={pictureUrl || undefined} />
          {isSelected ? (
            <Text
              testID="bank-payment-offer-contact-order"
              position="absolute"
              right="$none"
              bottom="$none"
              minWidth="$iconSm"
              paddingHorizontal="$xxs"
              borderRadius="$pill"
              overflow="hidden"
              backgroundColor="$accent"
              color="$onAccent"
              variant="caption"
              bold
              textAlign="center"
            >
              {order}
            </Text>
          ) : null}
        </Stack>
      }
    >
      {outcomes.length > 0 ? (
        <Row
          testID="bank-payment-offer-contact-outcomes"
          gap="$xs"
          justifyContent="center"
        >
          {outcomes.map((outcome, index) => (
            <StatusDot
              key={index}
              tone={OUTCOME_DOTS[outcome].tone}
              accessibilityLabel={t(OUTCOME_DOTS[outcome].label)}
            />
          ))}
        </Row>
      ) : null}
    </OptionTile>
  );
};

type SpdPaymentRouteProps = Pick<
  SpdPaymentPageProps,
  "isEditing" | "isManualEntry" | "spdPayload"
>;

export const SpdPaymentRoute: React.FC<SpdPaymentRouteProps> = (props) => {
  const { cashuBalanceAfterMelt } = useWalletBalance();
  const offerDefaults = useAtomValue(bankOfferDefaultsAtom);
  const offerContacts = useBankPaymentOfferContacts(props.spdPayload);
  const { requestBankPaymentOffer } = useBankOfferCommands();
  return (
    <SpdPaymentPage
      {...props}
      cashuBalanceAfterMelt={cashuBalanceAfterMelt}
      initialOfferContactCount={offerDefaults.recipientCount}
      initialOfferDelaySec={offerDefaults.staggerDelaySec}
      offerContacts={offerContacts}
      onRequestReimbursement={requestBankPaymentOffer}
    />
  );
};
