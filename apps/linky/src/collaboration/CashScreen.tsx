import { SafetyButton } from "../contacts/Moderation";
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
  ListRow,
  SegmentedControl,
  Stack,
  Text,
  VirtualList,
  useTourTarget,
} from "@linky-fit/ui";
import { useCallback, useMemo, type ComponentProps } from "react";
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

type Item =
  | { readonly kind: "heading"; readonly key: I18nKey }
  | { readonly kind: "empty"; readonly key: I18nKey }
  | {
      readonly kind: "contact";
      readonly key: string;
      readonly contact: SharingContact;
    };

const keyOf = (item: Item) => item.key;

const section = (
  title: I18nKey,
  empty: I18nKey,
  contacts: ReadonlyArray<SharingContact>,
): ReadonlyArray<Item> => [
  { kind: "heading", key: title },
  ...(contacts.length === 0
    ? [{ kind: "empty", key: empty } as const]
    : contacts.map(
        (contact): Item => ({
          kind: "contact",
          // Two saved contacts can hold the same pubkey.
          key: contact.contact.id ?? contact.pubkey,
          contact,
        }),
      )),
];

function CashContactRow({
  contact: { contact, name, pictureUrl, pubkey },
}: {
  readonly contact: SharingContact;
}) {
  const { push } = useNavigate();
  const chatId = contact.id;
  return (
    <ListRow
      action={<SafetyButton compact peer={pubkey} />}
      leading={<Avatar name={name} uri={pictureUrl ?? undefined} size="md" />}
      title={name}
      onPress={chatId ? () => push({ kind: "chat", id: chatId }) : undefined}
      testID="cash-contact"
    />
  );
}

/** The width of a form, which every part of the list keeps. */
function Column({ children, ...padding }: ComponentProps<typeof Stack>) {
  return (
    <Stack
      gap="$lg"
      width="100%"
      maxWidth="$form"
      alignSelf="center"
      {...padding}
    >
      {children}
    </Stack>
  );
}

export function CashScreen() {
  const { t } = useTranslation();
  const { cashIntent, setCashIntent } = useCashIntent();
  const { offering, wanting } = useCashContacts();
  const beaconSupported = useBeaconSupport();
  const intentTarget = useTourTarget("cash-intent");
  const choice: CashChoice = cashIntent ?? "none";
  const hint = CHOICES.find((option) => option.value === choice)?.hint;
  const items = useMemo(
    () =>
      offering.length === 0 && wanting.length === 0
        ? section("contactsTitle", "cashNobodyYet", [])
        : [
            ...section("cashOffering", "cashOfferingEmpty", offering),
            ...section("cashWanting", "cashWantingEmpty", wanting),
          ],
    [offering, wanting],
  );
  const renderItem = useCallback(
    (item: Item) => (
      <Column paddingTop={item.kind === "heading" ? "$xxxl" : "$sm"}>
        {item.kind === "heading" ? (
          <Text variant="title" role="heading">
            {t(item.key)}
          </Text>
        ) : item.kind === "empty" ? (
          <Text color="$colorMuted">{t(item.key)}</Text>
        ) : (
          <CashContactRow contact={item.contact} />
        )}
      </Column>
    ),
    [t],
  );
  return (
    <AppScreen route={ROUTE} fill>
      <VirtualList
        data={items}
        keyOf={keyOf}
        renderItem={renderItem}
        gap="none"
        header={
          <Column>
            <Stack gap="$sm">
              <Text variant="heading" role="heading">
                {t("cashMutualContacts")}
              </Text>
              <Text color="$colorSubtle">{t("cashLead")}</Text>
            </Stack>
            <Stack gap="$sm" ref={intentTarget}>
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
          </Column>
        }
        footer={
          beaconSupported ? (
            <Column paddingTop="$xxxl">
              <BeaconSwitchSection />
            </Column>
          ) : undefined
        }
      />
    </AppScreen>
  );
}
