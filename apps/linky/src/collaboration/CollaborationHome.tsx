import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import {
  useCashContacts,
  usePeerListings,
} from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import { useProxyPaymentPayerContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { ListRow, Section, Stack, Text } from "@linky-fit/ui";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";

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
const CONTACTS_EXCHANGE: CountKeys = [
  "collaborationContactsExchangeOne",
  "collaborationContactsExchangeFew",
  "collaborationContactsExchangeOther",
];
const LISTINGS: CountKeys = [
  "collaborationListingsOne",
  "collaborationListingsFew",
  "collaborationListingsOther",
];

const LISTING_KINDS: ReadonlySet<string> = new Set([
  "listings",
  "listingNew",
  "listingEdit",
  "listing",
  "sharedListing",
]);

/** The collaboration tab: proxy payments, cash and listings, each with how many contacts take part. */
export function CollaborationHome({
  inPane = false,
}: {
  readonly inPane?: boolean;
}) {
  return inPane ? (
    <PaneCollaborationHome />
  ) : (
    <CollaborationHomeBody routeKind={undefined} />
  );
}

function PaneCollaborationHome() {
  return <CollaborationHomeBody routeKind={useCurrentRoute()?.kind} />;
}

function CollaborationHomeBody({
  routeKind,
}: {
  readonly routeKind: string | undefined;
}) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const payers = useProxyPaymentPayerContacts();
  const { offering, wanting } = useCashContacts();
  const listings = usePeerListings();
  const caption = (count: number, keys: CountKeys, hint: I18nKey) =>
    count === 0 ? t(hint) : countText(count, keys, t);
  return (
    <Stack gap="$xl">
      <Text color="$colorSubtle">{t("collaborationBody")}</Text>
      <Section grouped>
        {isFeatureEnabled("proxyPayments") ? (
          <ListRow
            icon="QrCode"
            iconTone="accent"
            title={t("collaborationProxy")}
            description={caption(
              payers.length,
              CONTACTS_PAY,
              "collaborationProxyHint",
            )}
            active={routeKind === "proxyPayments"}
            onPress={() => push({ kind: "proxyPayments" })}
            testID="open-proxy"
            tourTarget="collaboration-proxy"
          />
        ) : null}
        <ListRow
          icon="Banknote"
          iconTone="warning"
          title={t("cash")}
          description={caption(
            offering.length + wanting.length,
            CONTACTS_EXCHANGE,
            "collaborationCashHint",
          )}
          active={routeKind === "cash"}
          onPress={() => push({ kind: "cash" })}
          testID="open-cash"
          tourTarget="collaboration-cash"
        />
        <ListRow
          icon="Package"
          iconTone="info"
          title={t("listings")}
          description={caption(
            listings.offered.length + listings.wanted.length,
            LISTINGS,
            "collaborationListingsHint",
          )}
          active={routeKind !== undefined && LISTING_KINDS.has(routeKind)}
          onPress={() => push({ kind: "listings" })}
          testID="open-listings"
          tourTarget="collaboration-listings"
        />
      </Section>
    </Stack>
  );
}
