import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import {
  applyBankPaymentEdits,
  bankPaymentAmountText,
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
  type BankPaymentFields,
} from "@linky-fit/linky-core/lib/bankPaymentForm";
import { useBankPaymentOfferContacts } from "@linky-fit/linky-core/react/contacts/useBankPaymentOfferContacts";
import { useContactsListView } from "@linky-fit/linky-core/react/contacts/useContactsList";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useBankOfferCommands } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { bankOfferDefaultsAtom } from "@linky-fit/linky-core/state/messages/bankOffers";
import {
  bankPaymentEditsAtom,
  bankPaymentPayloadAtom,
} from "@linky-fit/linky-core/state/wallet/bankPayment";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import {
  BANK_PAYMENT_OFFER_CURRENCIES,
  BANK_PAYMENT_OFFER_MAX_STAGGER_DELAY_SEC,
  BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC,
  BANK_PAYMENT_OFFER_STAGGER_DELAY_STEP_SEC,
  createBlankBankPayment,
  getBankPaymentEditableFieldKeys,
  isBankPaymentOfferCurrency,
  tryParseBankPayment,
  type BankPayment,
  type BankPaymentOfferCurrency,
  type BankPaymentOfferOutcome,
} from "@linky-fit/proxy-payment";
import {
  Avatar,
  Button,
  DateTimeField,
  EmptyState,
  IconButton,
  ListRow,
  LoadingState,
  Notice,
  OptionTile,
  Row,
  SelectField,
  Stack,
  StatusDot,
  Stepper,
  Text,
  TextField,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppScreen } from "../navigation/AppScreen";
import {
  useCurrentRoute,
  useGoBack,
  useNavigate,
} from "../navigation/navigate";
import { routePath, upOf } from "../navigation/routes";
import { bankPaymentOfferStorage } from "../platform/bankPaymentOfferStorage";
import { DisplayAmount } from "../wallet/DisplayAmount";
import { useLoadedBalance } from "../wallet/useBalance";
import { useSingleFlight } from "../wallet/useSingleFlight";

type OfferContact = ContactRowLike & {
  readonly pictureUrl?: string | null;
  readonly recentBankPaymentOfferOutcomes?: readonly BankPaymentOfferOutcome[];
};

/** The scanned or pasted bank QR, null when the screen was opened without one, as after a reload. */
const useScannedPayment = (): BankPayment | null => {
  const payload = useAtomValue(bankPaymentPayloadAtom);
  return useMemo(
    () => (payload === null ? null : tryParseBankPayment(payload)),
    [payload],
  );
};

/** The scanned payment with the edits the user confirmed for it. */
const useConfirmedFields = (payment: BankPayment | null) => {
  const edits = useAtomValue(bankPaymentEditsAtom);
  return payment && edits?.payload === payment.payload ? edits.confirmed : null;
};

const BANK_PAYMENT = { kind: "bankPayment" } as const;
const toUp = <Redirect href={routePath(upOf(BANK_PAYMENT) ?? BANK_PAYMENT)} />;

/** The bank QR to have paid: its fields, the contacts to ask and the stagger between them. */
export function BankPaymentScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const payload = useAtomValue(bankPaymentPayloadAtom);
  const payment = useScannedPayment();
  if (payload === null) return toUp;
  return (
    <AppScreen
      route={BANK_PAYMENT}
      trailing={
        payment ? (
          <IconButton
            icon="Pencil"
            size="sm"
            accessibilityLabel={t("spdPaymentEditFields")}
            testID="bank-payment-edit"
            onPress={() => push({ kind: "bankPaymentEdit" })}
          />
        ) : null
      }
    >
      {payment ? (
        <BankPaymentReview key={payment.payload} payment={payment} />
      ) : (
        <EmptyState title={t("spdPaymentInvalid")} />
      )}
    </AppScreen>
  );
}

