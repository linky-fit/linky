import { SafetyButton } from "./Moderation";
import type { ContactSearchCandidate } from "@linky-fit/linky-core/react/contacts/useContactCandidates";
import { useVerifiedNip05 } from "@linky-fit/linky-core/react/contacts/useVerifiedNip05";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  formatShortLightningAddress,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  BrandMark,
  Button,
  Icon,
  ListRow,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";

/** A profile a contact search found: the row opens it, the button saves it. */
export function ContactSearchCandidateRow({
  candidate,
  isSavingContact,
  onAdd,
  onOpen,
  testID,
}: {
  readonly candidate: ContactSearchCandidate;
  readonly isSavingContact: boolean;
  /** Saves the candidate, or opens it when it is already a contact or the user. */
  readonly onAdd: (candidate: ContactSearchCandidate) => void;
  /** Opens the candidate without saving it. */
  readonly onOpen: (candidate: ContactSearchCandidate) => void;
  readonly testID?: string;
}) {
  const { t } = useTranslation();
  const displayName =
    (candidate.name || candidate.query || "").trim() || t("contact");
  const opens = Boolean(candidate.existingContactId || candidate.isSelf);
  const checkedNip05 = useVerifiedNip05(
    candidate.nip05Verified ? null : candidate.npub,
    candidate.nip05,
  );
  const verifiedNip05 = candidate.nip05Verified
    ? candidate.nip05
    : checkedNip05;
  const showLnAddress =
    Boolean(candidate.lnAddress) &&
    candidate.lnAddress.toLowerCase() !== verifiedNip05?.toLowerCase();
  return (
    <ListRow
      testID={testID}
      accessibilityLabel={displayName}
      onPress={() => onOpen(candidate)}
      chevron={false}
      leading={
        <Avatar
          name={displayName}
          uri={opens ? (candidate.pictureUrl ?? undefined) : undefined}
        />
      }
      title={
        <Text fontWeight="$semibold" numberOfLines={1}>
          {displayName}
        </Text>
      }
      description={
        <Stack gap="$xxs">
          {verifiedNip05 ? (
            <Row gap="$xs" alignItems="center">
              <Text
                variant="caption"
                color="$colorMuted"
                numberOfLines={1}
                flexShrink={1}
              >
                {formatShortLightningAddress(verifiedNip05)}
              </Text>
              <Stack aria-label={t("verifiedNip05")} role="img">
                <Icon name="Check" size="sm" color="$accent" />
              </Stack>
            </Row>
          ) : null}
          {showLnAddress ? (
            <Text variant="caption" color="$colorMuted" numberOfLines={1}>
              {formatShortLightningAddress(candidate.lnAddress)}
            </Text>
          ) : null}
          <Text variant="caption" color="$colorMuted" numberOfLines={1}>
            {formatShortNpub(candidate.npub)}
          </Text>
        </Stack>
      }
      action={
        <Row gap="$sm" alignItems="center">
          <SafetyButton compact peer={candidate.npub} />
          {candidate.usesLinky ? (
            <BrandMark size="icon" accessibilityLabel={t("contactUsesLinky")} />
          ) : (
            <Stack aria-label={t("contactUsesNostr")} role="img">
              <Icon name="Nostr" color="$colorMuted" />
            </Stack>
          )}
          <Button
            icon={opens ? "User" : "UserPlus"}
            onPress={() => onAdd(candidate)}
            loading={isSavingContact}
            testID={opens ? "contact-candidate-open" : "contact-candidate-save"}
          >
            {opens ? t("openContact") : t("saveContact")}
          </Button>
        </Row>
      }
    />
  );
}
