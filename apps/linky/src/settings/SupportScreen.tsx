import type { MintUrl } from "@linky-fit/linkshu";
import { RecurringMintRow } from "../wallet/PaymentMint";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import type { RecurringIntervalUnit } from "@linky-fit/recurring-payment";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { recurringAmountFromInput } from "@linky-fit/linky-core/lib/recurringAmount";
import { nextFullHourSec } from "@linky-fit/linky-core/lib/recurringPaymentDisplay";
import { useLinkyContact } from "@linky-fit/linky-core/react/contacts/useLinkyContact";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { useRecurringPaymentsActions } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions";
import { contactsOnboardingHasSupportedAtom } from "@linky-fit/linky-core/state/contacts/onboarding";
import {
  contactPaymentIntentAtom,
  payAmountAtom,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  Button,
  SegmentedControl,
  Stack,
  Text,
  useTourTarget,
} from "@linky-fit/ui";
import { useEffect, useRef, useState } from "react";
import { readClipboardText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { openTab, useNavigate, useTabsAtBottom } from "../navigation/navigate";
import { AmountKeypad } from "../wallet/AmountKeypad";

type Cadence = "once" | Extract<RecurringIntervalUnit, "week" | "month">;

const CADENCES: ReadonlyArray<{ key: Cadence; label: I18nKey }> = [
  { key: "once", label: "supportOnce" },
  { key: "week", label: "recurringPresetWeekly" },
  { key: "month", label: "recurringPresetMonthly" },
];

/** The suggested contribution; the user changes it on the keypad. */
export const DEFAULT_SUPPORT_AMOUNT_SAT = "10000";

/**
 * A contribution to the Linky team: once, through the contact pay screen,
 * or as a recurring payment created here with the first run at the next
 * full hour.
 */
export function SupportScreen() {
  const submitTarget = useTourTarget("support-submit");
  const { t } = useTranslation();
  const displayAmounts = useDisplayAmounts();
  const { displayCurrency, fiatRates } = displayAmounts;
  const pushToast = usePushToast();
  const { push } = useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  const walletBusy = useAtomValue(walletOpRunningAtom);
  const linky = useLinkyContact();
  const { createRecurringPayment } = useRecurringPaymentsActions();
  const setPayAmount = useAtomSet(payAmountAtom);
  const setContactPaymentIntent = useAtomSet(contactPaymentIntentAtom);
  const setHasSupported = useAtomSet(contactsOnboardingHasSupportedAtom);

  const [sourceMint, setSourceMint] = useState<MintUrl>();
  const [cadence, setCadence] = useState<Cadence>("month");
  const [amount, setAmount] = useState(DEFAULT_SUPPORT_AMOUNT_SAT);
  const [isSaving, setIsSaving] = useState(false);
  // The contact whose row the submit waits for, when it was just saved.
  const [pendingContactId, setPendingContactId] = useState<ContactId | null>(
    null,
  );
  const amountInput = useAmountInputKeypad({
    amount,
    displayAmounts,
    onAmountChange: setAmount,
    readClipboardText,
  });

  const amountSat = Number.parseInt(amount.trim(), 10);
  const recurringAmount = recurringAmountFromInput({
    amountSat: amount,
    displayCurrency,
    displayValue: amountInput.inputDisplayValue,
    fiatRates,
  });
  const canSubmit =
    Number.isFinite(amountSat) &&
    amountSat > 0 &&
    (cadence === "once" || recurringAmount !== null) &&
    !walletBusy;

  const submitFor = async (contactId: ContactId): Promise<void> => {
    if (cadence === "once") {
      setPayAmount(String(amountSat));
      setContactPaymentIntent("pay");
      push({ kind: "contactPay", id: contactId });
      return;
    }
    if (recurringAmount === null) return;
    setIsSaving(true);
    try {
      const saved = await createRecurringPayment(
        {
          amount: recurringAmount,
          contactId,
          firstDueAtSec: nextFullHourSec(nowSeconds()),
          interval: { unit: cadence, count: 1 },
          note: null,
        },
        sourceMint,
      );
      if (!saved) return;
    } finally {
      setIsSaving(false);
    }
    setHasSupported(true);
    pushToast(t("supportThanks"));
    openTab("wallet", tabsAtBottom);
  };
  const submitForRef = useRef(submitFor);
  submitForRef.current = submitFor;

  const pendingContactSaved =
    pendingContactId !== null && linky.contact.id === pendingContactId;
  useEffect(() => {
    if (pendingContactId === null || !pendingContactSaved) return;
    setPendingContactId(null);
    void submitForRef.current(pendingContactId);
  }, [pendingContactId, pendingContactSaved]);

  const submit = () => {
    const contactId = linky.ensure();
    if (contactId === null) return;
    if (linky.saved) void submitFor(contactId);
    else setPendingContactId(contactId);
  };

  const waiting = isSaving || pendingContactId !== null;
  return (
    <AppScreen route={{ kind: "settingsSupport" }}>
      <Stack flexGrow={1} gap="$lg">
        <Text color="$colorMuted">{t("supportLinkyIntro")}</Text>
        <Stack gap="$xs">
          <Text variant="label">{t("supportFrequencyLabel")}</Text>
          <SegmentedControl
            accessibilityLabel={t("supportFrequencyLabel")}
            value={cadence}
            options={CADENCES.map((option) => ({
              value: option.key,
              label: t(option.label),
            }))}
            onValueChange={setCadence}
          />
        </Stack>
        {cadence !== "once" && (
          <RecurringMintRow
            sourceMint={sourceMint}
            onSelect={setSourceMint}
            disabled={waiting || walletBusy}
            hideSingle
          />
        )}
        <AmountKeypad
          amount={amount}
          input={amountInput}
          below={
            cadence === "once" ? null : (
              <Text variant="caption" color="$colorMuted" textAlign="center">
                {t("supportRecurringHint")}
              </Text>
            )
          }
        />
        <Button
          icon={cadence === "once" ? "HeartHandshake" : "Repeat"}
          loading={waiting}
          disabled={!canSubmit || waiting}
          onPress={submit}
          testID="support-submit"
          ref={submitTarget}
        >
          {cadence === "once"
            ? t("supportSubmitOnce")
            : t("supportSubmitRecurring")}
        </Button>
      </Stack>
    </AppScreen>
  );
}