function BankPaymentReview({ payment }: { readonly payment: BankPayment }) {
  const { lang, t } = useTranslation();
  const { push } = useNavigate();
  const routeKind = useCurrentRoute()?.kind;
  const balance = useLoadedBalance();
  const displayAmounts = useDisplayAmounts();
  const offerDefaults = useAtomValue(bankOfferDefaultsAtom);
  const offerContacts = useBankPaymentOfferContacts(
    payment.payload,
    useContactsListView(false).visibleContacts,
  );
  const { requestBankPaymentOffer } = useBankOfferCommands();
  const confirmed = useConfirmedFields(payment);
  const edited = applyBankPaymentEdits(payment, confirmed).payment ?? payment;
  const [offerStatus, setOfferStatus] = useState<string | null>(null);
  const [singleTabRiskAccepted, setSingleTabRiskAccepted] = useState(false);
  const [offerDelaySec, setOfferDelaySec] = useState(() =>
    clampOfferDelaySec(offerDefaults.staggerDelaySec),
  );
  const [editedKeys, setEditedKeys] = useState<string[] | null>(null);
  const selectedKeys =
    editedKeys ??
    getInitialOfferContactKeys(offerContacts, offerDefaults.recipientCount);
  const selected = selectedKeys.flatMap((key) => {
    const contact = offerContacts.find(
      (candidate) => getOfferContactKey(candidate) === key,
    );
    return contact ? [contact] : [];
  });

  const amount = parseSpdAmount(getSpdField(edited, "AM"));
  const currencyCode = getSpdField(edited, "CC").toUpperCase();
  const amountSat = getSpdAmountSat(edited, displayAmounts.fiatRates);
  const amountText = bankPaymentAmountText({
    ...displayAmounts,
    amount,
    amountSat,
    currency: currencyCode.toLowerCase(),
    lang,
  });
  const enoughSats =
    balance !== null &&
    amountSat !== null &&
    amountSat <= balance.cashuBalanceAfterMelt;
  const needsSingleTabConsent =
    !singleTabRiskAccepted && !bankPaymentOfferStorage.canLockAcrossTabs();
  const canRequest =
    balance !== null && selected.length > 0 && amountText !== "" && enoughSats;

  // The screen stays pressable while the stack animates the offer in; a request that went through opens it once.
  const opened = useRef(false);
  useEffect(() => {
    if (routeKind === "bankPayment") opened.current = false;
  }, [routeKind]);
  const request = useSingleFlight(async () => {
    if (!canRequest || needsSingleTabConsent || opened.current) return;
    setOfferStatus(null);
    const offer = await requestBankPaymentOffer({
      amountSat,
      amountText,
      contacts: selected,
      currency: currencyCode,
      singleTabRiskAccepted,
      spdPayload: edited.payload,
      staggerDelaySec: offerDelaySec,
    });
    if (!offer) {
      setOfferStatus(t("spdPaymentOfferFailed"));
      return;
    }
    opened.current = true;
    push({
      kind: "bankPaymentOffer",
      id: offer.chatId,
      offerId: offer.offerId,
    });
  });

  const label = !enoughSats
    ? t("payInsufficient")
    : selected.length === 0
      ? t("spdPaymentNoOfferContact")
      : selected.length === 1
        ? t("spdPaymentRequestReimbursementCountOne")
        : t("spdPaymentRequestReimbursementCountOther").replace(
            "{count}",
            String(selected.length),
          );

  if (balance === null) return <LoadingState label={t("loading")} />;
  return (
    <BankPaymentBody>
      <DisplayAmount
        amount={amountText || t("spdPaymentAmountUnknown")}
        cycles={amountText !== ""}
        testID="bank-payment-amount"
      />
      <Stack gap="$xs">
        {buildSpdRows(edited, t).map((row) => (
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
            onPress: () => push({ kind: "bankPaymentEdit" }),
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
          disabled={!canRequest || request.busy}
          loading={request.busy}
          tooltip={!enoughSats ? t("payInsufficient") : undefined}
          onPress={() => void request.run()}
        >
          {label}
        </Button>
      )}
      <Row gap="$sm" alignItems="center">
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
            const index = selectedKeys.indexOf(key);
            return (
              <OfferContactTile
                key={key}
                contact={contact}
                order={index === -1 ? null : index + 1}
                t={t}
                onToggle={() =>
                  // A re-added contact joins the end of the queue.
                  setEditedKeys(
                    selectedKeys.includes(key)
                      ? selectedKeys.filter((candidate) => candidate !== key)
                      : [...selectedKeys, key],
                  )
                }
              />
            );
          })}
        </Row>
      ) : null}
      {offerStatus ? <Notice tone="danger" title={offerStatus} /> : null}
    </BankPaymentBody>
  );
}

