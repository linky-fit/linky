import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Notice } from "@linky-fit/ui";
import { useRetryOnReconnect } from "./useRetryOnReconnect";

/** Stands in for a photo or PDF that did not load, until the user or a reconnect tries again. */
export function AttachmentLoadFailed({
  title,
  onRetry,
}: {
  readonly title: string;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation();
  useRetryOnReconnect(onRetry);
  return (
    <Notice
      tone="danger"
      title={title}
      action={{ label: t("onboardingRetry"), onPress: onRetry }}
    />
  );
}
