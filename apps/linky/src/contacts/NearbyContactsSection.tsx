import { encodeNpub } from "@linky-fit/linkstr";
import type { BeaconState } from "@linky-fit/linky-core/lib/beaconCodec";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useContactRows } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  firstName,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import {
  NearbyAvatar,
  NearbyRow,
  Section,
  type NearbyBadge,
} from "@linky-fit/ui";
import {
  useBeacon,
  useBeaconSupport,
  useNearbyContacts,
} from "../beacon/useBeacon";
import { useNavigate } from "../navigation/navigate";

const TRADE_BADGES = {
  buy: { key: "beaconTradeBuy", tone: "accent" },
  sell: { key: "beaconTradeSell", tone: "info" },
} as const;

/** The user (while their own trade is published) and nearby contacts, trades first. */
function NearbyContacts() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const { enabled, status, trade } = useBeacon();
  const ownTrade = enabled && status.running ? trade : "none";
  const nearby = useNearbyContacts();
  const contactRows = useContactRows();
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  const nostrPictureByNpub = useNostrPictureByNpub();

  if (nearby.length === 0 && ownTrade === "none") return null;

  const badge = (state: BeaconState): NearbyBadge | undefined =>
    state === "nearby"
      ? undefined
      : {
          label: t(TRADE_BADGES[state].key),
          tone: TRADE_BADGES[state].tone,
          fitContent: true,
        };

  return (
    <Section title={t("nearby")}>
      <NearbyRow accessibilityLabel={t("nearby")}>
        {ownTrade === "none" ? null : (
          <NearbyAvatar
            name={effectiveProfileName ?? ""}
            imageUrl={effectiveProfilePicture ?? undefined}
            label={t("nearbyYou")}
            isSelf
            badge={badge(ownTrade)}
            onPress={() => push({ kind: "cash" })}
          />
        )}
        {nearby.map(({ pubkey, contactId, state }) => {
          const npub = encodeNpub(pubkey);
          const row = contactRows.find(({ id }) => id === contactId);
          const name = row?.name ?? formatShortNpub(npub);
          return (
            <NearbyAvatar
              key={pubkey}
              name={name}
              imageUrl={nostrPictureByNpub[npub] ?? undefined}
              label={firstName(name)}
              badge={badge(state)}
              onPress={() => push({ kind: "chat", id: contactId })}
            />
          );
        })}
      </NearbyRow>
    </Section>
  );
}

/** The contacts tab's Nearby section, where a beacon can run. */
export function NearbyContactsSection() {
  return useBeaconSupport() ? <NearbyContacts /> : null;
}