function OfferContactTile({
  contact,
  order,
  onToggle,
  t,
}: {
  readonly contact: OfferContact;
  /** Position in the send queue, or null when the contact is not selected. */
  readonly order: number | null;
  readonly onToggle: () => void;
  readonly t: Translate;
}) {
  const name = (contact.name ?? "").trim();
  const outcomes = contact.recentBankPaymentOfferOutcomes ?? [];
  return (
    <OptionTile
      testID="bank-payment-offer-contact"
      aria-label={name || (contact.npub ?? "").trim() || t("contact")}
      label={name || t("contact")}
      selected={order !== null}
      onPress={onToggle}
      width="$hero"
      flexGrow={1}
      leading={
        // Side padding leaves room for the order badge to overhang the avatar.
        <Stack position="relative" paddingHorizontal="$sm" paddingBottom="$xs">
          <Avatar
            name={name}
            size="sm"
            uri={(contact.pictureUrl ?? "").trim() || undefined}
          />
          {order !== null ? (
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
}

function BankPaymentBody({ children }: { readonly children: ReactNode }) {
  return (
    <Stack gap="$lg" width="100%" maxWidth="$sheetWidth" alignSelf="center">
      {children}
    </Stack>
  );
}

/** The scanned bank QR's fields to correct or complete; Confirm keeps them for the review. */
export function BankPaymentEditScreen() {
  const route = { kind: "bankPaymentEdit" } as const;
  const goBack = useGoBack();
  const setEdits = useAtomSet(bankPaymentEditsAtom);
  const payment = useScannedPayment();
  const confirmed = useConfirmedFields(payment);
  if (payment === null) return toUp;
  return (
    <AppScreen route={route}>
      <BankPaymentFieldsForm
        payment={payment}
        initialFields={confirmed ?? createDraftFields(payment)}
        onConfirm={(fields) => {
          setEdits({
            confirmed: fields,
            draft: null,
            payload: payment.payload,
          });
          goBack(route);
        }}
      />
    </AppScreen>
  );
}

/** A bank payment typed in by hand: its currency picks the format; Confirm opens it for review. */
export function BankPaymentNewScreen() {
  const route = { kind: "bankPaymentNew" } as const;
  const { replace } = useNavigate();
  const setPayload = useAtomSet(bankPaymentPayloadAtom);
  const setEdits = useAtomSet(bankPaymentEditsAtom);
  const [currency, setCurrency] = useState<BankPaymentOfferCurrency>("CZK");
  const [typed, setTyped] = useState<BankPaymentFields | null>(null);
  const payment = useMemo(() => createBlankBankPayment(currency), [currency]);
  return (
    <AppScreen route={route}>
      <BankPaymentFieldsForm
        key={currency}
        payment={payment}
        initialFields={typed ?? createDraftFields(payment)}
        initiallyTouched={typed !== null}
        manualCurrency={{
          value: currency,
          // The typed values the new format also has move over instead of starting the form again.
          onChange: (code, fields) => {
            if (!isBankPaymentOfferCurrency(code) || code === currency) return;
            const next = createDraftFields(createBlankBankPayment(code));
            const carried = Object.entries(fields).filter(
              ([key, value]) => key !== "CC" && key in next && value,
            );
            setTyped(
              carried.length === 0
                ? null
                : { ...next, ...Object.fromEntries(carried) },
            );
            setCurrency(code);
          },
        }}
        onConfirm={(_fields, built) => {
          setEdits(null);
          setPayload(built.payload);
          replace(BANK_PAYMENT);
        }}
      />
    </AppScreen>
  );
}

function BankPaymentFieldsForm({
  payment,
  initialFields,
  initiallyTouched = false,
  manualCurrency,
  onConfirm,
}: {
  readonly payment: BankPayment;
  readonly initialFields: BankPaymentFields;
  /** Shows the fields' problems at once, as for values carried over from another currency. */
  readonly initiallyTouched?: boolean;
  readonly manualCurrency?: {
    readonly value: BankPaymentOfferCurrency;
    readonly onChange: (code: string, fields: BankPaymentFields) => void;
  };
  readonly onConfirm: (fields: BankPaymentFields, built: BankPayment) => void;
}) {
  const { lang, t } = useTranslation();
  const displayAmounts = useDisplayAmounts();
  const [fields, setFields] = useState(initialFields);
  const [touched, setTouched] = useState(initiallyTouched);
  const { error, payment: built } = applyBankPaymentEdits(payment, fields);
  // Untouched scanned values are always valid; nagging about an empty account before typing would be noise.
  const shownError = touched ? error : null;
  const amount = built ? parseSpdAmount(getSpdField(built, "AM")) : null;
  const amountText = built
    ? bankPaymentAmountText({
        ...displayAmounts,
        amount,
        amountSat: getSpdAmountSat(built, displayAmounts.fiatRates),
        currency: (fields["CC"] ?? "").toLowerCase(),
        lang,
      })
    : "";
  const update = (key: string, value: string) => {
    setTouched(true);
    setFields((current) => ({ ...current, [key]: value }));
  };
  const keys = [
    "AM" as const,
    ...getBankPaymentEditableFieldKeys(payment.format),
  ];
  return (
    <BankPaymentBody>
      {amountText ? (
        <DisplayAmount amount={amountText} testID="bank-payment-amount" />
      ) : null}
      <Stack gap="$md">
        {manualCurrency ? (
          <SelectField
            label={t("spdPaymentCurrency")}
            value={manualCurrency.value}
            options={BANK_PAYMENT_OFFER_CURRENCIES.map((code) => ({
              label: code,
              value: code,
            }))}
            onValueChange={(code) => manualCurrency.onChange(code, fields)}
          />
        ) : null}
        {keys.map((key) => {
          const fieldError: I18nKey | null =
            shownError?.field === key ? shownError.key : null;
          const shared = {
            label: t(getFieldLabelKey(payment.format, key)),
            testID: `bank-payment-field-${key}`,
            ...(fieldError ? { error: t(fieldError) } : {}),
          };
          return key === "DT" ? (
            <DateTimeField
              key={key}
              {...shared}
              mode="date"
              placeholder={t("spdPaymentDueDateNone")}
              clearLabel={t("spdPaymentDueDateClear")}
              confirmLabel={t("done")}
              value={toDateInputValue(fields[key] ?? "")}
              onChangeText={(value) => update(key, fromDateInputValue(value))}
            />
          ) : (
            <TextField
              key={key}
              id={`bank-payment-field-${key}`}
              {...shared}
              inputMode={key === "AM" ? "decimal" : undefined}
              value={fields[key] ?? ""}
              onChangeText={(value) => update(key, value)}
              trailing={key === "AM" ? (fields["CC"] ?? "") : undefined}
              // A scanned code without an amount opens here to get one.
              autoFocus={key === "AM" && !fields[key]}
            />
          );
        })}
        {shownError && shownError.field === null ? (
          <Notice tone="danger" title={t(shownError.key)} />
        ) : null}
      </Stack>
      <Button
        testID="bank-payment-edit-confirm"
        disabled={!built}
        onPress={() => {
          if (built) onConfirm(fields, built);
        }}
      >
        {t("spdPaymentEditConfirm")}
      </Button>
    </BankPaymentBody>
  );
}
