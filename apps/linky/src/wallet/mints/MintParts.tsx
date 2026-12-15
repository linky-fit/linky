import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  getMintInfoName,
  getMintInfoIconUrl,
} from "@linky-fit/linky-core/lib/mintInfoHelpers";
import {
  useMintIcons,
  useMintInfoByUrl,
} from "@linky-fit/linky-core/react/wallet/useMintInfo";
import {
  fallbackLetterOf,
  formatMintLabel,
  mintKindBadge,
  type MintBadgeKind,
} from "@linky-fit/linky-core/utils/mint";
import {
  Avatar,
  Icon,
  ListRow,
  Pill,
  Row,
  Stack,
  Text,
  type AvatarSize,
} from "@linky-fit/ui";

const BADGE_LABEL: Record<MintBadgeKind, I18nKey> = {
  default: "defaultMintBadge",
  recommended: "recommendedMintBadge",
  test: "testMintBadge",
};

export function MintBadge({ kind }: { readonly kind: MintBadgeKind }) {
  const { t } = useTranslation();
  return (
    <Pill
      size="sm"
      label={t(BADGE_LABEL[kind])}
      tone={kind === "test" ? "warning" : "accent"}
    />
  );
}

/** The mint's icon, falling back through the icon candidates and then to its letter. */
export function MintIcon({
  mint,
  size = "xs",
}: {
  readonly mint: string;
  readonly size?: AvatarSize;
}) {
  const { getMintIconUrl, markMintIconFailed } = useMintIcons();
  return (
    <Avatar
      name={formatMintLabel(mint)}
      uri={getMintIconUrl(mint).url ?? undefined}
      size={size}
      fallback={fallbackLetterOf(mint)}
      onError={markMintIconFailed}
    />
  );
}

/** Never probe a newly suggested issuer for a favicon. Its URL stays visible even when the mint supplies a name. */
export function MintIdentity({ mint }: { readonly mint: string }) {
  const info = useMintInfoByUrl().get(mint)?.infoJson;
  const name = getMintInfoName(info);
  const icon = getMintInfoIconUrl(mint, info);
  return (
    <Row alignItems="center" gap="$sm">
      <Avatar
        size="md"
        name={name ?? formatMintLabel(mint)}
        uri={icon ?? undefined}
        fallback={fallbackLetterOf(mint)}
      />
      <Stack flex={1} gap="$xxs">
        {name && (
          <Text variant="label" numberOfLines={1}>
            {name}
          </Text>
        )}
        <Text
          variant={name ? "caption" : "label"}
          color={name ? "$colorMuted" : "$color"}
        >
          {mint}
        </Text>
      </Stack>
    </Row>
  );
}

/** A mint as a row: its icon, label and kind badge. */
export function MintRow({
  mint,
  selected,
  description,
  chevron = true,
  disabled = false,
  onPress,
}: {
  readonly mint: string;
  readonly selected: boolean;
  readonly description?: React.ReactNode;
  readonly chevron?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const badge = mintKindBadge(mint);
  const name = getMintInfoName(useMintInfoByUrl().get(mint)?.infoJson);
  return (
    <ListRow
      leading={<MintIcon mint={mint} size="md" />}
      title={name ?? formatMintLabel(mint)}
      wrapTitle
      description={
        name ? (
          <Stack gap="$xs">
            <Text variant="caption" color="$colorMuted">
              {mint}
            </Text>
            {description}
          </Stack>
        ) : (
          description
        )
      }
      trailing={badge !== null ? <MintBadge kind={badge} /> : undefined}
      chevron={chevron}
      disabled={disabled}
      selected={selected}
      onPress={onPress}
    />
  );
}

/** Sats waiting for their mint; they are not part of any balance. */
export function MintPendingPill({
  amount,
  size = "md",
}: {
  readonly amount: number;
  readonly size?: "sm" | "md";
}) {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  return (
    <Pill
      testID="mint-pending"
      tone="warning"
      size={size}
      leading={<Icon name="Clock" size="sm" color="$warningText" />}
      label={t("mintPendingAmount").replace(
        "{amount}",
        formatDisplayedAmountText(amount),
      )}
    />
  );
}
