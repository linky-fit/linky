import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import {
  PROFILE_STATUS_CURRENCIES,
  type ProfileStatusCurrency,
} from "@linky-fit/linky-core/lib/nostrStatus";
import { useProxyPaymentPayerContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useProfileStatusEditor } from "@linky-fit/linky-core/react/profile/useProfileStatusEditor";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import type { ProxyPaymentPayerContact } from "@linky-fit/linky-core/types/appTypes";
import {
  AvatarGroup,
  Button,
  Dialog,
  Divider,
  ListRow,
  Pill,
  Row,
  Stack,
  Switch,
  Text,
  useTourTarget,
} from "@linky-fit/ui";
import { useState } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import { useNotificationsSwitch } from "../push/useNotificationsSwitch";
import { ScanButton } from "../scan/ScanButton";

const CURRENCY_LABEL_KEYS: Record<ProfileStatusCurrency, I18nKey> = {
  BRL: "proxyPaymentsProvideBrl",
  CZK: "proxyPaymentsProvideCzk",
  EUR: "proxyPaymentsProvideEur",
};

const ROUTE = { kind: "proxyPayments" } as const;

/** Overlapping avatars and the names of the contacts who pay in `currency`. */
function PayerRow({
  currency,
  payers,
}: {
  readonly currency: ProfileStatusCurrency;
  readonly payers: readonly ProxyPaymentPayerContact[];
}) {
  const people = payers.map(({ contact, pictureUrl }) => ({
    name: (contact.name ?? "").trim(),
    uri: pictureUrl ?? undefined,
  }));
  return (
    <Row alignItems="center" gap="$sm" testID="proxy-payers-row">
      {/* A Pill aligns itself to the top; its own box lets the row center it. */}
      <Stack>
        <Pill label={currency} size="sm" />
      </Stack>
      <AvatarGroup people={people} />
      <Text
        variant="label"
        color="$colorMuted"
        numberOfLines={1}
        flexShrink={1}
      >
        {people.map(({ name }) => name).join(", ")}
      </Text>
    </Row>
  );
}

/** Paying a bank QR through contacts, who pays in which currency, and the currencies the user pays in. */
export function ProxyPaymentsScreen() {
  const scanTarget = useTourTarget("proxy-scan");
  const earnTarget = useTourTarget("proxy-earn");
  const { t } = useTranslation();
  const { push } = useNavigate();
  const scan = useAtomValue(scanCommandsAtom);
  const currentNsec = useAtomValue(currentNsecAtom);
  const {
    profileStatusIsSaving,
    selectedProfileStatusCurrencies,
    toggleProfileStatusCurrency,
  } = useProfileStatusEditor();
  const payerContacts = useProxyPaymentPayerContacts();
  const pushToast = usePushToast();
  const notifications = useNotificationsSwitch();
  // The currency whose switch waits for the user to confirm enabling notifications first.
  const [pendingCurrency, setPendingCurrency] =
    useState<ProfileStatusCurrency | null>(null);
  const setCurrencyEnabled = (currency: ProfileStatusCurrency) => {
    const enabled = !selectedProfileStatusCurrencies.includes(currency);
    // Friends ask for a payment through a push notification, so offering to pay without notifications would only produce missed offers.
    if (enabled && notifications !== null && !notifications.enabled) {
      setPendingCurrency(currency);
      return;
    }
    void toggleProfileStatusCurrency(currency);
  };
  const confirmNotifications = async () => {
    const currency = pendingCurrency;
    setPendingCurrency(null);
    if (!currency || notifications === null) return;
    if (!(await notifications.setEnabled(true))) {
      pushToast(t("proxyPaymentsNotificationsRequired"));
      return;
    }
    await toggleProfileStatusCurrency(currency);
  };
  const payersByCurrency = PROFILE_STATUS_CURRENCIES.map((currency) => ({
    currency,
    payers: payerContacts.filter(({ currencies }) =>
      currencies.includes(currency),
    ),
  })).filter(({ payers }) => payers.length > 0);

  return (
    <AppScreen route={ROUTE} trailing={<ScanButton entryPoint="send" />}>
      <Stack gap="$xxxl" width="100%" maxWidth="$sheetWidth" alignSelf="center">
        <Stack gap="$sm">
          <Text variant="heading" role="heading">
            {t("proxyPaymentsHeroTitle")}
          </Text>
          <Text color="$colorMuted">{t("proxyPaymentsHeroBody")}</Text>
        </Stack>

        <Row gap="$sm">
          <Button
            icon="ScanLine"
            flex={1}
            flexDirection="column"
            paddingVertical="$xl"
            onPress={() => void scan?.read().openWalletScan()}
            ref={scanTarget}
          >
            {t("proxyPaymentsScanBankQr")}
          </Button>
          <Button
            icon="PencilLine"
            variant="secondary"
            flex={1}
            flexDirection="column"
            paddingVertical="$xl"
            testID="proxy-enter-manually"
            onPress={() => push({ kind: "bankPaymentNew" })}
          >
            {t("proxyPaymentsEnterManually")}
          </Button>
        </Row>

        <Stack gap="$sm">
          <Text variant="title" role="heading">
            {t("proxyPaymentsPayersTitle")}
          </Text>
          {payersByCurrency.length === 0 ? (
            <Text color="$colorMuted">{t("proxyPaymentsPayersEmpty")}</Text>
          ) : (
            payersByCurrency.map(({ currency, payers }) => (
              <PayerRow key={currency} currency={currency} payers={payers} />
            ))
          )}
        </Stack>

        <Divider />

        <Stack gap="$sm" ref={earnTarget}>
          <Text variant="title" role="heading">
            {t("proxyPaymentsEarnTitle")}
          </Text>
          <Text color="$colorMuted">{t("proxyPaymentsEarnBody")}</Text>
          {PROFILE_STATUS_CURRENCIES.map((currency) => (
            <ListRow
              key={currency}
              leading={
                // Wide enough that the titles line up behind pills of different widths.
                <Stack minWidth="$control">
                  <Pill label={currency} size="sm" />
                </Stack>
              }
              title={t(CURRENCY_LABEL_KEYS[currency])}
              trailing={
                // On phones offers reach the user only while the app is open, until push comes to them.
                <Switch
                  accessibilityLabel={t(CURRENCY_LABEL_KEYS[currency])}
                  value={selectedProfileStatusCurrencies.includes(currency)}
                  disabled={
                    !currentNsec ||
                    profileStatusIsSaving ||
                    notifications?.isBusy === true
                  }
                  onValueChange={() => setCurrencyEnabled(currency)}
                />
              }
            />
          ))}
          {selectedProfileStatusCurrencies.length > 0 ? (
            <Text variant="label" color="$accentText">
              {t("proxyPaymentsEarnActive")}
            </Text>
          ) : null}
        </Stack>
      </Stack>

      <Dialog
        open={pendingCurrency !== null}
        onOpenChange={(open) => {
          if (!open) setPendingCurrency(null);
        }}
        title={t("notifications")}
        description={t("proxyPaymentsNotificationsHint")}
        actions={
          <>
            <Button onPress={() => void confirmNotifications()}>
              {t("enable")}
            </Button>
            <Button
              variant="secondary"
              onPress={() => setPendingCurrency(null)}
            >
              {t("payCancel")}
            </Button>
          </>
        }
      />
    </AppScreen>
  );
}
