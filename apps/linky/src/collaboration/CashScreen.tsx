import type { CashIntent } from "@linky-fit/linkstr";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { useCashIntent } from "@linky-fit/linky-core/react/collaboration/useCashIntent";
import {
  useCashContacts,
  type SharingContact,
} from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Avatar,
  EmptyState,
  ListRow,
  SegmentedControl,
  Stack,
  Text,
} from "@linky-fit/ui";
import { BeaconSwitchSection } from "../beacon/BeaconSwitch";
import { useBeaconSupport } from "../beacon/useBeacon";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";

const ROUTE = { kind: "cash" } as const;

type CashChoice = CashIntent | "none";

const CHOICES: ReadonlyArray<{
  value: CashChoice;
  label: I18nKey;
  hint: I18nKey;
}> = [
  { value: "offer", label: "cashIntentOffer", hint: "cashIntentOfferHint" },
  { value: "none", label: "cashIntentNone", hint: "cashIntentNoneHint" },
  { value: "want", label: "cashIntentWant", hint: "cashIntentWantHint" },
];

function CashSection({
  contacts,
  emptyKey,
  titleKey,
}: {
  readonly contacts: ReadonlyArray<SharingContact>;
  readonly emptyKey: I18nKey;
  readonly titleKey: I18nKey;
}) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  return (
    <Stack gap="$sm">
      <Text variant="title" role="heading">
        {t(titleKey)}
      </Text>
      {contacts.length === 0 ? (
        <Text color="$colorMuted">{t(emptyKey)}</Text>
      ) : (
        contacts.map(
          ({ contact: { id: chatId }, name, pictureUrl, pubkey }) => (
            <ListRow
              key={pubkey}
              leading={
                <Avatar name={name} uri={pictureUrl ?? undefined} size="md" />
              }
              title={name}
              onPress={
                chatId ? () => push({ kind: "chat", id: chatId }) : undefined
              }
              testID="cash-contact"
            />
          ),
        )
      )}
    </Stack>
  );
}

/** The user's cash intent, shared with mutual contacts, and the contacts who exchange cash. */
export function CashScreen() {
  const { t } = useTranslation();
  const { cashIntent, setCashIntent } = useCashIntent();
  const { offering, wanting } = useCashContacts();
  const beaconSupported = useBeaconSupport();
  const choice: CashChoice = cashIntent ?? "none";
  const hint = CHOICES.find((option) => option.value === choice)?.hint;
  return (
    <AppScreen route={ROUTE}>
      <Stack gap="$xxxl" width="100%" maxWidth="$form" alignSelf="center">
        <Text color="$colorMuted">{t("cashLead")}</Text>
        <Stack gap="$sm">
          <SegmentedControl
            accessibilityLabel={t("cash")}
            value={choice}
            options={CHOICES.map(({ value, label }) => ({
              value,
              label: t(label),
            }))}
            onValueChange={(next) =>
              void setCashIntent(next === "none" ? null : next)
            }
          />
          {hint ? (
            <Text variant="caption" color="$colorMuted">
              {t(hint)}
            </Text>
          ) : null}
        </Stack>
        {offering.length === 0 && wanting.length === 0 ? (
          <EmptyState icon="Banknote" title={t("cashNobodyYet")} />
        ) : (
          <>
            <CashSection
              contacts={offering}
              titleKey="cashOffering"
              emptyKey="cashOfferingEmpty"
            />
            <CashSection
              contacts={wanting}
              titleKey="cashWanting"
              emptyKey="cashWantingEmpty"
            />
          </>
        )}
        {beaconSupported ? (
          <BeaconSwitchSection offerOnMount />
        ) : (
          <Text variant="label" fontWeight="$regular" color="$colorMuted">
            {t("listingsMutualOnly")}
          </Text>
        )}
      </Stack>
    </AppScreen>
  );
}
