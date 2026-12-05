import type { LnurlPayPreview } from "@linky-fit/linkshu";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { LoadingState, Notice, Text } from "@linky-fit/ui";

/** The loading or error state of an LNURL-pay target, and what a fixed-amount one sells. */
export function LnurlPayPreviewNotices({
  error,
  loading,
  preview,
}: {
  readonly error: string | null;
  readonly loading: boolean;
  readonly preview: LnurlPayPreview | null;
}) {
  const { t } = useTranslation();
  if (loading) return <LoadingState label={t("lnurlPayLoading")} />;
  if (error)
    return (
      <Notice
        tone="danger"
        title={t("lnurlPayLoadFailed")}
        description={error}
      />
    );
  // An open-amount target's description is a generic "pay to <user>"; a fixed amount's names what is bought.
  if (!preview?.description) return null;
  if (preview.minSendableSat !== preview.maxSendableSat) return null;
  return (
    <Text color="$colorMuted" textAlign="center" numberOfLines={2}>
      {preview.description}
    </Text>
  );
}
