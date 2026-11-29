import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useMintIcons } from "@linky-fit/linky-core/react/wallet/useMintInfo";
import {
  fallbackLetterOf,
  formatMintLabel,
  getNextMintIconUrl,
  mintKindBadge,
  type MintBadgeKind,
} from "@linky-fit/linky-core/utils/mint";
import { Avatar, Icon, ListRow, Pill, type AvatarSize } from "@linky-fit/ui";
import { useState } from "react";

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
  const icon = useMintIcons().getMintIconUrl(mint);
  const [fallback, setFallback] = useState<{
    readonly from: string | null;
    readonly url: string | null;
  } | null>(null);
  const shown = fallback?.from === icon.url ? fallback.url : icon.url;
  return (
    <Avatar
      name={formatMintLabel(mint)}
      uri={shown ?? undefined}
      size={size}
      fallback={fallbackLetterOf(mint)}
      onError={(failedUrl) =>
        setFallback({
          from: icon.url,
          url: getNextMintIconUrl(failedUrl, icon.origin),
        })
      }
    />
  );
}

/** A mint as a row: its icon, label and kind badge. */
export function MintRow({
  mint,
  selected,
  chevron = true,
  disabled = false,
  onPress,
}: {
  readonly mint: string;
  readonly selected: boolean;
  readonly chevron?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const badge = mintKindBadge(mint);
  return (
    <ListRow
      leading={<MintIcon mint={mint} />}
      title={formatMintLabel(mint)}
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
