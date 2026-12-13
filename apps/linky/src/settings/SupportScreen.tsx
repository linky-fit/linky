import type { ContactId } from "@linky-fit/linksync";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { recurringAmountFromInput } from "@linky-fit/linky-core/lib/recurringAmount";
import { nextFullHourSec } from "@linky-fit/linky-core/lib/recurringPaymentDisplay";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { useRecurringPaymentsActions } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions";
import { contactsOnboardingHasSupportedAtom } from "@linky-fit/linky-core/state/contacts/onboarding";
import * as CP from "@linky-fit/linky-core/state/wallet/contactPay";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import type { RecurringIntervalUnit } from "@linky-fit/recurring-payment";
import { useState } from "react";
import { readClipboardText } from "../contacts/clipboard";
import { openTab, useTabsAtBottom } from "../navigation/navigate";
import { AmountKeypad } from "../wallet/AmountKeypad";
import * as S from "./shared";

const { Button, SegmentedControl, Stack, Text, useTourTarget } = S.UI;
const { useAtomSet, useAtomValue } = S.LReact;
type Cadence = "once" | Extract<RecurringIntervalUnit, "week" | "month">;
const CADENCES: ReadonlyArray<readonly [Cadence, I18nKey]> = [
  ["once", "supportOnce"],
  ["week", "recurringPresetWeekly"],
  ["month", "recurringPresetMonthly"],
];

export function SupportScreen() {
  const ref = useTourTarget("support-submit");
  const { t } = S.useTranslation();
  const displayAmounts = useDisplayAmounts();
  const toast = S.usePushToast();
  const { push } = S.useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  const walletBusy = useAtomValue(walletOpRunningAtom);
  const { config } = useAtomValue(S.platformAtom);
  const { createRecurringPayment } = useRecurringPaymentsActions(
    config.mainMintUrl,
  );
  const setPayAmount = useAtomSet(CP.payAmountAtom);
  const setIntent = useAtomSet(CP.contactPaymentIntentAtom);
  const setSupported = useAtomSet(contactsOnboardingHasSupportedAtom);
  const [cadence, setCadence] = useState<Cadence>("month");
  const [amount, setAmount] = useState("10000");
  const [saving, setSaving] = useState(false);

  const input = useAmountInputKeypad({
    amount,
    displayAmounts,
    onAmountChange: setAmount,
    readClipboardText,
  });
  const sat = Number.parseInt(amount.trim(), 10);
  const recAmount = recurringAmountFromInput({
    amountSat: amount,
    displayCurrency: displayAmounts.displayCurrency,
    displayValue: input.inputDisplayValue,
    fiatRates: displayAmounts.fiatRates,
  });
  const once = cadence === "once";
  const canSubmit =
    Number.isFinite(sat) &&
    sat > 0 &&
    (once || recAmount !== null) &&
    !walletBusy;

  const submitFor = async (contactId: ContactId) => {
    if (once) {
      setPayAmount(String(sat));
      setIntent("pay");
      return push({ kind: "contactPay", id: contactId });
    }
    if (recAmount === null) return;
    setSaving(true);
    const saved = await createRecurringPayment({
      amount: recAmount,
      contactId,
      firstDueAtSec: nextFullHourSec(nowSeconds()),
      interval: { unit: cadence, count: 1 },
      note: null,
    }).finally(() => setSaving(false));
    if (!saved) return;
    setSupported(true);
    toast(t("supportThanks"));
    openTab("wallet", tabsAtBottom);
  };

  const { run: submit, pending } = S.useEnsureLinkyContact(
    (id) => void submitFor(id),
  );
  const waiting = saving || pending;
  const opts = CADENCES.map(([value, k]) => ({ value, label: t(k) }));
  const below = once ? null : (
    <Text variant="caption" color="$colorMuted" textAlign="center">
      {t("supportRecurringHint")}
    </Text>
  );
  const freq = t("supportFrequencyLabel");
  return (
    <S.AppScreen route={{ kind: "settingsSupport" }}>
      <Stack flexGrow={1} gap="$lg">
        <Text color="$colorMuted">{t("supportLinkyIntro")}</Text>
        <Stack gap="$xs">
          <Text variant="label">{freq}</Text>
          <SegmentedControl
            accessibilityLabel={freq}
            value={cadence}
            options={opts}
            onValueChange={setCadence}
          />
        </Stack>
        <AmountKeypad amount={amount} input={input} below={below} />
        <Button
          icon={once ? "HeartHandshake" : "Repeat"}
          loading={waiting}
          disabled={!canSubmit || waiting}
          onPress={submit}
          testID="support-submit"
          ref={ref}
        >
          {t(once ? "supportSubmitOnce" : "supportSubmitRecurring")}
        </Button>
      </Stack>
    </S.AppScreen>
  );
}
