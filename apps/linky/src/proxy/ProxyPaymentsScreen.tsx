import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import {
  PROFILE_STATUS_CURRENCIES,
  type ProfileStatusCurrency,
} from "@linky-fit/linky-core/lib/nostrStatus";
import { useProxyPaymentPayerContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useProfileStatusEditor } from "@linky-fit/linky-core/react/profile/useProfileStatusEditor";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import type { ProxyPaymentPayerContact } from "@linky-fit/linky-core/types/appTypes";
import {
  AvatarGroup,
  Button,
  Divider,
  ListRow,
  Pill,
  Row,
  Section,
  Stack,
  Switch,
  Text,
} from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";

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
  const payersByCurrency = PROFILE_STATUS_CURRENCIES.map((currency) => ({
    currency,
    payers: payerContacts.filter(({ currencies }) =>
      currencies.includes(currency),
    ),
  })).filter(({ payers }) => payers.length > 0);

  return (
    <AppScreen route={ROUTE}>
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

        <Stack gap="$sm">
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
                // Offers reach the user only while the app is open until push notifications come to the Expo app.
                <Switch
                  accessibilityLabel={t(CURRENCY_LABEL_KEYS[currency])}
                  value={selectedProfileStatusCurrencies.includes(currency)}
                  disabled={!currentNsec || profileStatusIsSaving}
                  onValueChange={() =>
                    void toggleProfileStatusCurrency(currency)
                  }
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
    </AppScreen>
  );
}

type CountKeys = readonly [one: I18nKey, few: I18nKey, other: I18nKey];

/** Czech counts "1 kontakt", "2 kontakty", "5 kontaktů"; the other locales use `few` for everything above one. */
const countText = (count: number, keys: CountKeys, t: Translate): string =>
  t(
    count === 1 ? keys[0] : count >= 2 && count <= 4 ? keys[1] : keys[2],
  ).replace("{count}", String(count));

const CONTACTS_PAY: CountKeys = [
  "collaborationContactsPayOne",
  "collaborationContactsPayFew",
  "collaborationContactsPayOther",
];

/** The collaboration tab: proxy payments, cash and listings. */
export function CollaborationHome() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const routeKind = useCurrentRoute()?.kind;
  const payers = useProxyPaymentPayerContacts();
  return (
    <Stack gap="$xl">
      <Text color="$colorSubtle">{t("collaborationBody")}</Text>
      <Section grouped>
        <ListRow
          icon="QrCode"
          iconTone="accent"
          title={t("collaborationProxy")}
          description={
            payers.length === 0
              ? t("collaborationProxyHint")
              : countText(payers.length, CONTACTS_PAY, t)
          }
          active={routeKind === "proxyPayments"}
          onPress={() => push({ kind: "proxyPayments" })}
          testID="open-proxy"
        />
        <ListRow
          icon="Banknote"
          iconTone="warning"
          title={t("cash")}
          description={t("collaborationCashHint")}
          active={routeKind === "cash"}
          onPress={() => push({ kind: "cash" })}
          testID="open-cash"
        />
        <ListRow
          icon="Package"
          iconTone="info"
          title={t("listings")}
          description={t("collaborationListingsHint")}
          active={
            routeKind === "listings" ||
            routeKind === "listingNew" ||
            routeKind === "listingEdit" ||
            routeKind === "listing"
          }
          onPress={() => push({ kind: "listings" })}
          testID="open-listings"
        />
      </Section>
    </Stack>
  );
}
