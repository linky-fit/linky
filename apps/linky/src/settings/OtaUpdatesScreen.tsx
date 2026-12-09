import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Notice } from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";

/** Over-the-air updates come only to the phone app; the web app updates through its service worker. */
export function OtaUpdatesScreen() {
  const { t } = useTranslation();
  return (
    <AppScreen route={{ kind: "advancedOtaUpdates" }}>
      <Notice title={t("otaUpdatesOff")} />
    </AppScreen>
  );
}
