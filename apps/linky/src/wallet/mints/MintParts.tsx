import { AsyncResult, useAtomValue } from "@linky-fit/linkstr-react";
import { discoveryIconAtom } from "@linky-fit/linky-core/state/wallet/mintRatings";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { getMintInfoIconUrl } from "@linky-fit/linky-core/lib/mintInfoHelpers";
import {
  useMintIcons,
  useMintInfoByUrl,
} from "@linky-fit/linky-core/react/wallet/useMintInfo";
import {
  fallbackLetterOf,
  getMintIconOverride,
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

export function PublishedMintIcon({ mint }: { readonly mint: string }) {
  const icon = useAtomValue(discoveryIconAtom(mint));
  const { getMintIconUrl, markMintIconFailed, failedUrls } = useMintIcons();
  const url =
    AsyncResult.isSuccess(icon) && icon.value && !failedUrls.has(icon.value)
      ? icon.value
      : null;
  const { url: fallback } = getMintIconUrl(mint);
  return (
    <Avatar
      size="md"
      name={formatMintLabel(mint)}
      uri={
        url ??
        (AsyncResult.isInitial(icon) ? undefined : (fallback ?? undefined))
      }
      fallback={fallbackLetterOf(mint)}
      onError={markMintIconFailed}
    />
  );
}

/** Search text alone must never trigger a request to a partially typed host. */
export function MintIdentity({
  mint,
  listed = false,
}: {
  readonly mint: string;
  readonly listed?: boolean;
}) {
  const info = useMintInfoByUrl().get(mint)?.infoJson;
  const icon = getMintInfoIconUrl(mint, info);
  return (
    <Row alignItems="center" gap="$sm">
      {!listed ? (
        <Avatar
          size="md"
          name={formatMintLabel(mint)}
          uri={icon ?? undefined}
          fallback={fallbackLetterOf(mint)}
        />
      ) : info || getMintIconOverride(new URL(mint).host) ? (
        <MintIcon mint={mint} size="md" />
      ) : (
        <PublishedMintIcon mint={mint} />
      )}
      <Text
        variant="label"
        flex={1}
        $platform-web={{ wordBreak: "break-word" }}
      >
        {mint}
      </Text>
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
  return (
    <ListRow
      leading={<MintIcon mint={mint} size="md" />}
      title={formatMintLabel(mint)}
      wrapTitle
      description={description}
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
