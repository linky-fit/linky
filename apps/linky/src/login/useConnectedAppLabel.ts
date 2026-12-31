import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { ConnectedApp } from "@linky-fit/linky-core/lib/connectedApps";
import { formatDateTime } from "@linky-fit/linky-core/utils/formatting";

/** Name and address are the app's own claims, so the date tells two alike apart; it comes first, where a long address cannot push it out. */
export const useConnectedAppLabel = () => {
  const { lang, t } = useTranslation();
  return (app: ConnectedApp | undefined) => ({
    name: app?.name?.trim() || t("connectedAppUnnamed"),
    detail: app
      ? [formatDateTime(app.connectedAtSec * 1000, lang), app.url]
          .filter(Boolean)
          .join(" · ")
      : "",
  });
};
